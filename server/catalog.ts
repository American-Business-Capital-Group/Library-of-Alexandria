import type { SearchInput, Work, Results } from '../src/types.js'

import {openStax} from './openstax.js'
import {pmc} from './pmc.js'
import {indexedDoab} from './doab-index.js'
import {indexedOtl} from './otl-index.js'
import {arxiv as arxivWorks} from './arxiv.js'
import {alexKey} from './catalog-db.js'
import {opening} from './browse-data.js'

const DOAB = 'Directory of Open Access Books'
const STAX = 'OpenStax'
const PMC = 'PubMed Central'
const BOOKS = 'OpenAlex books'
const OL = 'Open Library'
const OTL = 'Open Textbook Library'
const OA = 'OpenAlex'
const CR = 'Crossref'
const AR = 'arXiv'
const otl = 'https://open.umn.edu/opentextbooks/textbooks'
const isbnRE = /^(?:97[89]\d{10}|\d{9}[\dX])$/
const arxivRE = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?$/i

function book(key:string, isbn:string, title:string, author:string, year:number, publisher:string, subjects:string[],open=false):Work {
  return { id:'ol:'+key, title, authors:[author], year, publisher, subjects, isbn, identifiers:[key],
    source:OL, kind:'nonfiction', url:'https://openlibrary.org/works/'+key, open, language:'en' }
}
function textbook(key:number, slug:string, isbn:string, title:string, authors:string[], year:number, publisher:string, subjects:string[], pdf?:string):Work {
  return { id:'otl:'+key, title, authors, year, publisher, subjects, isbn, identifiers:['OTL:'+key],
    source:OTL, kind:'textbook', url:otl+'/'+slug, open:true, language:'en', pdf }
}
function paper(key:string, doi:string, title:string, authors:string[], year:number, publisher:string, subjects:string[], identifiers:string[], pdf?:string):Work {
  const source = doi.startsWith('10.48550/arxiv.') ? AR : OA
  return { id:'doi:'+doi, title, authors, year, publisher, subjects, doi, identifiers:[key,...identifiers], pdf,
    source, kind:'paper', url:source===AR ? 'https://arxiv.org/abs/'+doi.slice(15) : 'https://doi.org/'+doi, open:!!pdf, language:'en' }
}

