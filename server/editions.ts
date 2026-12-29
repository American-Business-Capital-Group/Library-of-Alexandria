import {onHold} from './publication-holds.js'
import type { Entry, Results, SearchInput, Work } from '../src/types.js'
import {lookup,localMatch,matches,rank,type Query} from '../src/query.js'
import {catalogObject} from './catalog-db.js'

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
    if(!onHold(f.sha256))records.set(w.id,w)
  }
  published=records
  expires=Date.now()+ttl
  return records
}
export function hostedSearch(input:SearchInput,records:Map<string,Work>):Results {
  const q=input.q.trim()
  const i:Query={...input,q,source:undefined,page:input.suggest?1:input.page||1,key:lookup(q,!!input.suggest)}
  const found=Array.from(records.values()).map(w=>{
    if(w.id!=='doab:32274')return w
    const textbook=i.kind==='textbook' || (!i.kind && i.key.type==='otl')
    return {...w,kind:textbook?'textbook' as const:w.kind,identifiers:[...w.identifiers||[],'OTL:803']}
  }).filter(w=>matches(w,{...i,pdf:false}) && localMatch(w,i))
  const size=i.suggest?7:16,offset=(i.page-1)*size
  return {items:rank(found,i,true).slice(offset,offset+size),more:!i.suggest && offset+size<found.length,sourceTotal:found.length,warnings:[]}
}
function decorate(w:Work,records:Map<string,Work>){
  // These OTL and DOAB records point to identical, hash-checked PDF bytes.
  const current=records.get(w.id==='otl:803'?'doab:32274':w.id)
  if(current)return {...w,copy:current.copy}
  if(w.source==='OpenAlex' && w.kind==='nonfiction'){
    const id=w.identifiers?.find(key=>/^W\d+$/.test(key))
    const match=id && Array.from(records.values()).find(item=>item.identifiers?.includes(id))
    if(match)return {...w,copy:match.copy}
  }
  return w
}
export async function catalogForReader(input:SearchInput, direct:boolean|undefined,
    search:(input:SearchInput,browser?:boolean)=>Promise<Results>) {
  const records=await editions().catch(()=>undefined)
  if(input.source===copies) return records ? hostedSearch(input,records) :
    {items:[],more:false,warnings:['Hosted books are temporarily unavailable. Please retry.']}
  const result=await search(input,direct)
  if(records?.size)result.items=result.items.map(w=>decorate(w,records))
  return result
}
export async function withEditions(items:Entry[]){
  if(!items.length)return items
  const records=await editions().catch(()=>undefined)
  return records?.size?items.map(e=>({...e,work:decorate(e.work,records)})):items
}
