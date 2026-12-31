import type { Work } from './types.js'
import {findIsbn,normalizeIsbn} from './isbn.js'
import {directoryAccess, locationHandle} from './doab-access.js'
import {row,rows,plain,strings,norm,words,digitYear,language,httpsUrl,doiOf,isbnRE,arxivRE,arxivPrefix,empty,matches,fieldMatch,
  type Row, type Query, type Page} from './query.js'

const OA='OpenAlex', AR='arXiv'
type Transport = (base:string, params:Record<string,string>, i:Query)=>Promise<Row>

// OpenAlex searches abstracts and raw contributor names. The small response
// only includes a primary topic and a limited number of canonical names.
// Re-applying those filters locally would discard valid provider hits.
export function matchesLive(work:Work,i:Query) {
  return matches(work,{...i,subject:undefined,author:undefined})
}

function publisherMatch(name:string,term?:string) {
  return !!term && fieldMatch(norm(name),norm(term).split(' '))
}

// Keep the name that satisfied the filter. Never join terms across a
// journal and its host, or substitute the search text for a returned name.
function publisherFor(source:Row,term?:string,arxiv=false) {
  const venue=plain(source.display_name),host=plain(source.host_organization_name)
  if(arxiv) return [venue,host].find(name=>publisherMatch(name,term)) || AR
  return publisherMatch(host,term) ? host : venue || host || undefined
}

function biomedicalIds(ids:Row) {
  const pmid=plain(ids.pmid).match(/(?:^|\/)(\d+)\/?$/)?.[1]
  // Both /articles/PMC123 and /pmc/articles/123 occur in source metadata.
  const pmcid=plain(ids.pmcid).match(/(?:^|\/)(?:PMC)?(\d+)\/?$/i)?.[1]
  return {pmid,pmcid,identifiers:[...(pmid?['PMID:'+pmid]:[]),...(pmcid?['PMC'+pmcid]:[])]}
}

