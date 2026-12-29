import type {Work} from '../src/types.js'
import {bookDatabase} from './catalog-db.js'
import {chapterOnly} from './doab-chapters.js'
import {doab} from './doab.js'
import {doabLanguages,languageHandles} from './doab-languages.js'
import {findIsbn,isbnRE,isbnTerms} from '../src/isbn.js'
import {norm,httpsUrl, type Query, type Page} from './catalog.js'

const source='Directory of Open Access Books'
const chapterIds=JSON.stringify([...chapterOnly])
export async function indexedDoab(i:Query,localOnly=false):Promise<Page> {
  // OpenAlex IDs aren't present in the directory export.
  if(i.key.type==='openalex') return localOnly?{items:[],more:false}:doab(i)
  const run=await bookDatabase()
  if(!run) return localOnly?{items:[],more:false}:doab(i)
  const where:string[]=[], parameters:(string|number)[]=[], terms:string[]=[]
  const term=(s:string,field='')=>{
    for(const part of norm(s).split(' ').filter(Boolean)){
      terms.push((field?field+':':'')+'"'+part+'"*')
    }
  }
  if(i.key.type==='isbn') {
    const numbers=isbnTerms(i.key.value,i.suggest)
    if(!numbers.length)return {items:[],more:false,total:0}
    // The same constraint must govern counts and page boundaries. Only
    // expand the prefix actually typed, never a generated equivalent.
    terms.push('('+numbers.map((code,n)=>'{isbn codes}:"'+code+'"'+(i.suggest && n===0?'*':'')).join(' OR ')+')')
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
    // FTS tokenizes punctuation. Keep DOI order and separators significant.
    where.push(i.suggest?'instr(doi,?)=1':'doi=?')
    parameters.push(i.key.value)
  }else if(i.key.type==='doab') {
    term(i.key.value,'handle')
    where.push(i.suggest?'handle LIKE ?':'handle=?'); parameters.push(i.key.value+(i.suggest?'%':''))
  }else if(i.key.type==='text')term(i.q)
  else return {items:[],more:false,total:0}
  if(i.q && !terms.length) return {items:[],more:false,total:0}
  if(i.author) term(i.author,'credit')
  if(i.subject) term(i.subject,'title')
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
  if(i.pdf)where.push("pdf<>''")
  if(i.open || i.pdf){where.push('handle NOT IN (SELECT value FROM json_each(?))'); parameters.push(chapterIds)}
  const clause=' FROM doab_books'+(where.length?' WHERE '+where.join(' AND '):'')
  const size=i.suggest?7:i.source?20:8, start=(i.page-1)*size
  const sort=i.sort==='title'?'title COLLATE NOCASE,rowid':i.sort==='newest'?'yr DESC,rowid':
    i.sort==='oldest'?'yr ASC NULLS LAST,rowid':terms.length?'rank,rowid':'rowid'
  const results=await run('SELECT *'+clause+' ORDER BY '+sort+' LIMIT ? OFFSET ?',...parameters,size+1,start)
  const items:Work[]=results.slice(0,size).map(r=>{
    const handle=String(r.handle)
    const open=!chapterOnly.has(handle)
    const codes=[String(r.isbn||''), ...String(r.codes||'').split(' ')].filter(Boolean)
    const isbn=i.key.type==='isbn'?findIsbn(codes,i.key.value,i.suggest):codes.find(x=>isbnRE.test(x))
    return {id:'doab:'+handle,title:String(r.title),source,kind:'nonfiction',open,...doabLanguages(handle),
      url:'https://directory.doabooks.org/handle/20.500.12854/'+handle,
      authors:r.credit?[String(r.credit)]:[],subjects:[],pdf:open?httpsUrl(r.pdf):undefined,
      doi:r.doi?String(r.doi):undefined,isbn,publisher:r.publisher?String(r.publisher):undefined,
      year:Number(r.yr)||undefined,identifiers:['DOAB:'+handle,...codes.filter(x=>x!==isbn)].slice(0,40),
      description:open?undefined:'This directory record links to individual chapters. A complete book file is unavailable.'}
  })
  let total:number|undefined
  if(i.source && !i.suggest){
    const sql=where.length?'SELECT COUNT(*) AS n'+clause:'SELECT sum(quantity) AS n FROM doab_batches'
    total=Number((await run(sql,...parameters))[0]?.n)
  }
  return {items,more:!i.suggest && results.length>size,total}
}
