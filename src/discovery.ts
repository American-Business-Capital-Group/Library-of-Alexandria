import type { SearchInput, Results, Work } from './types.js'
import { api } from './api.js'
import {requestSignal} from './requestSignal.js'
import { matchesLive, openAlexClient } from './openalex.js'
import { lookup, rank, row, titleIndex, type Query } from './query.js'
import {textbookQuery, unknownTextbook} from './textbook-links.js'

// A sparse prefix may need several bounded reads to complete one page.
// Keep partial matches private until the page is known to be complete.
type ScanProgress=(checked:number,total:number)=>void
async function searchTitles(input:SearchInput,signal:AbortSignal,progress?:ScanProgress):Promise<Results> {
  const items:Work[]=[]
  const scanned=new Set<string>()
  let cursors=input.cursors, edition:string|undefined
  while(true){
    signal.throwIfAborted()
    const result=await api<Results>('search',{...input,cursors,direct:false},signal)
    signal.throwIfAborted()
    if(result.warnings.length)throw Error(result.warnings.join(' '))
    if(!result.archive || (edition && edition!==result.archive.version) || result.direct?.length ||
      (result.scan && (input.suggest || scanned.has(result.scan) || scanned.size>=999)))
      throw Error('The installed title index could not be read. Retry this search.')
    edition=result.archive.version
    items.push(...result.items)
    if(!result.scan)return {...result,items}
    if(result.progress)progress?.(result.progress.checked,result.progress.total)
    scanned.add(result.scan)
    cursors={title:result.scan}
  }
}

export async function catalogSearch(request:SearchInput, signal:AbortSignal, progress?:ScanProgress):Promise<Results> {
  if(request.source===titleIndex)return searchTitles(request,signal,progress)
  const input=textbookQuery(request)
  if(!input)return {items:[],more:false,warnings:[unknownTextbook]}
  const result=await api<Results>('search',{...input,direct:true},signal)
  if(!result.direct?.length && !result.archive) return result
  const resolved=await resolveSources(input,result,signal)
  if(result.archive || result.direct?.some(group=>group.feed==='books')){
    // Only the browser has the refreshed metadata at this point. Ask the
    // library for matching editions without submitting notes or provider URLs.
    const requests=resolved.items.flatMap((w,index)=>{
      if(w.source!=='OpenAlex' || w.kind!=='nonfiction' || w.copy)return []
      const openalex=w.identifiers?.find(key=>/^W\d{1,16}$/.test(key))
      if(!openalex || (result.archive && !w.doi))return []
      return [{index,key:{openalex,title:w.title,doi:w.doi,isbn:w.isbn,language:w.language}}]
    })
    if(requests.length){
      signal.throwIfAborted()
      try{
        const timeout=AbortSignal.timeout(input.suggest?1000:2500)
        const copies=await api<Array<Work['copy']|null>>('matchBooks',requests.map(r=>r.key),requestSignal(signal,timeout))
        if(copies.length===requests.length)requests.forEach(({index},i)=>{
          const copy=copies[i]
          if(copy)resolved.items[index]={...resolved.items[index],copy}
        })
      }catch{
        signal.throwIfAborted()
        resolved.warnings.push('Library PDF availability could not be checked. You can still use the source links.')
      }
    }
  }
  return resolved
}

export async function resolveSources(input:SearchInput, result:Results, signal:AbortSignal):Promise<Results> {
  const {direct,omitIds,...served}=result
  if(input.source===titleIndex)return served
  if(!direct?.length && !served.archive) return served
  const q=input.q.trim()
  const query:Query={...input,q,page:input.suggest?1:input.page||1,key:lookup(q,!!input.suggest)}
  const client=openAlexClient(async(base,params)=>{
    signal.throwIfAborted()
    const url=new URL(base)
    if(url.origin!=='https://api.openalex.org') throw Error('Unknown catalog')
    url.search=new URLSearchParams(params).toString()
    const timeout=AbortSignal.timeout(input.suggest?2600:9500)
    const response=await fetch(url,{signal:requestSignal(signal,timeout),credentials:'omit',
      referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',headers:{Accept:'application/json'}})
    if(!response.ok) throw Error(String(response.status))
    return row(await response.json())
  },false)
  if(served.archive && served.items.length){
    // One optional metadata lookup enriches this exact page. Never remove a
    // cataloged ID if the live service is incomplete, unavailable or updated.
    const keys=served.items.map(w=>w.identifiers?.[0]||'').filter(id=>/^W\d+$/.test(id))
    if(!keys.length)return served
    try {
      const data=await client.openAlex({...query,page:1,key:{type:'openalex',value:keys.join('|')}},true)
      const byId=new Map(data.items.map(work=>[work.identifiers?.[0],work]))
      served.items=served.items.map(w=>{
        const hit=byId.get(w.identifiers?.[0])
        return hit?{...hit,id:w.id,copy:w.copy}:w
      })
    }catch{signal.throwIfAborted()}
    return served
  }
  if(!direct?.length)return served
  const warnings=served.warnings.slice()
  let more=served.more, sourceTotal=served.sourceTotal
  const removed=new Set(omitIds)
  const groups=await Promise.all(direct.map(async ({feed,fallback,hasMore})=>{
    const label=feed==='arxiv'?'arXiv':feed==='books'?'OpenAlex books':'OpenAlex papers'
    try {
      const page=await (feed==='arxiv'?client.arxiv(query):client.openAlex(query,feed==='books'))
      if(input.source && direct.length===1 && Number.isSafeInteger(page.total)) sourceTotal=page.total
      if(!page.more && (page.total||0)>10000 && !input.suggest)
        warnings.push(label+' reached its paging limit. Filter by subject or year to continue.')
      more ||= page.more
      return page.items.filter(w=>!removed.has(w.id) && matchesLive(w,query))
    } catch(error) {
      signal.throwIfAborted()
      const status=error instanceof Error && error.message==='429'?' reached its request limit.':' is currently unavailable.'
      warnings.push(label+status+(fallback.length?' Showing saved matches.':''))
      more ||= hasMore
      return fallback
    }
  }))
  // Interleave sources before deduplication so a large provider never hides a smaller one.
  groups.unshift(served.items)
  const combined:Work[]=[]
  for(let index=0;groups.some(group=>index<group.length);index++)
    for(const group of groups) if(group[index]) combined.push(group[index])
  const items=rank(combined,query,input.source==='OpenAlex' && input.kind==='nonfiction' && !served.items.length)
  return {items:input.suggest?items.slice(0,7):items,more:!input.suggest && more,warnings,sourceTotal,next:served.next}
}