// Metadata only. These choices also work when all of the discovery services are offline.
const picks:Work[] = [
  book('OL15992072W','9780374275631','Thinking, Fast and Slow','Daniel Kahneman',2011,'Farrar, Straus and Giroux',['Psychology','Decision making','Behavioral economics']),
  textbook(191,'principles-of-economics-191','9781938168239','Principles of Economics',['Steven A. Greenlaw','David A. Shapiro','Daniel MacDonald'],2022,'OpenStax',['Economics','Business','Finance']),
  paper('W2626778328','10.48550/arxiv.1706.03762','Attention Is All You Need',['Ashish Vaswani','Noam Shazeer','Niki Parmar','Jakob Uszkoreit','Llion Jones','Aidan N. Gomez','Łukasz Kaiser','Illia Polosukhin'],2017,'arXiv',['Computer science','Artificial intelligence','Machine learning','Transformers'],['arXiv:1706.03762'],'https://arxiv.org/pdf/1706.03762'),
  book('OL1892617W','9780553380163','A Brief History of Time','Stephen Hawking',1988,'Bantam Books',['Physics','Astronomy','Cosmology']),
  textbook(167,'biology-2e','9781947172517','Biology',['Mary Ann Clark','Jung Choi','Matthew Douglas'],2018,'OpenStax',['Biology','Life sciences'],'https://d3bxy9euw4e147.cloudfront.net/oscms-prodcms/media/documents/Biology2e-OP_aHSFm3Y.pdf'),
  paper('W3011865677','10.2307/1914185','Prospect Theory: An Analysis of Decision under Risk',['Daniel Kahneman','Amos Tversky'],1979,'Econometrica',['Behavioral economics','Psychology','Decision making'],[]),
  book('OL17075811W','9780062316097','Sapiens: A Brief History of Humankind','Yuval Noah Harari',2011,'Harper',['Anthropology','World history','Civilization']),
  textbook(10,'calculus','9780961408824','Calculus',['Gilbert Strang'],1991,'Wellesley-Cambridge Press',['Mathematics','Calculus']),
  paper('W2252795400','10.1103/physrevlett.116.061102','Observation of Gravitational Waves from a Binary Black Hole Merger',['B. P. Abbott','LIGO Scientific Collaboration','Virgo Collaboration'],2016,'Physical Review Letters',['Physics','Astronomy','Black holes'],['arXiv:1602.03837','PMID:26918975'],'https://arxiv.org/pdf/1602.03837'),
  book('OL15118378W','9780393338829','The Big Short','Michael Lewis',2010,'W. W. Norton & Company',['Economics','Finance','Financial crises']),
  textbook(75,'research-methods-in-psychology-3rd-american-edition','9781999198107','Research Methods in Psychology',['Carrie Cuttler','Rajiv S. Jhangiani','Dana C. Leighton'],2019,'Kwantlen Polytechnic University',['Psychology','Research methods']),
  paper('W2144981148','10.1371/journal.pmed.0020124','Why Most Published Research Findings Are False',['John P. A. Ioannidis'],2005,'PLOS Medicine',['Medicine','Statistics','Research methods'],['PMID:16060722'],'https://journals.plos.org/plosmedicine/article/file?id=10.1371/journal.pmed.0020124&type=printable'),
  book('OL1966488W','9780198788607','The Selfish Gene','Richard Dawkins',1976,'Oxford University Press',['Evolution','Genetics','Biology']),
  textbook(137,'managerial-accounting','9781453345290','Managerial Accounting',['Kurt Heisinger','Joe Hoyle'],2012,'Saylor Foundation',['Business','Accounting','Finance'],'https://resources.saylor.org/wwwresources/archived/site/textbooks/Managerial%20Accounting.pdf'),
  paper('W2919115771','10.1038/nature14539','Deep learning',['Yann LeCun','Yoshua Bengio','Geoffrey E. Hinton'],2015,'Nature',['Neural networks','Computer science','Artificial intelligence','Machine learning'],['PMID:26017442'],'https://hal.science/hal-04206682v1/file/Lecun2015.pdf'),
  book('OL17930368W','9780735211292','Atomic Habits','James Clear',2018,'Avery',['Behavior','Psychology','Personal growth']),
  textbook(390,'astronomy','9781951693503','Astronomy',['Andrew Fraknoi','David Morrison','Sidney C. Wolff'],2022,'OpenStax',['Astronomy','Space science']),
  paper('W2126466006','10.1038/171737a0','Molecular Structure of Nucleic Acids: A Structure for Deoxyribose Nucleic Acid',['James D. Watson','Francis H. C. Crick'],1953,'Nature',['Biology','DNA','Genetics'],['PMID:13054692']),
  book('OL76827W','9780226763743','The Wealth of Nations','Adam Smith',1776,'University of Chicago Press',['Economics','Markets','History'],true),
  textbook(196,'introductory-statistics-2013','9781961584327','Introductory Statistics',['Barbara Illowsky','Susan Dean'],2023,'OpenStax',['Statistics','Mathematics','Data science']),
  paper('W2949650786','10.48550/arxiv.1512.03385','Deep Residual Learning for Image Recognition',['Kaiming He','Xiangyu Zhang','Shaoqing Ren','Jian Sun'],2015,'arXiv',['Computer science','Computer vision','Machine learning'],['arXiv:1512.03385'],'https://arxiv.org/pdf/1512.03385'),
  book('OL515051W','9780141880983','On the Origin of Species','Charles Darwin',1859,'Penguin',['Biology','Evolution','Natural history'],true),
  textbook(61,'college-physics','9781951693602','College Physics',['Paul Peter Urone','Roger Hinrichs'],2022,'OpenStax',['Physics','Science']),
  paper('W2752617332','10.1016/0304-405x(76)90026-x','Theory of the firm: Managerial behavior, agency costs and ownership structure',['Michael C. Jensen','William H. Meckling'],1976,'Journal of Financial Economics',['Finance','Economics','Corporate governance'],[]),
]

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
  if(q.key.type==='isbn') return w.isbn?.startsWith(term)
  if(q.key.type==='doi') return q.suggest ? w.doi?.startsWith(q.key.value) : w.doi===q.key.value
  const ids = [w.doi,w.isbn,...w.identifiers||[]].filter(Boolean).join(' ')
  if(q.key.type!=='text'){
    const prefix=['openalex','olid'].includes(q.key.type)?'':q.key.type+':'
    return w.identifiers?.some(id=>norm(id)===norm(prefix+q.key.value))
  }
  const text=norm([w.title,...w.authors,w.publisher,...w.subjects,ids].join(' '))
  return term.split(' ').every(token=>text.includes(token))
}