// Browser requests use public metadata. Only the server transport can supply a key.
export function openAlexClient(request:Transport, useCursor:boolean) {
  async function alexPage(params:Record<string,string>,i:Query,feed:'books'|'papers'|'arxiv') {
    const size=Number(params.per_page), current=i.cursors?.[feed]
    const cursor=!i.suggest && useCursor && (i.page===1 || !!current)
    if(!cursor && i.page*size>10000) return {data:{meta:{count:0},results:[]} as Row,more:false}
    const paging:Record<string,string>=cursor?{cursor:current||'*'}:{page:String(i.page)}
    const data=await request('https://api.openalex.org/works',{...params,...paging},i)
    if(!Array.isArray(data.results) || !Number.isSafeInteger(row(data.meta).count)) throw new Error('Invalid OpenAlex response')
    const meta=row(data.meta),nextCursor=cursor?plain(meta.next_cursor,2048)||undefined:undefined
    const more=!i.suggest && Number(meta.count)>size*i.page && (cursor?!!nextCursor:(i.page+1)*size<=10000)
    return {data,more,nextCursor}
  }

  async function openAlex(i:Query,books=false):Promise<Page> {
    const {type,value}=i.key
    if((type==='text' && i.q && !words(i.q)) || (i.language && !/^[a-z]{2}$/.test(i.language))) return empty
    const arxiv=i.source===AR || (type==='arxiv' && !i.source)
    const filter=[books?'type:book':'type:article|review|conference-paper|preprint']
    if(type==='isbn') {
      if(!isbnRE.test(value)) return empty
      filter.push('isbn:'+value)
    }
    if(type==='doi') filter.push((i.suggest?'doi_starts_with:':'doi:')+value)
    if(type==='arxiv') filter.push(i.suggest && arxivPrefix(value)?'doi_starts_with:10.48550/arxiv.'+value:'arxiv:'+value)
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
      const journalIds=rows(journals.results).filter(x=>publisherMatch(plain(x.display_name),i.publisher))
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
      const key=plain(r.id).match(/^https:\/\/openalex\.org\/(W\d+)$/)?.[1]
      const title=plain(r.title||r.display_name,1000) || (books && key ? 'Untitled record · '+key : '')
      if(!key || !title) continue
      if(type==='openalex' && !value.split('|').includes(key)) continue
      const ids=row(r.ids)
      const doi=doiOf(r.doi||ids.doi||r.external_id)
      if(type==='doi' && !(i.suggest ? doi?.startsWith(value) : doi===value)) continue
      const arxivId=accession(ids.arxiv) || accession(doi) || ''
      if(type==='arxiv' && !(i.suggest ? arxivId.toLowerCase().startsWith(value.toLowerCase()) : arxivId.toLowerCase()===value.toLowerCase())) continue
      const preprint=arxivRE.test(arxivId)
      if(arxiv && !preprint) continue
      // A phrase such as “a novel method” cannot determine a book’s genre.
      if(books && r.type!=='book') continue
      const oa=row(r.best_oa_location)
      const journal=row(row(r.primary_location).source)
      const preferRepository=preprint && (type==='arxiv' || doi?.startsWith('10.48550/arxiv.'))
      const repositoryPdf=preprint?'https://arxiv.org/pdf/'+arxivId:undefined
      const pdf=preferRepository?repositoryPdf:httpsUrl(oa.pdf_url)||repositoryPdf
      const url=preferRepository?'https://arxiv.org/abs/'+arxivId:httpsUrl(oa.landing_page_url) || httpsUrl(row(r.open_access).oa_url) || (doi?'https://doi.org/'+doi:'https://openalex.org/'+key)
      const topic=row(r.primary_topic)
      const med=biomedicalIds(ids)
      if((type==='pmid' && med.pmid!==value) || (type==='pmcid' && med.pmcid!==value)) continue
      const isbns=books?strings(Array.isArray(ids.isbn)?ids.isbn:[ids.isbn]).map(normalizeIsbn).filter(x=>isbnRE.test(x)):[]
      // OpenAlex accepts either form and can return only the other one.
      const isbn=type==='isbn'?findIsbn(isbns,value):isbns[0]
      if(type==='isbn' && !isbn) continue
      const identifiers=[key,...isbns.filter(x=>x!==isbn),...(preprint?['arXiv:'+arxivId]:[]),...med.identifiers]
      const authors=rows(r.authorships).map(a=>plain(row(a.author).display_name||a.raw_author_name)).filter(Boolean)
      const publisher=publisherFor(journal,i.publisher,arxiv)
      const work:Work={id:doi && !(books && i.source===OA && i.kind==='nonfiction')?'doi:'+doi:'oa:'+key,title,authors:authors.slice(0,60),kind:books?'nonfiction':'paper',source:arxiv?AR:OA,isbn,
        year:digitYear(r.publication_year),publisher,
        subjects:strings([topic.display_name,row(topic.subfield).display_name,row(topic.field).display_name]),
        language:language(r.language),doi,identifiers:identifiers.slice(0,40),url,pdf,open:preprint || !!pdf || row(r.open_access).is_oa===true}
      items.push(books ? directoryAccess(work,locationHandle(oa)) : work)
    }
    const total=Number(row(data.meta).count)
    return {items,total,more:page.more,nextCursor:page.nextCursor}
  }

  const repository = 'S4306400194'


  // New-style and pre-April 2007 accessions. A versioned reference opens the
  // current copy of the same work. Never use a provider URL as a link directly.
  function accession(raw:unknown): string | undefined {
    if (typeof raw !== 'string') return
    const id = raw.trim().replace(/^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\//i,'')
      .replace(/^(?:pmh:oai:arxiv\.org:|arxiv:|10\.48550\/arxiv\.)/i,'')
      .split(/[?#]/)[0].replace(/\.pdf$/i,'').replace(/v\d+$/i,'')
    if (arxivRE.test(id) && !arxivPrefix(id) && !/v\d+$/i.test(id)) return id
  }

  async function arxiv(i: Query): Promise<Page> {
    // OpenAlex merges a preprint and its later journal article. The latter's
    // DOI and work type often replace the preprint's. Match repository copies.
    const {type,value} = i.key
    const filters = ['locations.source.id:'+repository]
    const prefix = type==='arxiv' && i.suggest && arxivPrefix(value)
    const exact = !prefix && (type==='arxiv' || type==='doi' && /^10\.48550\/arxiv\./i.test(value)) ? accession(value) : undefined
    if (exact) filters.push('arxiv:'+exact)
    else if(prefix) filters.push('doi_starts_with:10.48550/arxiv.'+value)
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
      const id = candidates.map(accession).find(s=>s && (!exact || s.toLowerCase()===exact.toLowerCase()) &&
        (!prefix || s.toLowerCase().startsWith(value.toLowerCase())))
      if (!id) continue
      const venue = row(row(record.primary_location).source)
      const publisher = publisherFor(venue,i.publisher,true)
      const topic = row(record.primary_topic)
      const med=biomedicalIds(ids)
      if((type==='pmid' && med.pmid!==value) || (type==='pmcid' && med.pmcid!==value) || (type==='openalex' && key!==value)) continue
      if(type==='doi' && !exact && !(i.suggest ? doi?.startsWith(value) : doi===value)) continue
      const identifiers = [key,'arXiv:'+id,...med.identifiers]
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
  return {openAlex,arxiv}
}
