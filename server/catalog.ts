import type { SearchInput, Work, Results } from '../src/types.js'

import {openStax} from './openstax.js'
import {pmc} from './pmc.js'
import {bookIndex} from './book-index.js'
import {indexedDoab} from './doab-index.js'
import {indexedOtl} from './otl-index.js'
import type {PdfIndex} from './editions.js'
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
import {row,list,rows,plain,strings,norm,words,digitYear,languages,language,httpsUrl,lookup,matches,localMatch,doiOf,rank,isbnRE,arxivRE,empty, type Query, type Page, type Row} from '../src/query.js'
import {matchesLive,openAlexClient} from '../src/openalex.js'
import {findIsbn,isbnTerms,normalizeIsbn} from '../src/isbn.js'
import {arxivPrefix,oclcNumber,titleIndex} from '../src/query.js'
import {textbookQuery,unknownTextbook} from '../src/textbook-links.js'
import {mergePaper} from '../src/paper.js'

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

// A provider outage can leave just the OpenAlex page of a paper whose
// repository link sits on a different saved page. Index the shipped rows
// once. Only mixed searches use this, and only on the static rows themselves.
const snapshotPapers=new Map<string,Work>()
for(const work of [...picks,...Object.values(opening).flatMap(pages=>pages.flatMap(page=>page.items))]){
  if(work.kind==='paper')snapshotPapers.set(work.id,mergePaper(work,snapshotPapers.get(work.id)))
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
  if(type==='isbn') {
    const parts=isbnTerms(value,i.suggest).map((code,n)=>'isbn:'+code+(i.suggest && n===0?'*':''))
    if(!parts.length)return empty
    clauses.push(parts.length===1?parts[0]:'('+parts.join(' OR ')+')')
  }
  else if(type==='olid'){
    if(value.endsWith('W'))clauses.push('key:/works/'+value)
    else if(value.endsWith('M'))clauses.push('edition_key:'+value)
    else if(i.suggest)clauses.push('(key:/works/'+value+'* OR edition_key:'+value+'*)')
    else return empty
  }
  else if(type==='lccn' || type==='oclc') clauses.push(type+':'+value+(i.suggest?'*':''))
  else if(type==='text' && words(i.q)) clauses.push(i.suggest ? 'title:('+words(i.q)+'*)' : '('+words(i.q)+')')
  if(i.kind==='textbook') clauses.push('subject:textbooks')
  if(i.author) clauses.push('author:('+words(i.author)+')')
  if(i.publisher) clauses.push('publisher:('+words(i.publisher)+')')
  if(i.subject) clauses.push('subject:('+words(i.subject)+')')
  if(!clauses.length) clauses.push('subject:nonfiction')
  if(i.language && Object.hasOwn(languages,i.language)) clauses.push('language:'+languages[i.language])
  if(i.open) clauses.push('ebook_access:public')
  if(i.yearFrom || i.yearTo) clauses.push('first_publish_year:['+(i.yearFrom||'*')+' TO '+(i.yearTo||'*')+']')
  if(type==='text') clauses.push('-subject:fiction')
  const size=i.suggest?10:20
  const params:Record<string,string> = {
    q:clauses.join(' AND '),fields:'key,title,author_name,subject,first_publish_year,publisher,language,isbn,ebook_access,cover_i,oclc,lccn'+
      (type==='olid' && !value.endsWith('W')?',edition_key':''),
    page:String(i.page),limit:String(size),lang:i.language||'en'
  }
  if(i.sort==='newest' || i.sort==='oldest') params.sort=i.sort==='newest'?'new':'old'
  const data=await request('https://openlibrary.org/search.json',params,i)
  const items:Work[]=[]
  for(const r of rows(data.docs)) {
    const key = plain(r.key).match(/^\/works\/(OL\d+W)$/)?.[1]
    const title = plain(r.title,1000)
    if(!key || !title) continue
    // The search API returns works even when filtered by an edition. Only
    // link an edition if the work actually lists it, keeping its stable shelf ID.
    let edition:string|undefined
    if(type==='olid' && key!==value && !(i.suggest && key.startsWith(value))){
      edition=strings(r.edition_key).find(code=>/^OL\d+M$/.test(code) &&
        (i.suggest?code.startsWith(value):code===value))
      if(!edition)continue
    }
    const tags=strings(r.subject)
    if(tags.some(s=>imaginative.test(s.replace(/non[- ]fiction/ig,''))) || /:\s*a novel\b/i.test(title)) continue
    const textbook = tags.some(s=>educational.test(s))
    if(!textbook && !tags.some(s=>factual.test(s))) continue
    const isbns=strings(r.isbn).map(normalizeIsbn).filter(s=>isbnRE.test(s))
    const isbn=type==='isbn'?findIsbn(isbns,value,i.suggest):isbns.find(x=>x.startsWith('978')) || isbns[0]
    if(type==='isbn' && !isbn) continue
    const publishers=strings(r.publisher)
    const langs=strings(r.language).map(language).filter(Boolean)
    const numbers=list(r.oclc).map(x=>typeof x==='string' || Number.isSafeInteger(x) ? String(x).trim() : '')
      .map(x=>oclcNumber(/^\d+$/.test(x)?'OCLC:'+x:x)).filter((x):x is string=>!!x)
    const controls=(name:string,codes:string[])=>{
      const unique=[...new Set(codes)]
      if(type!==name)return unique.slice(0,2)
      const id=unique.find(n=>n===value) || (i.suggest && unique.find(n=>/^\d+$/.test(n) && n.startsWith(value)))
      return id?[id,...unique.filter(n=>n!==id)].slice(0,2):[]
    }
    const oclcs=controls('oclc',numbers)
    const lccns=controls('lccn',strings(r.lccn))
    if((type==='oclc' && !oclcs.length) || (type==='lccn' && !lccns.length))continue
    const identifiers=[key,...(edition?[edition]:[]),...oclcs.map(x=>'OCLC:'+x),...lccns.map(x=>'LCCN:'+x),...isbns.filter(x=>x!==isbn)]
    items.push({id:'ol:'+key,kind:textbook?'textbook':'nonfiction',title,authors:strings(r.author_name).slice(0,60),
      year:digitYear(r.first_publish_year), publisher:publishers.find(s=>i.publisher && norm(s).includes(norm(i.publisher))) || publishers[0],
      source:OL,url:'https://openlibrary.org/'+(edition?'books/'+edition:'works/'+key),open:r.ebook_access==='public',
      description:edition?'Open Library groups publication details across editions. Follow the source link to check edition '+edition+'.':undefined,
      isbn,identifiers:identifiers.slice(0,40),language:langs.includes(i.language||'en')?i.language||'en':langs[0],
      subjects:tags.filter(s=>!s.includes(':') && !s.includes('->')).slice(0,80),
      cover:typeof r.cover_i==='number' && r.cover_i>0?'https://covers.openlibrary.org/b/id/'+r.cover_i+'-M.jpg':undefined})
  }
  return {items,total:Number(data.numFound),more:Number(data.numFound)>i.page*size}
}


