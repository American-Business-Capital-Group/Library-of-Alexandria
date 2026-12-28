import type { SearchInput, Work } from './types.js'
const OL = 'Open Library'
const isbnRE = /^(?:97[89]\d{10}|\d{9}[\dX])$/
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
const languages:Record<string,string> = {en:'eng', es:'spa', de:'ger', fr:'fre', it:'ita', pt:'por', ja:'jpn', zh:'chi', ru:'rus', ar:'ara', hi:'hin', ko:'kor', nl:'dut', pl:'pol', sv:'swe', tr:'tur', he:'heb', uk:'ukr'}
function language(value:unknown) {
  const code = plain(value).toLowerCase()
  return /^[a-z]{2}$/.test(code) ? code : Object.keys(languages).find(k=>languages[k]===code)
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

function lookup(q:string, suggest:boolean) {
  const s=q.trim().replace(/^https?:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)\/?$/i,'$1')
    .replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?$/i,'PMID:$1')
    .replace(/^https?:\/\/(?:dx\.)?(?:doi\.org|openalex\.org|openlibrary\.org\/(?:works|books)|arxiv\.org\/(?:abs|pdf))\//i,'')
    .replace(/^(?:doi|openalex|olid|arxiv)\s*:\s*/i,'').replace(/\.pdf$/i,'')
  const handle=/^(?:doab[:# ]+|https?:\/\/directory\.doabooks\.org\/handle\/20\.500\.12854\/)(\d+(?:\.\d+)*)$/i.exec(s)
  if(handle) return {type:'doab',value:handle[1]}
  const isbn=s.replace(/^isbn(?:-?1[03])?[\s:]+/i,'').replace(/[\s‐‑–-]/g,'').toUpperCase()
  if(isbnRE.test(isbn) || (/^\d{3,12}$/.test(isbn) && (suggest || /^97[89]/.test(isbn) || /^isbn/i.test(q)))) return {type:'isbn', value:isbn}
  if(/^OL\d+[WM]$/i.test(s)) return {type:'olid',value:s.toUpperCase()}
  if(/^W\d+$/i.test(s)) return {type:'openalex',value:s.toUpperCase()}
  const numeric = /^(pmid|pmc|pmcid|otl|oclc|lccn)\s*[:#]?\s*(?:PMC)?(\d+)$/i.exec(s)
  if(numeric) return {type:numeric[1].toLowerCase().replace(/^pmc$/,'pmcid'),value:numeric[2]}
  if(arxivRE.test(s)) return {type:'arxiv',value:s.replace(/v\d+$/i,'')}
  if(/^10\.\d{4,9}\/[^\s|,]+$/i.test(s) || (suggest && /^10\.\d{4,9}\/?$/.test(s))) return {type:'doi',value:s.toLowerCase()}
  return {type:'text',value:q}
}
type Query = SearchInput & { page:number; key:ReturnType<typeof lookup> }
type Page = {items:Work[]; nextCursor?:string; more:boolean; warning?:string; total?:number}
const empty:Page = {items:[],more:false}
function matches(w:Work,i:Query) {
  const has = (s:string,term?:string) => !term || norm(s).includes(norm(term))
  return (!i.kind || w.kind===i.kind) && (!i.source || w.source===i.source) &&
    (!i.language || w.language===i.language) && (!i.open || w.open) && (!i.pdf || !!w.pdf) &&
    (!i.yearFrom || (w.year??0)>=i.yearFrom) && (!i.yearTo || (w.year??Infinity)<=i.yearTo) &&
    has(w.authors.join(' '),i.author) && has(w.publisher||'',i.publisher) && has([w.title,...w.subjects].join(' '),i.subject)
}
function localMatch(w:Work,q:Query) {
  const term = norm(q.key.value)
  if(!term) return !q.q
  if(q.key.type==='isbn') return [w.isbn,...w.identifiers||[]].some(value=>{
    const candidate=value?.replace(/[\s‐‑–-]/g,'').toUpperCase()
    return candidate && isbnRE.test(candidate) && candidate.startsWith(q.key.value)
  })
  if(q.key.type==='doi') return q.suggest ? w.doi?.toLowerCase().startsWith(q.key.value) : w.doi?.toLowerCase()===q.key.value
  const ids = [w.doi,w.isbn,...w.identifiers||[]].filter(Boolean).join(' ')
  if(q.key.type!=='text'){
    const prefix=['openalex','olid'].includes(q.key.type)?'':q.key.type+':'
    const expected=norm(prefix+q.key.value)
    return [w.id,...w.identifiers||[]].some(id=>q.suggest ? norm(id).startsWith(expected) : norm(id)===expected)
  }
  const text=norm([w.title,...w.authors,w.publisher,...w.subjects,ids].join(' '))
  return term.split(' ').every(token=>text.includes(token))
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
export { row,list,rows,plain,strings,norm,words,digitYear,languages,language,httpsUrl,lookup,matches,localMatch,doiOf,rank,isbnRE,arxivRE,empty }