// Only these fixed catalog endpoints receive search terms. Never fetch publisher URLs.
async function request(base:string,params:Record<string,string>,i:Query):Promise<Row> {
  const url = new URL(base)
  url.search = new URLSearchParams(params).toString()
  if(url.hostname==='api.openalex.org' && alexKey()) url.searchParams.set('api_key',alexKey()!)
  const res = await fetch(url,{headers:{accept:'application/json','user-agent':'Alexandria/1.0 (personal research catalog)'},signal:AbortSignal.timeout(i.suggest ? 2200 : 6500),redirect:'error'})
  if(res.status===404) return {}
  if(!res.ok) throw new Error(String(res.status))
  return row(await res.json())
}

// The general-purpose catalog mixes novels and scholarship. Require a positive
// subject signal and drop mixed fiction tags even on exact identifier searches.
const educational = /\b(?:textbooks?|text books?|open educational resources?|study guides?|coursebooks?)\b/i
const factual = /\b(?:non[- ]?fiction|biograph\w*|autobiograph\w*|memoirs?|histor\w+|scien\w+|mathematics|math|statistics|probability|calcul\w+|algebra|geometry|chemistry|biology|physics|geography|geology|anthropology|philosophy|sociology|psychology|self.help|self.improvement|personal growth|engineering|technology|comput\w+|programming|software|economic\w*|business|finance|financial|management|accounting|law|legal|government|politic\w*|diplomacy|medicine|medical|health|anatomy|nursing|environment\w*|education|research|study and teaching|reference|encyclop\w+|dictionar\w+|manuals?|handbooks?|guides?|essays?|interviews?|journalism|religion|theology|spirituality|travel|cooking|cookbooks?|sports|art|music|design|architecture|photography|linguistics|rhetoric|criticism|culture|evolution|genetics|natural history|astronomy|cosmology|civilization|warfare|marketing|entrepreneur\w*|leadership|invest\w+|agriculture|industry|industries|commerce|real estate|public policy)\b/i
const imaginative = /\b(?:fiction|novels?|short stories|fantasy|romance fiction|poetry|comic books|fairy tales|manga|thrillers?)\b/i

