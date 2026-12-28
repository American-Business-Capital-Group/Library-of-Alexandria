import type { Work } from '../src/types.js'
import {
  alexPage, digitYear, doiOf, language, norm, plain, row, rows, strings,
  type Page, type Query,
} from './catalog.js'

const repository = 'S4306400194'
const empty: Page = { items:[], more:false, total:0 }

// New-style and pre-April 2007 accessions. A versioned reference opens the
// current copy of the same work. Never use a provider URL as a link directly.
function accession(raw:unknown): string | undefined {
  if (typeof raw !== 'string') return
  const id = raw.trim().replace(/^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\//i,'')
    .replace(/^(?:pmh:oai:arxiv\.org:|arxiv:|10\.48550\/arxiv\.)/i,'')
    .split(/[?#]/)[0].replace(/\.pdf$/i,'').replace(/v\d+$/i,'')
  if (/^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})$/i.test(id)) return id
}

export async function arxiv(i: Query): Promise<Page> {
  // OpenAlex merges a preprint and its later journal article. The latter's
  // DOI and work type often replace the preprint's. Match repository copies.
  const {type,value} = i.key
  const filters = ['locations.source.id:'+repository]
  const exact = type==='arxiv' || type==='doi' && /^10\.48550\/arxiv\./i.test(value) ? accession(value) : undefined
  if (exact) filters.push('arxiv:'+exact)
  else if (type==='doi' && !/[,|]/.test(value)) filters.push((i.suggest?'doi_starts_with:':'doi:')+value)
  else if (type==='openalex' && /^W\d+$/.test(value)) filters.push('openalex:'+value)
  else if (type==='pmid' && /^\d+$/.test(value)) filters.push('pmid:'+value)
  else if (type==='pmcid' && /^\d+$/.test(value)) filters.push('pmcid:PMC'+value)
  else if (type==='text') {
    if (i.q && !norm(i.q)) return empty
    if (i.q) filters.push('title.search:'+norm(i.q))
  } else return empty
  if (i.author) filters.push('raw_author_name.search:'+norm(i.author))
  if (i.subject) filters.push('title_and_abstract.search:'+norm(i.subject))
  if (i.language && /^[a-z]{2}$/.test(i.language)) filters.push('language:'+i.language)
  if (i.yearFrom || i.yearTo) filters.push('publication_year:'+(i.yearFrom||'')+'-'+(i.yearTo||''))

  const params: Record<string,string> = {
    corpus:'all', filter:filters.join(','), per_page:i.suggest?'7':'16',
    select:'id,title,publication_year,authorships,doi,ids,locations,primary_topic,language,primary_location',
  }
  if (i.sort==='newest' || i.sort==='oldest') params.sort='publication_year:'+(i.sort==='newest'?'desc':'asc')
  let page = await alexPage(params,i,'arxiv')
  if (type==='text' && !i.suggest && !i.author && /^[\p{L}' .-]{3,70}$/u.test(i.q) && row(page.data.meta).count===0) {
    params.filter = filters.map(f=>f.replace(/^title\.search:/,'raw_author_name.search:')).join(',')
    page = await alexPage(params,i,'arxiv')
  }
  const items: Work[] = []
  for (const record of rows(page.data.results)) {
    const key = plain(record.id).match(/^https:\/\/openalex\.org\/(W\d+)$/)?.[1]
    const title = plain(record.title,1000)
    if (!key || !title) continue
    const ids = row(record.ids)
    const doi = doiOf(record.doi || ids.doi)
    // Some older records have only a repository URL with a context query.
    const copies = rows(record.locations).filter(loc=>row(loc.source).id==='https://openalex.org/'+repository)
    const candidates = [ids.arxiv,...copies.flatMap(loc=>[loc.id,loc.landing_page_url,loc.pdf_url]),doi]
    const id = candidates.map(accession).find(s=>s && (!exact || s.toLowerCase()===exact.toLowerCase()))
    if (!id) continue
    const venue = row(row(record.primary_location).source)
    const publisher = i.publisher && strings([venue.display_name,venue.host_organization_name])
      .find(name=>norm(name).includes(norm(i.publisher!))) || 'arXiv'
    const topic = row(record.primary_topic)
    const pmid = plain(ids.pmid).match(/(?:^|\/)(\d+)\/?$/)?.[1]
    const identifiers = [key,'arXiv:'+id,...(pmid?['PMID:'+pmid]:[])]
    const authors = rows(record.authorships).map(a=>plain(row(a.author).display_name || a.raw_author_name)).filter(Boolean)
    items.push({
      id:doi?'doi:'+doi:'oa:'+key, kind:'paper', source:'arXiv', title, authors:authors.slice(0,60),
      year:digitYear(record.publication_year), language:language(record.language), publisher, doi, identifiers,
      subjects:strings([topic.display_name,row(topic.subfield).display_name,row(topic.field).display_name]),
      url:'https://arxiv.org/abs/'+id, pdf:'https://arxiv.org/pdf/'+id, open:true,
    })
  }
  return {items,total:Number(row(page.data.meta).count),more:!i.suggest && page.more,
    nextCursor:i.suggest?undefined:page.nextCursor}
}