function openAlex(i:Query, books=false) {
  return openAlexClient(request,!!alexKey()).openAlex(i,books)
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
type Provider=(i:Query,pdfs?:PdfIndex)=>Promise<Page>
const cache=new Map<string,{expires:number; pending:Promise<Page>; pdfs?:PdfIndex}>()
let lastLibrary = 0
function cached(source:string,i:Query,get:Provider,pdfs?:PdfIndex):Promise<Page> {
  const id=source+JSON.stringify(i)
  const hit=cache.get(id)
  // A change in hosted membership can change page boundaries and totals.
  if(hit && hit.pdfs===pdfs && hit.expires>Date.now()) return hit.pending
  if(cache.size>=96) cache.delete(cache.keys().next().value!)
  const pending=(async()=>{
    if(source===OL){
      const now=Date.now()
      const wait=Math.max(0,lastLibrary+1010-now)
      if(wait>1800) throw new Error('429')
      lastLibrary=now+wait
      if(wait) await new Promise(resolve=>setTimeout(resolve,wait))
    }
    return get(i,pdfs)
  })().catch(err=>{cache.delete(id);throw err})
  cache.set(id,{expires:Date.now()+1000*(i.suggest?30:300),pending,pdfs})
  return pending
}

// The first pages use the same provider queries and offsets as live browsing.
// Only public metadata is stored. No member queries enter the packaged index.
export const browseProviders:Record<string,Provider> = {
  [DOAB]:(i,pdfs)=>indexedDoab(i,false,pdfs), [BOOKS]:i=>openAlex(i,true), [OTL]:(i,pdfs)=>indexedOtl(i,pdfs?.ids), [STAX]:openStax,
  [OA]:i=>openAlex(i), [PMC]:pmc, [AR]:arxivWorks
}
function unfiltered(i:Query) {
  return !i.q && !i.suggest && !i.author && !i.subject && !i.publisher && !i.language &&
    !i.yearFrom && !i.yearTo && !i.open && !i.pdf
}

function sources(i:Query) {
  const jobs: Array<[string,Provider]> = []
  const add=(name:string,f=browseProviders[name])=>{
    if(!i.source || i.source===(name===BOOKS?OA:name)) jobs.push([name,f])
  }
  const type=i.key.type, broad=!!i.source || !i.suggest
  if(i.kind!=='paper'){
    if(i.kind!=='textbook' && (type==='doab'||type==='oclc')) add(DOAB)
    if(i.kind!=='nonfiction' && type==='openstax') add(STAX)
    if(i.kind!=='textbook' && ['text','isbn','doi','openalex'].includes(type)){
      if(broad || i.kind==='nonfiction' || type==='isbn' || type==='doi') add(DOAB)
      // All-tab title suggestions also need the installed directory. Avoid
      // a second remote OpenAlex lookup on installs without this index.
      else if(type==='text') add(DOAB,(query,pdfs)=>indexedDoab(query,true,pdfs))
      if(broad || i.kind==='nonfiction' || type!=='text') add(BOOKS)
    }
    if(i.kind!=='nonfiction' && ['text','isbn','otl'].includes(type)){
      if(type!=='otl') add(STAX)
      add(OTL)
    }
    if((!unfiltered(i) || i.source===OL) && !i.pdf && ['text','isbn','olid','oclc','lccn'].includes(type)) add(OL,openLibrary)
  }
  if(i.kind!=='textbook' && i.kind!=='nonfiction' && ['text','doi','openalex','arxiv','pmid','pmcid'].includes(type)){
    if(type!=='arxiv' || i.source===OA) add(OA)
    if(type==='arxiv' || i.source===AR || (type==='doi' && /^10\.48550\/arxiv\./i.test(i.key.value)) || (type==='text' && unfiltered(i))) add(AR)
    if(broad && ['text','doi','pmid','pmcid'].includes(type)) add(PMC)
    if(i.source===CR && !i.open && !i.pdf && ['text','doi'].includes(type)) add(CR,crossref)
  }
  return jobs
}

export async function search(request:SearchInput, browser=false,pdfs?:PdfIndex):Promise<Results>{
  const input=request.source===titleIndex ? request : textbookQuery(request)
  if(!input)return {items:[],more:false,warnings:[unknownTextbook]}
  const q=input.q.trim()
  const i:Query={...input,q,page:input.suggest?1:input.page||1,key:lookup(q,!!input.suggest)}
  if(i.source!==titleIndex && i.key.type==='olid' && !i.suggest && !/[WM]$/.test(i.key.value)){
    return {items:[],warnings:['Enter an Open Library ID ending in W (work) or M (edition), or choose a suggestion.'],more:false}
  }
  if(i.source!==titleIndex && i.key.type==='arxiv' && !i.suggest && arxivPrefix(i.key.value)){
    return {items:[],warnings:['Enter the full arXiv number or choose a suggestion. Numbers from January 2015 onward have five digits after the period.'],more:false}
  }
  if(i.source!==titleIndex && i.key.type==='isbn' && !i.suggest && !isbnRE.test(i.key.value)){
    return {items:[],warnings:['Enter a complete ISBN-10 or ISBN-13, or choose a suggestion.'],more:false}
  }
  try {
    const index=await bookIndex(i)
    if(index) return index
  } catch {
    if(i.source===titleIndex)return {items:[],warnings:['The installed title index could not be read. Retry this search.'],more:false}
    return {items:[],warnings:['The archived OpenAlex page could not be read. Retry or enter a term to search the live catalog.'],more:false}
  }
  // Preserve provider URLs. Only a verified local edition can satisfy the
  // PDF filter without an external link. Keep every other facet in force.
  const withoutPdf={...i,pdf:false}
  const qualifies=(w:Work)=>matches(w,i.pdf && (w.source===DOAB || w.source===OTL) && pdfs?.ids.has(w.id) ? withoutPdf : i)
  const offline=(work:Work)=>i.source || work.kind!=='paper' ? work : mergePaper(work,snapshotPapers.get(work.id))
  const local=(!q || i.source===OTL || i.source===STAX || i.key.type==='otl'?[]:picks).map(offline).filter(w=>qualifies(w) && localMatch(w,i))
  if(i.suggest && q.length<3 && i.source!==OTL && i.source!==STAX){
    const shortlist=[...local,...Object.values(opening).flatMap(pages=>pages.flatMap(page=>page.items)).map(offline)
      .filter(w=>qualifies(w) && localMatch(w,i))]
    if(q.length===2 && i.key.type==='text' && (!i.source||i.source===DOAB) && (!i.kind||i.kind==='nonfiction')){
      const directory=await cached(DOAB,i,(query,ids)=>indexedDoab(query,true,ids),pdfs).catch(()=>empty)
      shortlist.push(...directory.items.filter(qualifies))
    }
    return {items:q.length>=2?rank(shortlist,i).slice(0,7):[],warnings:[],more:false}
  }
  // Some live endpoints accept only complete identifiers. Retain verified
  // prefix matches from the local metadata while the reader types.
  if(i.suggest && ['openalex','isbn','pmid','pmcid','arxiv'].includes(i.key.type)){
    for(const source of [OA,BOOKS,AR,PMC]){
      for(const page of opening[source]||[]){
        for(const work of page.items.map(offline)){
          if(matches(work,i) && localMatch(work,i))local.push(work)
        }
      }
    }
  }
  const browse=unfiltered(i)
  const jobs=sources(i)
  // Opted-in signed-in browsers can query the public OpenAlex endpoints directly.
  // This avoids sharing one anonymous quota across all visitors. Keep keyed access on the server.
  const direct:NonNullable<Results['direct']>=[]
  const results=await Promise.allSettled(jobs.map(([name,get])=>{
    const snapshot=browse && !i.source && !alexKey() && (!i.sort || i.sort==='relevance') &&
      ![DOAB,OTL,STAX].includes(name) && opening[name]?.[i.page-1]
    if(snapshot) return {...snapshot,items:snapshot.items.map(offline)}
    if(!browser || (name!==OA && name!==BOOKS && name!==AR)) return cached(name,i,get,name===DOAB || name===OTL ? pdfs : undefined)
    const publicFeed=()=>{
      const page=rank((opening[name]||[]).flatMap(p=>p.items).map(offline).filter(w=>matches(w,i) && localMatch(w,i)),i)
      const offset=(i.page-1)*16
      direct.push({feed:name===AR?'arxiv':name===OA?'papers':'books',
        fallback:page.slice(offset,offset+16),hasMore:page.length>offset+16})
      return empty
    }
    if(!alexKey())return publicFeed()
    return cached(name,i,get).catch(error=>{
      // An anonymous page has a 10,000-record window. Never silently reset
      // a deep cursor to page one if the server quota is exhausted.
      if(i.page*(i.source||name===AR?16:8)>10000)throw error
      return publicFeed()
    })
  }))
  const alex=results[jobs.findIndex(([name])=>name===OA)]
  if(alex && !direct.some(d=>d.feed==='papers') && !browse && !i.source && !i.open && !i.pdf && ['text','doi'].includes(i.key.type) &&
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
      const backup=(opening[name]||[]).flatMap(p=>p.items).map(offline).filter(w=>qualifies(w) && localMatch(w,i))
      const offset=(i.page-1)*16
      if(i.source || !browse) {
        groups.push(rank(backup,i).slice(offset,offset+16))
        more ||= backup.length > offset+16
      }
      warnings.push(name+reason+((i.source || !browse) && backup.length>offset?' Showing saved matches.':''))
    } else {
      const feed=name===PMC?'pmc':name===AR?'arxiv':name===BOOKS?'books':name===OA?'papers':undefined
      if(feed && result.value.nextCursor) next[feed]=result.value.nextCursor
      if(feed && feed!=='pmc' && !result.value.more && (result.value.total??0)>10000 && !i.suggest)
        warnings.push(name+' reached its paging limit. Narrow the search by subject or publication year to keep browsing.')
      if(result.value.warning) warnings.push(result.value.warning)
      if(i.source && jobs.length===1 && !result.value.warning && Number.isSafeInteger(result.value.total)) sourceTotal=result.value.total
      more ||= result.value.more
      const match=[OA,BOOKS,AR].includes(name)?matchesLive:qualifies
      groups.push(result.value.items.filter(w=>match(w,i) && (browse || i.page===1 || !local.some(x=>x.id===w.id))))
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
    rank(items.filter(w=>!earlier.has(w.id)),i,i.source===OA && i.kind==='nonfiction' && !local.length)
  return {items:i.suggest?ranked.slice(0,7):ranked,more:!i.suggest && more,warnings,sourceTotal,next,
    ...(direct.length?{direct,omitIds:[...earlier]}:{})}
}

export type {Query, Page}
export {plain, rows, row, strings, httpsUrl, norm, digitYear, language, doiOf, request, localMatch, matches, rank}
