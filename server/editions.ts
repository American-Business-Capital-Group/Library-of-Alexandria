import {onHold} from './publication-holds.js'
import {editionLanguage} from './edition-languages.js'
import {doabLanguages} from './doab-languages.js'
import {directoryContributors} from './doab-contributors.js'
import {extraIsbns} from './doab-isbns.js'
import {directorySubjects} from './doab-subjects.js'
import {directoryAccess} from '../src/doab-access.js'
import type { Entry, Results, SearchInput, Work } from '../src/types.js'
import {lookup,localMatch,matches,norm,rank,isbnRE,type Query} from '../src/query.js'
import {catalogObject} from './catalog-db.js'
import {findIsbn,isbnTerms,normalizeIsbn} from '../src/isbn.js'

const ttl=30000
const copies='Hosted books'
let published:Map<string,Work>|undefined
let expires=0
export function invalidateEditions(){expires=0;published=undefined}
// Only a reviewed edition manifest can associate a title with a local file.
// Ignore file claims on member-submitted entries. The server regenerates them.
export async function editions():Promise<Map<string,Work>> {
  if(published && Date.now()<expires) return published
  const bytes=await catalogObject('fulltext/catalog.json')
  if(!bytes) return new Map()
  const rows:Work[]=JSON.parse(new TextDecoder().decode(bytes))
  const records=new Map<string,Work>()
  for(const w of rows){
    const f=w.copy
    if(!f || !/^[0-9a-f]{64}$/.test(f.sha256) || !Number.isSafeInteger(f.bytes) || f.bytes<1 ||
      !Number.isSafeInteger(f.pages) || f.pages<1 || !f.credit || !f.license ||
      !/^https:\/\/creativecommons\.org\/(licenses|publicdomain)\//.test(f.licenseUrl) ||
      !w.url.startsWith('https://') || !w.title || records.has(w.id)) throw Error('Invalid book manifest')
    if(!onHold(f.sha256)){
      if(!w.language)w.language=editionLanguage(w.id)
      records.set(w.id,w)
    }
  }
  published=records
  expires=Date.now()+ttl
  return records
}
export function hostedSearch(input:SearchInput,records:Map<string,Work>):Results {
  const q=input.q.trim()
  const i:Query={...input,q,source:undefined,page:input.suggest?1:input.page||1,key:lookup(q,!!input.suggest)}
  const found=Array.from(records.values()).map(w=>{
    if(w.id.startsWith('doab:') && w.source==='Directory of Open Access Books' && w.kind!=='paper'){
      w={...w,subjects:directorySubjects(w.id.slice(5),w.subjects)}
    }
    if(w.id!=='doab:32274')return w
    const textbook=i.kind==='textbook' || (!i.kind && i.key.type==='otl')
    return {...w,kind:textbook?'textbook' as const:w.kind,identifiers:[...w.identifiers||[],'OTL:803']}
  }).filter(w=>matches(w,{...i,pdf:false}) && localMatch(w,i))
  const size=i.suggest?7:16,offset=(i.page-1)*size
  return {items:rank(found,i,true).slice(offset,offset+size),more:!i.suggest && offset+size<found.length,sourceTotal:found.length,warnings:[]}
}
// A new manifest creates a new map and thus a new index. No live provider
// response or member-supplied file information is added to either index.
type Keys={openalex:string;title:string;doi?:string;isbn?:string;language?:string}
type Index=Map<string,Work|null>
const indexes=new WeakMap<Map<string,Work>,Index>()
const alex=(w:Work)=>w.identifiers?.find(key=>/^W\d+$/.test(key))
function canonicalDoi(value?:string){
  const key=value?.trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//,'')
  return key && /^10\.\d{4,9}\/[^\s|]+$/.test(key)?key:undefined
}
function doiConflict(w:Work,doi?:string){
  if(!w.doi || !doi)return false
  const key=canonicalDoi(doi)
  return !key || canonicalDoi(w.doi)!==key
}
// Only index supported numbers from the reviewed edition manifest.
function editionCodes(w:Work) {
  const codes:string[]=[]
  for(const raw of [...w.identifiers||[],w.isbn||'']){
    if(/^OCLC:\d+$/.test(raw) || (w.kind==='nonfiction' && /^W\d+$/.test(raw)))codes.push(raw)
    else {
      const isbn=normalizeIsbn(raw)
      if(isbnRE.test(isbn))codes.push(isbn)
    }
  }
  return codes
}
function bookIndex(records:Map<string,Work>){
  const cached=indexes.get(records)
  if(cached)return cached
  const index:Index=new Map()
  for(const w of records.values()){
    if(!w.copy || w.kind==='paper' || onHold(w.copy.sha256))continue
    // Equivalent ISBN-10 and ISBN-13 forms must agree on ownership too.
    const keys=new Set(editionCodes(w).flatMap(code=>isbnRE.test(code)?isbnTerms(code):[code]))
    const doi=canonicalDoi(w.doi)
    if(doi && w.kind==='nonfiction')keys.add(doi)
    for(const key of keys){
      // Ambiguous identifiers must never pick a file by insertion order.
      index.set(key,index.has(key)?null:w)
    }
  }
  indexes.set(records,index)
  return index
}
function matchedEdition(keys:Keys,records:Map<string,Work>):Work|undefined {
  if(!/^W\d+$/.test(keys.openalex))return
  const index=bookIndex(records)
  const direct=index.get(keys.openalex),doi=canonicalDoi(keys.doi)
  if(direct===null)return
  if(direct)return doiConflict(direct,keys.doi)?undefined:direct
  // Several translations can share a DOI and ISBN. Cross-catalog matching
  // requires the same normalized title and consistent edition metadata.
  if(!doi)return
  const byDoi=index.get(doi)
  if(!byDoi || alex(byDoi) || !norm(keys.title) || norm(byDoi.title)!==norm(keys.title))return
  if(keys.language && byDoi.language && keys.language!==byDoi.language)return
  const codes=[byDoi.isbn||'',...byDoi.identifiers||[]].map(normalizeIsbn).filter(code=>isbnRE.test(code))
  if(keys.isbn && codes.length && !findIsbn(codes,normalizeIsbn(keys.isbn)))return
  return byDoi
}
export function matchBook(keys:Keys,records:Map<string,Work>):Work['copy'] {
  return matchedEdition(keys,records)?.copy
}
function decorate(w:Work,records:Map<string,Work>){
  if(w.copy)w={...w,copy:undefined}
  if(w.kind==='paper')return w
  // These OTL and DOAB records point to identical, hash-checked PDF bytes.
  let id=w.id==='otl:803'?'doab:32274':w.id
  const directory=w.source==='Directory of Open Access Books'
  if(directory && !id.startsWith('doab:')){
    const handle=lookup(w.url,false)
    if(handle.type==='doab')id='doab:'+handle.value
  }
  let current=records.get(id)
  if(!current && w.kind==='nonfiction' && (w.source==='OpenAlex' || (directory && !id.startsWith('doab:')))){
    const openalex=alex(w)
    if(openalex)current=matchedEdition({...w,openalex},records)
  }
  if(!current?.copy || onHold(current.copy.sha256) || doiConflict(current,w.doi))return w
  const index=bookIndex(records)
  // Refuse a cross-catalog match if the saved work carries conflicting IDs.
  // An exact directory handle can still resolve its own copy when an alias
  // in the manifest is shared, but that alias cannot be added below.
  if(id!==current.id && w.source==='OpenAlex'){
    const key=alex(w)
    if(w.id.startsWith('oa:') && w.id!=='oa:'+key)return w
    if(w.identifiers?.some(code=>/^W\d+$/.test(code) && code!==key && index.get(code)!==current))return w
  }
  const codes=new Set(w.identifiers)
  if(current.id!==w.id && /^doab:\d+(?:\.\d+)*$/.test(current.id))codes.add(current.id.toUpperCase())
  if(current.id==='doab:32274')codes.add('OTL:803')
  for(const code of editionCodes(current)){
    if(index.get(code)===current && code!==w.isbn)codes.add(code)
  }
  return {...w,copy:current.copy,language:w.language||current.language,identifiers:[...codes].slice(0,40)}
}
// A refreshed manifest replaces the whole set, including after a withdrawal.
// Pass only server-verified IDs to the two indexes that paginate locally.
export type PdfIndex={ids:ReadonlySet<string>;anyDoi:string;sameDoi:string}
const memberships=new WeakMap<Map<string,Work>,PdfIndex>()
function pdfIndex(records:Map<string,Work>){
  const known=memberships.get(records)
  if(known)return known
  const ids=new Set(records.keys())
  if(ids.has('doab:32274'))ids.add('otl:803')
  // Match the directory export's normalized DOIs before paginating. A
  // missing DOI on either side is fine, but two different DOIs conflict.
  const anyDoi:string[]=[],sameDoi:string[]=[]
  for(const [id,w] of records){
    if(!id.startsWith('doab:'))continue
    const handle=id.slice(5)
    if(!w.doi)anyDoi.push(handle)
    else{
      sameDoi.push(handle+'|')
      const doi=canonicalDoi(w.doi)
      if(doi)sameDoi.push(handle+'|'+doi)
    }
  }
  const index={ids,anyDoi:JSON.stringify(anyDoi),sameDoi:JSON.stringify(sameDoi)}
  memberships.set(records,index)
  return index
}
export async function catalogForReader(input:SearchInput, direct:boolean|undefined,
    search:(input:SearchInput,browser?:boolean,pdfs?:PdfIndex)=>Promise<Results>) {
  const records=await editions().catch(()=>undefined)
  if(input.source===copies) return records ? hostedSearch(input,records) :
    {items:[],more:false,warnings:['Hosted books are temporarily unavailable. Please retry.']}
  const result=await search(input,direct,input.pdf && records?.size ? pdfIndex(records) : undefined)
  if(records?.size){
    result.items=result.items.map(w=>decorate(w,records))
    if(result.direct)result.direct=result.direct.map(group=>({...group,fallback:group.fallback.map(w=>decorate(w,records))}))
    // An exact ID can be absent from the provider response during an outage.
    // Include local suggestions even when an online catalog has no typeahead.
    // Never widen a source filter or repeat these matches on later pages.
    const q=input.q.trim()
    if(!input.source && input.kind!=='paper' && q.length>=2 && (input.suggest || !input.page || input.page===1)){
      const key=lookup(q,!!input.suggest)
      if(input.suggest || key.type!=='text' || (!result.items.length&&!result.more)){
        // Preserve the ID already displayed (and possibly bookmarked) when
        // the provider returned the very same verified copy.
        const present=new Set(result.items.map(item=>item.copy?.sha256))
        const local=hostedSearch({...input,q,page:1},records).items.filter(item=>!present.has(item.copy?.sha256))
        if(local.length){
          const ordered=rank([...local,...result.items],{...input,q,page:1,key})
          result.items=input.suggest?ordered.slice(0,7):ordered
        }
      }
    }
  }
  return result
}
export async function withEditions(items:Entry[]){
  if(!items.length)return items
  const records=await editions().catch(()=>new Map<string,Work>())
  return items.map(entry=>{
    const accessible=directoryAccess(entry.work)
    let work=decorate(accessible,records)
    // Rebuild catalog languages on read, including for books saved before
    // language filtering. Never rewrite the member's stored entry or notes.
    if(work.id.startsWith('doab:') && work.source==='Directory of Open Access Books'){
      const handle=work.id.slice(5)
      // Only restore metadata for the indexed directory entry. A publisher
      // record and its verified PDF may carry different, edition-specific credits.
      const canonical=work.url==='https://directory.doabooks.org/handle/20.500.12854/'+handle
      if(work.kind!=='paper' && (canonical || work.copy)){
        work={...work,subjects:directorySubjects(handle,work.subjects)}
      }
      const extra=canonical && work.authors.length<=1?directoryContributors(handle,work.authors[0]||''):{}
      work={...work,...doabLanguages(handle),...extra}
      const codes=canonical?extraIsbns(handle):[]
      if(codes.length){
        const isbn=work.isbn||codes[0]
        const identifiers=[...new Set([...(work.identifiers||[]),...codes])].filter(code=>code!==isbn)
        work={...work,isbn,identifiers:identifiers.slice(0,40)}
      }
    }
    return {...entry,work}
  })
}