async function openLibrary(i:Query):Promise<Page> {
  const {type,value}=i.key
  const clauses:string[]=[]
  if(type==='isbn') clauses.push('isbn:'+value+(isbnRE.test(value)?'':'*'))
  else if(type==='olid') clauses.push(value.endsWith('W')?'key:/works/'+value:'edition_key:'+value)
  else if(type==='lccn' || type==='oclc') clauses.push(type+':'+value)
  else if(type==='text' && words(i.q)) clauses.push(i.suggest ? 'title:('+words(i.q)+'*)' : '('+words(i.q)+')')
  if(i.kind==='textbook') clauses.push('subject:textbooks')
  if(i.author) clauses.push('author:('+words(i.author)+')')
  if(i.publisher) clauses.push('publisher:('+words(i.publisher)+')')
  if(i.subject) clauses.push('subject:('+words(i.subject)+')')
  if(!clauses.length) clauses.push('subject:nonfiction')
  if(i.language && languages[i.language]) clauses.push('language:'+languages[i.language])
  if(i.open) clauses.push('ebook_access:public')
  if(i.yearFrom || i.yearTo) clauses.push('first_publish_year:['+(i.yearFrom||'*')+' TO '+(i.yearTo||'*')+']')
  if(type==='text') clauses.push('-subject:fiction')
  const size=i.suggest?10:20
  const params:Record<string,string> = {
    q:clauses.join(' AND '),fields:'key,title,author_name,subject,first_publish_year,publisher,language,isbn,ebook_access,cover_i,oclc,lccn',
    page:String(i.page),limit:String(size),lang:i.language||'en'
  }
  if(i.sort==='newest' || i.sort==='oldest') params.sort=i.sort==='newest'?'new':'old'
  const data=await request('https://openlibrary.org/search.json',params,i)
  const items:Work[]=[]
  for(const r of rows(data.docs)) {
    const key = plain(r.key).match(/^\/works\/(OL\d+[WM])$/)?.[1]
    const title = plain(r.title,1000)
    if(!key || !title) continue
    const tags=strings(r.subject)
    if(tags.some(s=>imaginative.test(s.replace(/non[- ]fiction/ig,''))) || /:\s*a novel\b/i.test(title)) continue
    const textbook = tags.some(s=>educational.test(s))
    if(!textbook && !tags.some(s=>factual.test(s))) continue
    const isbns=strings(r.isbn).filter(s=>isbnRE.test(s))
    const isbn=(type==='isbn' && isbns.find(x=>x.startsWith(value))) || isbns.find(x=>x.startsWith('978')) || isbns[0]
    const publishers=strings(r.publisher)
    const langs=strings(r.language).map(language).filter(Boolean)
    const identifiers=[key,...(type==='olid' && value!==key?[value]:[]), ...strings(r.oclc).slice(0,2).map(x=>'OCLC:'+x),...strings(r.lccn).slice(0,2).map(x=>'LCCN:'+x),...isbns.filter(x=>x!==isbn)]
    items.push({id:'ol:'+key,kind:textbook?'textbook':'nonfiction',title,authors:strings(r.author_name).slice(0,60),
      year:digitYear(r.first_publish_year), publisher:publishers.find(s=>i.publisher && norm(s).includes(norm(i.publisher))) || publishers[0],
      source:OL,url:'https://openlibrary.org/'+(key.endsWith('W')?'works/':'books/')+key,open:r.ebook_access==='public',
      isbn,identifiers:identifiers.slice(0,40),language:langs.includes(i.language||'en')?i.language||'en':langs[0],
      subjects:tags.filter(s=>!s.includes(':') && !s.includes('->')).slice(0,80),
      cover:typeof r.cover_i==='number' && r.cover_i>0?'https://covers.openlibrary.org/b/id/'+r.cover_i+'-M.jpg':undefined})
  }
  return {items,total:Number(data.numFound),more:Number(data.numFound)>i.page*size}
}

function doiOf(value:unknown) {
  const doi=plain(value,240).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').toLowerCase()
  return /^10\.\d{4,9}\/\S+$/.test(doi)?doi:undefined
}

export async function alexPage(params:Record<string,string>,i:Query,feed:'books'|'papers'|'arxiv') {
  const size=Number(params.per_page), current=i.cursors?.[feed]
  const cursor=!i.suggest && !!alexKey() && (i.page===1 || !!current)
  if(!cursor && i.page*size>10000) return {data:{meta:{count:0},results:[]} as Row,more:false}
  const paging:Record<string,string>=cursor?{cursor:current||'*'}:{page:String(i.page)}
  const data=await request('https://api.openalex.org/works',{...params,...paging},i)
  const meta=row(data.meta),nextCursor=cursor?plain(meta.next_cursor,2048)||undefined:undefined
  const more=!i.suggest && Number(meta.count)>size*i.page && (cursor?!!nextCursor:(i.page+1)*size<=10000)
  return {data,more,nextCursor}
}

