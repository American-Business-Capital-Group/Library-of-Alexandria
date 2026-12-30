import type { SearchInput, Work } from './types.js'
import {contributorNames} from './credits.js'
import {findIsbn, isbnRE, normalizeIsbn} from './isbn.js'
import {languages, shortCodes} from './languages.js'
const OL = 'Open Library'
export const titleIndex = 'OpenAlex title index'
const arxivRE = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?$/i
type Row = Record<string,unknown>
const row = (v:unknown): Row => v && typeof v==='object' ? v as Row : {}
const list = (v:unknown):unknown[] => Array.isArray(v) ? v : []
const rows = (v:unknown) => list(v).map(row)
const plain = (v:unknown, limit=200) => typeof v==='string'
  ? v.replace(/<[^>]{1,500}>/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&nbsp;|[\x00-\x1f\s]+/g,' ').trim().slice(0,limit) : ''
const strings = (v:unknown) => list(v).map(x=>plain(x)).filter(Boolean)
const norm = (s:string) => s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const words = (s?:string) => (s||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const digitYear = (value:unknown) => /^\d{1,4}$/.test(String(value)) && Number(value)>0 ? Number(value) : undefined
function language(value:unknown) {
  const code = plain(value).toLowerCase()
  return /^[a-z]{2}$/.test(code) ? code : shortCodes.get(code)
}
function httpsUrl(value:unknown) {
  if(typeof value !== 'string' || value.length > 1800) return
  try {
    const url = new URL(value)
    if(url.protocol!=='https:' || url.username || url.password) return
    if(url.searchParams.has('_gl')) url.searchParams.delete('_gl')
    return url.href
  } catch { return }
}

// Bibliographic exports use several OCLC prefixes. Bare digits still go
// through the regular ISBN or title parser unless the field is known.
function oclcNumber(raw:string) {
  const value=raw.trim()
  const labeled=/^(?:OCLC\s*[:#]?\s*|\(OCoLC\)\s*)(?:(?:ocm|ocn|on)\s*)?(\d+)$/i.exec(value)
  const marc=/^(?:ocm(\d{8})|ocn(\d{9})|on(\d{10,}))$/i.exec(value)
  return (labeled?.[1] || marc?.[1] || marc?.[2] || marc?.[3])?.replace(/^0+(?=\d)/,'')
}

function lookup(q:string, suggest:boolean) {
  // A pasted source link can contain an edition slug, tracking parameters,
  // a section anchor, or a percent-encoded identifier. Never fetch that URL.
  let s=q.trim().replace(/^(?:doi|openalex|olid|arxiv)\s*:\s*/i,'')
  if(/^https?:\/\//i.test(s)){
    try {
      const url=new URL(s)
      if(url.username || url.password || url.port) return {type:'text',value:q}
      s='https://'+url.hostname+decodeURIComponent(url.pathname)
    } catch { return {type:'text',value:q} }
    s=s.replace(/^https:\/\/(?:pmc\.ncbi\.nlm\.nih\.gov\/articles|www\.ncbi\.nlm\.nih\.gov\/pmc\/articles)\/(?:PMC)?(\d+)(?:\/pdf\/[^/]*)?\/?$/i,'PMC$1')
      .replace(/^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?$/i,'PMID:$1')
      .replace(/^https:\/\/(?:api\.)?openalex\.org\/(?:works\/)?(W\d+)\/?$/i,'$1')
      .replace(/^https:\/\/openlibrary\.org\/(?:works|books)\/(OL\d+[WM])(?:\/.*)?$/i,'$1')
      .replace(/^https:\/\/(?:(?:www|search)\.)?worldcat\.org\/(?:oclc|title(?:\/[^/]+\/oclc)?)\/(\d+)\/?$/i,'OCLC:$1')
      .replace(/^https:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf|html)\/(.+?)\/?$/i,'$1')
      .replace(/^https:\/\/(?:dx\.)?doi\.org\//i,'')
  }
  if(/^https:\/\/directory\.doabooks\.org\//i.test(s)) s=s.replace(/\/$/,'')
  const handle=/^(?:doab[:# ]+|https?:\/\/directory\.doabooks\.org\/handle\/20\.500\.12854\/)(\d+(?:\.\d+)*)$/i.exec(s)
  if(handle) return {type:'doab',value:handle[1]}
  const oclc=oclcNumber(s)
  if(oclc) return {type:'oclc',value:oclc}
  const isbn=normalizeIsbn(s)
  if(isbnRE.test(isbn) || (/^\d{3,12}$/.test(isbn) && (suggest || /^97[89]/.test(isbn) || /^isbn/i.test(q)))) return {type:'isbn', value:isbn}
  if(/^OL\d+[WM]$/i.test(s)) return {type:'olid',value:s.toUpperCase()}
  if(/^W\d+$/i.test(s)) return {type:'openalex',value:s.toUpperCase()}
  const numeric = /^(pmid|pmcid|pmc|otl|lccn|openstax)\s*[:#]?\s*(?:PMC)?(\d+)$/i.exec(s)
  if(numeric) return {type:numeric[1].toLowerCase().replace(/^pmc$/,'pmcid'),value:numeric[2]}
  const accession=s.replace(/\.pdf$/i,'')
  if(arxivRE.test(accession)) return {type:'arxiv',value:accession.replace(/v\d+$/i,'')}
  if(suggest && /^(?:\d{4}\.\d{1,3}|[a-z-]+(?:\.[a-z-]+)?\/\d{2,6})$/i.test(s)) return {type:'arxiv',value:s}
  if(/^10\.\d{4,9}\/[^\s|,]+$/i.test(s) || (suggest && /^10\.\d{4,9}\/?$/.test(s))) return {type:'doi',value:s.toLowerCase()}
  return {type:'text',value:q}
}
type Query = SearchInput & { page:number; key:ReturnType<typeof lookup> }
type Page = {items:Work[]; nextCursor?:string; more:boolean; warning?:string; total?:number}
const empty:Page = {items:[],more:false}
function contributorMatch(names:string[],term?:string){
  if(!term)return true
  const parts=norm(term).split(' ')
  // A reversed name or an omitted middle initial should still match. Keep
  // each contributor separate so a first and last name cannot span authors.
  return names.some(name=>{
    const normalized=norm(name)
    return parts.every(part=>normalized.includes(part))
  })
}
// Match all terms within the specified field. A publisher such as Cambridge
// University Press must survive a "Cambridge Press" filter after pagination.
function fieldMatch(normalized:string,terms:string[]) {
  return terms.every(word=>normalized.includes(word))
}
function matches(w:Work,i:Query) {
  const has = (s:string,term?:string) => !term || fieldMatch(norm(s),norm(term).split(' '))
  return (!i.kind || w.kind===i.kind) && (!i.source || w.source===i.source) &&
    (!i.language || w.language===i.language || !!w.otherLanguages?.includes(i.language)) &&
    (!i.open || w.open) && (!i.pdf || !!w.pdf) &&
    (!i.yearFrom || (w.year??0)>=i.yearFrom) && (!i.yearTo || (w.year??Infinity)<=i.yearTo) &&
    (!i.author || contributorMatch(contributorNames(w),i.author)) && has(w.publisher||'',i.publisher) && has([w.title,...w.subjects].join(' '),i.subject)
}
function localMatch(w:Work,q:Query) {
  const term = norm(q.key.value)
  if(!term) return !q.q
  if(q.key.type==='isbn') return !!findIsbn([w.isbn||'',...w.identifiers||[]].map(normalizeIsbn),q.key.value,q.suggest)
  if(q.key.type==='oclc') return (w.identifiers||[]).some(id=>{
    const number=oclcNumber(id)
    return q.suggest ? number?.startsWith(q.key.value) : number===q.key.value
  })
  if(q.key.type==='doi') return q.suggest ? w.doi?.toLowerCase().startsWith(q.key.value) : w.doi?.toLowerCase()===q.key.value
  const ids = [w.doi,w.isbn,...w.identifiers||[]].filter(Boolean).join(' ')
  if(q.key.type!=='text'){
    const prefix=['openalex','olid'].includes(q.key.type)?'':q.key.type==='pmcid'?'PMC':q.key.type+':'
    const canonical=(s:string)=>s.toLowerCase().replace(/^pmcid\s*:\s*(?:pmc)?/,'pmc')
      .replace(/^(?:oa|ol):/,'').replace(/^pmc:/,'pmc')
    const expected=canonical(prefix+q.key.value)
    return [w.id,...w.identifiers||[]].some(id=>q.suggest ? canonical(id).startsWith(expected) : canonical(id)===expected)
  }
  const text=norm([w.title,...contributorNames(w),w.publisher,...w.subjects,ids].join(' '))
  return term.split(' ').every(token=>text.includes(token))
}

// Keep a selected number visible in the suggestion and in the submitted
// search. Replacing an identifier with a long, ambiguous title loses editions.
export function suggestedIdentifier(work:Work, key:Query['key']) {
  if(key.type==='openalex'){
    const code=[...work.identifiers||[],work.id.replace(/^oa:/,'')].find(v=>/^W\d+$/.test(v) && v.startsWith(key.value))
    if(code)return code
  }
  if(['doab','otl','openstax'].includes(key.type)){
    const prefix=key.type+':'
    const code=[work.id,...work.identifiers||[]].find(v=>v.toLowerCase().startsWith(prefix+key.value) &&
      /^(?:doab:\d+(?:\.\d+)*|(?:otl|openstax):\d+)$/i.test(v))
    if(code)return prefix.toUpperCase()+code.slice(prefix.length)
  }
  if(key.type==='oclc'){
    const id=work.identifiers?.map(oclcNumber).find(n=>n?.startsWith(key.value))
    if(id)return 'OCLC:'+id
  }
  if(key.type==='doi' && work.doi?.toLowerCase().startsWith(key.value) && work.doi.length<=160)return work.doi
  if(key.type==='isbn')return findIsbn([work.isbn||'',...work.identifiers||[]].map(normalizeIsbn),key.value,true)
}

function doiOf(value:unknown) {
  const doi=plain(value,240).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').toLowerCase()
  return /^10\.\d{4,9}\/\S+$/.test(doi)?doi:undefined
}

function rank(items:Work[],i:Query,distinctEditions=false) {
  const term=norm(i.q)
  const seen=new Set<string>()
  function score(w:Work) {
    const title=norm(w.title)
    if(!term) return 0
    if(title===term) return 5
    if(title.startsWith(term+' ')) return 4
    if(title.startsWith(term)) return 3
    if(title.includes(term)) return 2
    return term.split(' ').every(t=>title.includes(t))?1:0
  }
  const works=distinctEditions ? items.slice() : items.filter(w=>{
    const keys=[w.id,...(w.isbn?['isbn:'+w.isbn]:[]),...(w.doi?['doi:'+w.doi.toLowerCase()]:[])]
    if(w.title.length>=16 && w.authors[0]) keys.push(norm(w.title)+'|'+norm(w.authors[0])+'|'+(w.year||''))
    if(keys.some(k=>seen.has(k))) return false
    keys.forEach(k=>seen.add(k))
    return true
  })
  if(i.sort==='title') return works.sort((a,b)=>a.title.localeCompare(b.title))
  if(i.sort==='newest') return works.sort((a,b)=>(b.year??0)-(a.year??0))
  if(i.sort==='oldest') return works.sort((a,b)=>(a.year??Infinity)-(b.year??Infinity))
  return works.sort((a,b)=>score(b)-score(a))
}


export type { Query, Page, Row }
export { row,list,rows,plain,strings,norm,words,digitYear,languages,language,httpsUrl,lookup,matches,contributorMatch,fieldMatch,oclcNumber,localMatch,doiOf,rank,isbnRE,arxivRE,empty }
