import type { Work } from '../src/types.js'
import {
  type Query, type Page, request, rows, row, strings, plain, digitYear, language,
  httpsUrl, norm, doiOf, matches, localMatch, rank,
} from './catalog.js'
import { doabSelection } from './doab-selection.js'
import { directoryAccess, directoryUrl, locationHandle } from '../src/doab-access.js'
import { chapterOnly } from './doab-chapters.js'
import { findIsbn, isbnRE, normalizeIsbn } from '../src/isbn.js'

// OpenAlex indexes DOAB as a repository. A publisher's primary location alone
// doesn't establish DOAB membership. Check the repository on each result too.
const repository = 'S4306400539'
const source = 'Directory of Open Access Books'
const pageSize = (i: Query) => i.source && !i.suggest ? 20 : 8
const empty = {items:[],more:false}
const savedBooks = doabSelection.map(work=>directoryAccess(work))
const savedNumbers = new Set(savedBooks.flatMap(work=>work.identifiers?.filter(id=>/^W\d+$/.test(id)) ?? []))

function asBook(r: Record<string,unknown>, i: Query): Work | undefined {
  const key = plain(r.id).match(/^https:\/\/openalex\.org\/(W\d+)$/)?.[1]
  const title = plain(r.title,1000)
  const locations = rows(r.locations).filter(l=>row(l.source).id==='https://openalex.org/'+repository)
  if(!key || !title || !locations.length || r.type!=='book') return
  if(i.key.type==='openalex' && !(i.suggest ? key.startsWith(i.key.value) : key===i.key.value)) return
  const best = row(r.best_oa_location)
  const bestHandle = locationHandle(best)
  const handle = locations.map(locationHandle).find(Boolean) ?? bestHandle
  const doi = doiOf(r.doi)
  if(i.key.type==='doi' && !(i.suggest ? doi?.startsWith(i.key.value) : doi===i.key.value)) return
  // Older DOAB entries have legacy numeric IDs that are not modern handles.
  const url = handle ? directoryUrl(handle) :
    doi ? 'https://doi.org/'+doi : 'https://openalex.org/'+key
  const pdf = bestHandle && chapterOnly.has(bestHandle) ? undefined : httpsUrl(best.pdf_url)
  const raw = row(r.ids).isbn
  const isbns = strings(Array.isArray(raw)?raw:[raw]).map(normalizeIsbn).filter(s=>isbnRE.test(s))
  const isbn = i.key.type==='isbn' ? findIsbn(isbns,i.key.value) : isbns[0]
  if(i.key.type==='isbn' && !isbn) return
  const topic = row(r.primary_topic)
  const authors = rows(r.authorships).map(a=>plain(row(a.author).display_name || a.raw_author_name)).filter(Boolean)
  const publisher = plain(row(row(r.primary_location).source).host_organization_name)
  return directoryAccess({
    id:doi ? 'doi:'+doi : 'oa:'+key, title, kind:'nonfiction', source,
    url, pdf, open:true, year:digitYear(r.publication_year), language:language(r.language),
    authors:authors.slice(0,60), publisher:publisher || undefined,
    subjects:strings([topic.display_name,row(topic.subfield).display_name,row(topic.field).display_name]),
    isbn, doi, identifiers:[key,...(handle?['DOAB:'+handle]:[]),...isbns.filter(x=>x!==isbn)].slice(0,40),
  },handle)
}

function selection(i: Query): Page {
  const books = rank(savedBooks.filter(w=>matches(w,i) && localMatch(w,i)),i)
  const size = pageSize(i)
  const start = (i.page-1)*size
  return {items:books.slice(start,start+size),more:books.length>start+size,total:books.length}
}

export async function doab(i: Query): Promise<Page> {
  const {type,value} = i.key
  const filters = ['locations.source.id:'+repository,'type:book']
  if(type==='doab')return selection(i)
  if(type==='isbn') {
    // The remote ISBN field only accepts complete identifiers.
    if(!isbnRE.test(value)) return selection(i)
    filters.push('isbn:'+value)
  } else if(type==='openalex') {
    // Resolve saved numbers locally, including when an access filter rules
    // out a known chapter. The remote filter only takes complete numbers.
    if(!i.suggest && savedNumbers.has(value))return selection(i)
    if(i.suggest){
      const local=selection(i)
      if(local.items.length)return local
    }
    filters.push('openalex:'+value)
  } else if(type==='doi') filters.push((i.suggest?'doi_starts_with:':'doi:')+value)
  else if(type==='text') {
    const text = norm(i.q)
    if(i.q && !text) return empty
    if(text) filters.push(i.suggest && text.split(' ').at(-1)!.length>=3
      ? 'title.search.exact:'+text+'*' : 'title.search:'+text)
  } else return empty
  if(i.subject && norm(i.subject)) filters.push('title_and_abstract.search:'+norm(i.subject))
  if(i.author && norm(i.author)) filters.push('raw_author_name.search:'+norm(i.author))
  if(i.language && /^[a-z]{2}$/.test(i.language)) filters.push('language:'+i.language)
  if(i.yearFrom || i.yearTo) filters.push('publication_year:'+(i.yearFrom||'')+'-'+(i.yearTo||''))
  if(i.pdf) filters.push('has_pdf_url:true')
  const size = pageSize(i)
  const params: Record<string,string> = {
    corpus:'all',filter:filters.join(','),page:String(i.page),per_page:String(size),
    select:'id,type,title,ids,doi,publication_year,language,authorships,primary_location,best_oa_location,primary_topic,locations',
  }
  if(i.sort==='title') params.sort='display_name:asc,openalex:asc'
  if(i.sort==='newest' || i.sort==='oldest') params.sort='publication_year:'+(i.sort==='newest'?'desc':'asc')+',openalex:asc'
  try {
    if(i.publisher && type==='text') {
      const publishers = await request('https://api.openalex.org/autocomplete/publishers',{q:i.publisher},i)
      const ids = rows(publishers.results).map(p=>plain(p.id).split('/').pop()).filter(id=>id && /^P\d+$/.test(id))
      if(ids.length) params.filter += ',primary_location.source.host_organization_lineage:'+ids.join('|')
    }
    let data = await request('https://api.openalex.org/works',params,i)
    if(i.source && !i.suggest && !i.author && type==='text' && i.q && row(data.meta).count===0) {
      params.filter = params.filter.replace(',title.search:',',raw_author_name.search:')
      data = await request('https://api.openalex.org/works',params,i)
    }
    const count = row(data.meta).count
    if(typeof count!=='number' || !Array.isArray(data.results)) throw new Error('Missing DOAB results')
    const items = rows(data.results).map(r=>asBook(r,i)).filter((w): w is Work=>!!w && matches(w,i))
    if(type==='openalex' && !i.suggest){
      const exact=items.slice(0,1)
      return {items:exact,more:false,total:exact.length}
    }
    if(i.page===1 && data.results.length===count)return {items,more:false,total:items.length}
    return {items,more:!i.suggest && i.page*size<Math.min(10000,count),total:count}
  } catch {
    return {...selection(i),warning:'Live DOAB results are unavailable. Searching a saved selection of '+doabSelection.length+' books.'}
  }
}
