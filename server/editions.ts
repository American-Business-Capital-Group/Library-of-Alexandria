import type { Entry, Results, SearchInput, Work } from '../src/types.js'
import {lookup,localMatch,matches,rank,type Query} from '../src/query.js'
import {catalogObject} from './catalog-db.js'

const ttl=30000
const copies='Hosted books'
let published:Map<string,Work>|undefined
let expires=0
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
    records.set(w.id,w)
  }
  published=records
  expires=Date.now()+ttl
  return records
}
export function hostedSearch(input:SearchInput,records:Map<string,Work>):Results {
  const q=input.q.trim()
  const i:Query={...input,q,source:undefined,page:input.suggest?1:input.page||1,key:lookup(q,!!input.suggest)}
  const found=Array.from(records.values()).filter(w=>matches(w,{...i,pdf:false}) && localMatch(w,i))
  const size=i.suggest?7:16,offset=(i.page-1)*size
  return {items:rank(found,i).slice(offset,offset+size),more:!i.suggest && offset+size<found.length,sourceTotal:found.length,warnings:[]}
}
function decorate(w:Work,records:Map<string,Work>){
  const current=records.get(w.id)
  return current?{...w,copy:current.copy}:w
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