async function openAlex(i:Query,books=false):Promise<Page> {
  const {type,value}=i.key
  const arxiv=i.source===AR || (type==='arxiv' && !i.source)
  const filter=[books?'type:book':'type:article|review|conference-paper|preprint']
  if(type==='isbn') {
    if(!isbnRE.test(value)) return empty
    filter.push('isbn:'+value)
  }
  if(type==='doi') filter.push((i.suggest?'doi_starts_with:':'doi:')+value)
  if(type==='arxiv') filter.push('doi:10.48550/arxiv.'+value)
  else if(arxiv) filter.push('doi_starts_with:10.48550/arxiv.')
  if(type==='openalex'||type==='pmid') filter.push(type+':'+value)
  if(type==='pmcid') filter.push('pmcid:PMC'+value)
  if(i.author) filter.push('raw_author_name.search:'+words(i.author))
  if(i.language) filter.push('language:'+i.language)
  if(i.yearFrom||i.yearTo) filter.push('publication_year:'+(i.yearFrom||'')+'-'+(i.yearTo||''))
  if(i.open || i.pdf || (!books && !i.q && !i.subject && !i.author && !i.publisher)) filter.push('is_oa:true')
  if(i.pdf && !arxiv) filter.push('has_pdf_url:true')
  const suggest=i.suggest && type==='text' && !i.open && !i.pdf && !i.yearFrom && !i.yearTo && !i.publisher && !i.language && !i.author && !i.subject
  if(!suggest && type==='text' && words(i.q)) filter.push('title.search:'+words(i.q))
  if(i.subject) filter.push('title_and_abstract.search:'+words(i.subject))
  const size=i.suggest?8:i.source?16:8
  // Autocomplete is designed for partial titles but omits year, publication
  // type and access data. Resolve its work IDs in a single metadata request.
  let suggestions:string[]=[]
  if(suggest){
    const result=await request('https://api.openalex.org/autocomplete/works',{q:i.q,filter:filter.join(',')},i)
    suggestions=rows(result.results).map(r=>plain(r.id).split('/').pop()||'').filter(s=>/^W\d+$/.test(s))
    if(!suggestions.length) return empty
    filter.push('openalex:'+suggestions.join('|'))
  }
  if(i.publisher && !arxiv && type==='text'){
    const journals=await request('https://api.openalex.org/autocomplete/sources',{q:i.publisher},i)
    const journalIds=rows(journals.results).filter(x=>norm(plain(x.display_name)).includes(norm(i.publisher!)))
      .map(x=>plain(x.id).split('/').pop()).filter(id=>id && /^S\d+$/.test(id))
    if(journalIds.length) filter.push('primary_location.source.id:'+journalIds.join('|'))
    else {
      const publishers=await request('https://api.openalex.org/autocomplete/publishers',{q:i.publisher},i)
      const ids=rows(publishers.results).map(x=>plain(x.id).split('/').pop()).filter(id=>id && /^P\d+$/.test(id))
      if(ids.length) filter.push('primary_location.source.host_organization_lineage:'+ids.join('|'))
    }
  }
  const params:Record<string,string>={
    corpus:'all',per_page:String(size),
    select:'id,title,publication_year,open_access,primary_location,best_oa_location,authorships,doi,primary_topic,type,language,ids'
  }
  params.filter=filter.join(',')
  if(!suggest && (i.sort==='newest' || i.sort==='oldest')) params.sort='publication_year:'+(i.sort==='newest'?'desc':'asc')
  const feed=books?'books':'papers'
  let page=await alexPage(params,i,feed)
  let data=page.data
  if(!i.suggest && type==='text' && !i.author && /^[\p{L}' .-]{3,70}$/u.test(i.q) && row(data.meta).count===0) {
    params.filter=filter.map(s=>s.replace(/^title\.search:/,'raw_author_name.search:')).join(',')
    page=await alexPage(params,i,feed)
    data=page.data
  }
  const items:Work[]=[]
  const records=rows(data.results)
  if(suggest) records.sort((a,b)=>suggestions.indexOf(plain(a.id).split('/').pop()!)-suggestions.indexOf(plain(b.id).split('/').pop()!))
  for(const r of records) {
    const key=plain(r.id).match(/\/(W\d+)$/)?.[1]
    const title=plain(r.title||r.display_name,1000)
    if(!key || !title) continue
    const doi=doiOf(r.doi||r.external_id)
    const arxivId=type==='arxiv'?value:doi?.startsWith('10.48550/arxiv.')?doi.slice(15):''
    const preprint=arxivRE.test(arxivId)
    if(arxiv && !preprint) continue
    if(books && (r.type!=='book' || /\b(?:a novel|a romance|a novella|short stories|collected poems)\b/i.test(title))) continue
    const oa=row(r.best_oa_location)
    const journal=row(row(r.primary_location).source)
    const pdf=preprint?'https://arxiv.org/pdf/'+arxivId:httpsUrl(oa.pdf_url)
    const url=preprint?'https://arxiv.org/abs/'+arxivId:httpsUrl(oa.landing_page_url) || httpsUrl(row(r.open_access).oa_url) || (doi?'https://doi.org/'+doi:'https://openalex.org/'+key)
    const topic=row(r.primary_topic)
    const pmid=plain(row(r.ids).pmid).split('/').filter(Boolean).at(-1)
    const isbns=books?strings(row(r.ids).isbn).map(x=>x.replace(/[\s-]/g,'')).filter(x=>isbnRE.test(x)):[]
    const isbn=type==='isbn'?value:isbns[0]
    const identifiers=[key,...isbns.filter(x=>x!==isbn),...(preprint?['arXiv:'+arxivId]:[]),...(pmid?['PMID:'+pmid]:[]),...(type==='pmcid'?['PMC'+value]:[])]
    const authors=rows(r.authorships).map(a=>plain(row(a.author).display_name||a.raw_author_name)).filter(Boolean)
    const host=plain(journal.host_organization_name)
    const publisher=i.publisher && norm(host).includes(norm(i.publisher)) ? host : plain(journal.display_name)||host||undefined
    items.push({id:doi?'doi:'+doi:'oa:'+key,title,authors:authors.slice(0,60),kind:books?'nonfiction':'paper',source:arxiv?AR:OA,isbn,
      year:digitYear(r.publication_year),publisher:arxiv?AR:publisher,
      subjects:strings([topic.display_name,row(topic.subfield).display_name,row(topic.field).display_name]),
      language:language(r.language),doi,identifiers:identifiers.slice(0,40),url,pdf,open:preprint || !!pdf || row(r.open_access).is_oa===true})
  }
  const total=Number(row(data.meta).count)
  return {items,total,more:page.more,nextCursor:page.nextCursor}
}

async function crossref(i:Query):Promise<Page> {
  const size=12
  const filters=['type:journal-article','type:proceedings-article']
  if(i.yearFrom) filters.push('from-pub-date:'+i.yearFrom)
  if(i.yearTo) filters.push('until-pub-date:'+i.yearTo)
  if(i.key.type==='doi') filters.push('doi:'+i.key.value)
  const params:Record<string,string>={filter:filters.join(','),rows:String(size),offset:String(size*(i.page-1))}
  if(i.key.type==='text' && (i.q || i.subject)) params['query.title']=[i.q,i.subject].filter(Boolean).join(' ')
  if(i.author) params['query.author']=i.author
  if(i.publisher) params['query.container-title']=i.publisher
  if(!i.language) params.select='DOI,title,published,author,container-title,subject,publisher,type,ISSN'
  if(i.sort==='newest' || i.sort==='oldest') {
    params.sort='published'
    params.order=i.sort==='newest'?'desc':'asc'
  }
  const data=row((await request('https://api.crossref.org/works',params,i)).message)
  const items:Work[]=[]
  for(const r of rows(data.items)){
    const title=plain(list(r.title)[0],1000)
    const doi=doiOf(r.DOI)
    if(!title || !doi || (r.type!=='journal-article' && r.type!=='proceedings-article')) continue
    const authors=rows(r.author).map(a=>strings([a.given,a.family]).join(' ') || plain(a.name)).filter(Boolean)
    const journal=strings(r['container-title'])[0]
    const publisher=plain(r.publisher)
    const year=digitYear(list(list(row(r.published)['date-parts'])[0])[0])
    items.push({id:'doi:'+doi,doi,title,authors:authors.slice(0,60),kind:'paper',source:CR,year,
      url:'https://doi.org/'+doi,open:false,publisher:i.publisher && norm(publisher).includes(norm(i.publisher)) ? publisher : journal||publisher||undefined,
      subjects:strings(r.subject).slice(0,80),language:language(r.language),identifiers:strings(r.ISSN).slice(0,5).map(x=>'ISSN:'+x)})
  }
  return {items,total:Number(data['total-results']),more:Number(data['total-results'])>size*i.page}
}

// Share identical in-flight requests and keep a small, short-lived memory cache.
// No queries or results are written to disk, and failures are never cached.
const cache=new Map<string,{expires:number; pending:Promise<Page>}>()
let lastLibrary = 0
function cached(source:string,i:Query,get:(q:Query)=>Promise<Page>):Promise<Page> {
  const id=source+JSON.stringify(i)
  const hit=cache.get(id)
  if(hit && hit.expires>Date.now()) return hit.pending
  if(cache.size>=96) cache.delete(cache.keys().next().value!)
  const pending=(async()=>{
    if(source===OL){
      const now=Date.now()
      const wait=Math.max(0,lastLibrary+1010-now)
      if(wait>1800) throw new Error('429')
      lastLibrary=now+wait
      if(wait) await new Promise(resolve=>setTimeout(resolve,wait))
    }
    return get(i)
  })().catch(err=>{cache.delete(id);throw err})
  cache.set(id,{expires:Date.now()+1000*(i.suggest?30:300),pending})
  return pending
}

// The first pages use the same provider queries and offsets as live browsing.
// Only public metadata is stored. No member queries enter the packaged index.
export const browseProviders:Record<string,(i:Query)=>Promise<Page>> = {
  [DOAB]:indexedDoab, [BOOKS]:i=>openAlex(i,true), [OTL]:indexedOtl, [STAX]:openStax,
  [OA]:openAlex, [PMC]:pmc, [AR]:arxivWorks
}
function unfiltered(i:Query) {
  return !i.q && !i.suggest && !i.author && !i.subject && !i.publisher && !i.language &&
    !i.yearFrom && !i.yearTo && !i.open && !i.pdf
}

function sources(i:Query) {
  const jobs: Array<[string,(input:Query)=>Promise<Page>]> = []
  const add=(name:string,f=browseProviders[name])=>{
    if(!i.source || i.source===(name===BOOKS?OA:name)) jobs.push([name,f])
  }
  const type=i.key.type, broad=!!i.source || !i.suggest
  if(i.kind!=='paper'){
    if(i.kind!=='textbook' && type==='doab') add(DOAB)
    if(i.kind!=='textbook' && ['text','isbn','doi','openalex'].includes(type)){
      if(broad || i.kind==='nonfiction') add(DOAB)
      if(broad) add(BOOKS)
    }
    if(i.kind!=='nonfiction' && ['text','isbn','otl'].includes(type)){
      if(type!=='otl') add(STAX)
      if(broad || i.kind==='textbook' || type==='isbn' || type==='otl') add(OTL)
    }
    if((!unfiltered(i) || i.source===OL) && !i.pdf && ['text','isbn','olid','oclc','lccn'].includes(type)) add(OL,openLibrary)
  }
  if(i.kind!=='textbook' && i.kind!=='nonfiction' && ['text','doi','openalex','arxiv','pmid','pmcid'].includes(type)){
    if(type!=='arxiv' || i.source===OA) add(OA)
    if(type==='arxiv' || i.source===AR || (type==='text' && unfiltered(i))) add(AR)
    if(broad && ['text','doi','pmid','pmcid'].includes(type)) add(PMC)
    if(i.source===CR && !i.open && !i.pdf && ['text','doi'].includes(type)) add(CR,crossref)
  }
  return jobs
}

function rank(items:Work[],i:Query) {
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
  const works=items.filter(w=>{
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

export async function search(input:SearchInput):Promise<Results>{
  const q=input.q.trim()
  const i:Query={...input,q,page:input.suggest?1:input.page||1,key:lookup(q,!!input.suggest)}
  const local=(!q || i.source===OTL || i.source===STAX?[]:picks).filter(w=>matches(w,i) && localMatch(w,i))
  if(i.suggest && q.length<3){
    const shortlist=[...local,...Object.values(opening).flatMap(pages=>pages.flatMap(page=>page.items))
      .filter(w=>matches(w,i) && localMatch(w,i))]
    return {items:q.length>=2?rank(shortlist,i).slice(0,7):[],warnings:[],more:false}
  }
  const browse=unfiltered(i)
  const jobs=sources(i)
  const results=await Promise.allSettled(jobs.map(([name,get])=>{
    const snapshot=browse && !i.source && !alexKey() && (!i.sort || i.sort==='relevance') &&
      ![DOAB,OTL,STAX].includes(name) && opening[name]?.[i.page-1]
    return snapshot || cached(name,i,get)
  }))
  const alex=results[jobs.findIndex(([name])=>name===OA)]
  if(alex && !browse && !i.source && !i.open && !i.pdf && ['text','doi'].includes(i.key.type) &&
     (alex.status==='rejected' || (!i.suggest && !alex.value.items.length && !alex.value.more && i.page===1))) {
    jobs.push([CR,crossref])
    results.push(...await Promise.allSettled([cached(CR,i,crossref)]))
  }
  const warnings:string[]=[]
  const groups:Work[][]=[]
  let more=false
  let sourceTotal:number|undefined
  const next:NonNullable<Results['next']>={}
  results.forEach((result,n)=>{
    const name=jobs[n][0]
    if(result.status==='rejected'){
      const reason=result.reason?.message==='429'?' reached its request limit.':' is currently unavailable.'
      const backup=(opening[name]||[]).flatMap(p=>p.items).filter(w=>matches(w,i) && localMatch(w,i))
      const offset=(i.page-1)*16
      if(i.source || !browse) {
        groups.push(rank(backup,i).slice(offset,offset+16))
        more ||= backup.length > offset+16
      }
      warnings.push(name+reason+((i.source || !browse) && backup.length>offset?' Showing saved matches.':''))
    } else {
      const feed=name===AR?'arxiv':name===BOOKS?'books':name===OA?'papers':undefined
      if(feed && result.value.nextCursor) next[feed]=result.value.nextCursor
      if(feed && !result.value.more && (result.value.total??0)>10000 && !i.suggest)
        warnings.push(name+' reached its paging limit. Narrow the search by subject or publication year to keep browsing.')
      if(result.value.warning) warnings.push(result.value.warning)
      if(i.source && jobs.length===1 && !result.value.warning && Number.isSafeInteger(result.value.total)) sourceTotal=result.value.total
      more ||= result.value.more
      groups.push(result.value.items.filter(w=>matches(w,i) && (browse || i.page===1 || !local.some(x=>x.id===w.id))))
    }
  })
  // Mix providers, then deduplicate equivalent identifiers on this page.
  const items=i.page===1 && !browse ? [...local] : []
  for(let n=0;groups.some(group=>n<group.length);n++)
    for(const group of groups) if(group[n]) items.push(group[n])
  if(!items.length && i.page===1 && warnings.length) items.push(...local)
  const earlier=new Set<string>()
  if(browse && !i.source && i.page>1 && (!i.sort || i.sort==='relevance')){
    for(const [name] of jobs) if(![DOAB,OTL,STAX].includes(name)){
      for(const p of opening[name]?.slice(0,i.page-1)||[]) for(const w of p.items) earlier.add(w.id)
    }
  }
  const ranked=i.source && [DOAB,OTL,STAX].includes(i.source) && !local.length?items:
    rank(items.filter(w=>!earlier.has(w.id)),i)
  return {items:i.suggest?ranked.slice(0,7):ranked,more:!i.suggest && more,warnings,sourceTotal,next}
}

export type {Query, Page}
export {plain, rows, row, strings, httpsUrl, norm, digitYear, language, doiOf, request, localMatch, matches, rank}
