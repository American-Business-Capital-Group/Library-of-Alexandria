import type {Work} from '../src/types.js'
import type {PdfIndex} from './editions.js'
import {bookDatabase} from './catalog-db.js'
import {chapterOnly} from './doab-chapters.js'
import {chapterNotice,directoryUrl} from '../src/doab-access.js'
import {doab} from './doab.js'
import {doabLanguages,languageHandles} from './doab-languages.js'
import {contributorHandles,directoryContributors} from './doab-contributors.js'
import {extraIsbns,isbnHandles} from './doab-isbns.js'
import {directorySubjects,subjectHandles} from './doab-subjects.js'
import {directoryDoiMatches} from '../src/doab-dois.js'
import {findIsbn,isbnRE,isbnTerms} from '../src/isbn.js'
import {norm,httpsUrl, type Query, type Page} from './catalog.js'

const source='Directory of Open Access Books'
const chapterIds=JSON.stringify([...chapterOnly])
export async function indexedDoab(i:Query,localOnly=false,pdfs?:PdfIndex):Promise<Page> {
  // OpenAlex IDs aren't present in the directory export.
  if(i.key.type==='openalex') return localOnly?{items:[],more:false}:doab(i)
  const run=await bookDatabase()
  if(!run) return localOnly?{items:[],more:false}:doab(i)
  const where:string[]=[], parameters:(string|number)[]=[], terms:string[]=[]
  let join=''
  const joined:(string|number)[]=[]
  const relevance=!i.sort || i.sort==='relevance'
  const term=(s:string,field='',includeContributors=false)=>{
    const words=norm(s).split(' ').filter(Boolean).map(part=>(field?field+':':'')+'"'+part+'"*')
    if(!words.length)return
    const handles=includeContributors?contributorHandles(s):[]
    if(!handles.length){terms.push(...words);return}
    // SQLite cannot OR an FTS MATCH with an arbitrary expression. Union the
    // row IDs first so every facet, COUNT, OFFSET and LIMIT sees the same set.
    // For small sets, use FTS to avoid a directory scan, but still check
    // exact IDs (a tokenized handle can include other dotted editions).
    const ids=['handle IN (SELECT value FROM json_each(?))']
    const bindings=[words.join(' AND '),JSON.stringify(handles)]
    if(handles.length<=128){
      ids.push('doab_books MATCH ?')
      bindings.push('handle:('+handles.map(id=>'"'+id+'"').join(' OR ')+')')
    }
    const primary=' FROM doab_books WHERE doab_books MATCH ?'
    const extra=' FROM doab_books WHERE '+ids.join(' AND ')
    if(!field && relevance){
      // Preserve normal relevance for titles and primary credits. A work
      // matching both paths appears once with its original (negative) score.
      join=' JOIN (SELECT id,min(score) AS best FROM (SELECT rowid AS id,rank AS score'+primary+
        ' UNION ALL SELECT rowid,0.0'+extra+') GROUP BY id) matches ON matches.id=doab_books.rowid'
      joined.push(...bindings)
    }else{
      // Filter the grouped identifiers first. Filtering the joined FTS row
      // instead can re-scan every ranked result for each author match.
      where.push((join?'matches.id':'rowid')+' IN (SELECT rowid'+primary+' UNION ALL SELECT rowid'+extra+')')
      parameters.push(...bindings)
    }
  }
  if(i.key.type==='isbn') {
    const numbers=isbnTerms(i.key.value,i.suggest)
    if(!numbers.length)return {items:[],more:false,total:0}
    // FTS splits OCLC:123 into two words. Check untagged space-delimited
    // numbers before COUNT, OFFSET and LIMIT so it can't masquerade as an ISBN.
    // Only the typed number may be a prefix, never its computed equivalent.
    const handles=isbnHandles(numbers,i.suggest)
    const narrow:string[]=[],match:string[]=[]
    for(const [n,code] of numbers.entries()){
      const prefix=i.suggest && n===0
      narrow.push('{isbn codes}:"'+code+'"'+(prefix?'*':''))
      match.push("instr(' ' || coalesce(isbn,'') || ' ' || coalesce(codes,'') || ' ', ?) > 0")
      parameters.push(' '+code+(prefix?'':' '))
    }
    if(handles.length){
      match.push('handle IN (SELECT value FROM json_each(?))')
      parameters.push(JSON.stringify(handles))
      if(handles.length<=128)narrow.push('handle:('+handles.map(h=>'"'+h+'"').join(' OR ')+')')
    }
    // For broad typeahead (e.g. 978), avoid thousands of FTS clauses.
    // The exact predicate still covers both sets and can stop at the limit.
    if(handles.length<=128)terms.push('('+narrow.join(' OR ')+')')
    where.push('('+match.join(' OR ')+')')
  }
  else if(i.key.type==='oclc'){
    // Only match the tagged control number, never another identifier with
    // the same digits. FTS narrows candidates before the exact token check.
    if(!/^\d+$/.test(i.key.value)) return {items:[],more:false,total:0}
    terms.push('codes:"oclc '+i.key.value+'"'+(i.suggest?'*':''))
    where.push("instr(' ' || codes || ' ', ?) > 0")
    parameters.push(' OCLC:'+i.key.value+(i.suggest?'':' '))
  }
  else if(i.key.type==='doi'){
    term(i.key.value,'doi')
    // FTS narrows candidates only. Keep punctuation significant, check
    // the exact handle and primary DOI, and count each edition just once.
    const exact=i.suggest?'instr(doi,?)=1':'doi=?'
    const extra=directoryDoiMatches(i.key.value,i.suggest)
    parameters.push(i.key.value)
    if(extra.length){
      const handles=extra.map(row=>'"'+row.handle+'"').join(' OR ')
      terms.splice(0,terms.length,'(('+terms.join(' AND ')+') OR handle:('+handles+'))')
      where.push('('+exact+" OR (handle||'|'||coalesce(doi,'')) IN (SELECT value FROM json_each(?)))")
      parameters.push(JSON.stringify(extra.map(row=>row.handle+'|'+row.primary)))
    }else where.push(exact)
  }else if(i.key.type==='doab') {
    term(i.key.value,'handle')
    where.push(i.suggest?'handle LIKE ?':'handle=?'); parameters.push(i.key.value+(i.suggest?'%':''))
  }else if(i.key.type==='text')term(i.q,'',true)
  else return {items:[],more:false,total:0}
  if(i.q && !terms.length && !join && !where.length) return {items:[],more:false,total:0}
  if(i.author) term(i.author,'credit',true)
  if(i.subject){
    // Require each word in the title or a classification heading. A title
    // match may supply one word and a heading another. Keep both routes in
    // the same predicate for COUNT, page boundaries and suggestions.
    const parts=[...new Set(norm(i.subject).split(' ').filter(Boolean))]
    for(const part of parts){
      if(parts.some(other=>other!==part && other.startsWith(part)))continue
      const handles=subjectHandles(part)
      if(!handles.length){term(part,'title');continue}
      where.push('(handle IN (SELECT value FROM json_each(?)) OR doab_books.rowid IN '+
        '(SELECT rowid FROM doab_books WHERE doab_books MATCH ?))')
      parameters.push(JSON.stringify(handles),'title:"'+part+'"*')
    }
  }
  if(i.publisher) term(i.publisher,'publisher')
  if(terms.length){where.push('doab_books MATCH ?'); parameters.push(terms.join(' AND '))}
  if(i.yearFrom){where.push('yr>=?'); parameters.push(i.yearFrom)}
  if(i.yearTo){where.push('yr<=?'); parameters.push(i.yearTo)}
  if(i.language){
    const handles=languageHandles(i.language)
    if(!handles)return {items:[],more:false,total:0}
    where.push('handle IN (SELECT value FROM json_each(?))')
    parameters.push(handles)
  }
  // A verified file may exist even when the directory publishes no PDF URL.
  // Apply the union before counting and slicing, retaining chapter exclusions.
  if(i.pdf && pdfs){
    where.push("(pdf<>'' OR handle IN (SELECT value FROM json_each(?)) OR "+
      "(handle || '|' || lower(coalesce(doi,''))) IN (SELECT value FROM json_each(?)))")
    parameters.push(pdfs.anyDoi,pdfs.sameDoi)
  }else if(i.pdf)where.push("pdf<>''")
  if(i.open || i.pdf){where.push('handle NOT IN (SELECT value FROM json_each(?))'); parameters.push(chapterIds)}
  const clause=' FROM doab_books'+join+(where.length?' WHERE '+where.join(' AND '):'')
  parameters.unshift(...joined)
  const size=i.suggest?7:i.source?20:8, start=(i.page-1)*size
  const sort=i.sort==='title'?'title COLLATE NOCASE,rowid':i.sort==='newest'?'yr DESC,rowid':
    i.sort==='oldest'?'yr ASC NULLS LAST,rowid':join?'best,rowid':terms.length?'rank,rowid':'rowid'
  const results=await run('SELECT doab_books.*'+clause+' ORDER BY '+sort+' LIMIT ? OFFSET ?',...parameters,size+1,start)
  const items:Work[]=results.slice(0,size).map(r=>{
    const handle=String(r.handle)
    const open=!chapterOnly.has(handle)
    const codes=[...new Set([String(r.isbn||''), ...String(r.codes||'').split(' '), ...extraIsbns(handle)].filter(Boolean))]
    const isbn=i.key.type==='isbn'?findIsbn(codes,i.key.value,i.suggest):codes.find(x=>isbnRE.test(x))
    return {id:'doab:'+handle,title:String(r.title),source,kind:'nonfiction',open,...doabLanguages(handle),
      url:directoryUrl(handle),
      authors:r.credit?[String(r.credit)]:[],...directoryContributors(handle,String(r.credit||'')),
      subjects:directorySubjects(handle),pdf:open?httpsUrl(r.pdf):undefined,
      doi:r.doi?String(r.doi):undefined,isbn,publisher:r.publisher?String(r.publisher):undefined,
      year:Number(r.yr)||undefined,identifiers:['DOAB:'+handle,...codes.filter(x=>x!==isbn)].slice(0,40),
      description:open?undefined:chapterNotice}
  })
  let total:number|undefined
  if(i.source && !i.suggest){
    const sql=where.length||join?'SELECT COUNT(*) AS n'+clause:'SELECT sum(quantity) AS n FROM doab_batches'
    total=Number((await run(sql,...parameters))[0]?.n)
  }
  return {items,more:!i.suggest && results.length>size,total}
}
