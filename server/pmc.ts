import type { Work } from '../src/types.js'
import type { Query, Page } from './catalog.js'
import { digitYear, doiOf, language, matches, norm, plain, request, row, rows, strings } from './catalog.js'

// Official NCBI E-utilities. Pace search and summary together to stay within
// the anonymous allowance of three starts per second on each server instance.
let nextStart = 0
async function ncbi(method: 'esearch'|'esummary', params: Record<string,string>, i: Query) {
  const now = Date.now()
  const wait = Math.max(0, nextStart-now)
  if (wait > (i.suggest ? 700 : 1800)) throw new Error('429')
  // Allow for a slower initial connection before a second call reuses it.
  nextStart = now + wait + 450
  if (wait) await new Promise(resolve => setTimeout(resolve, wait))
  const data = await request('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'+method+'.fcgi',
    { db:'pmc', retmode:'json', tool:'library_of_alexandria', ...params }, i)
  if (data.error) throw new Error(/rate limit/i.test(plain(data.error)) ? '429' : 'NCBI error')
  return data
}

const codes: Record<string,string> = {
  en:'English', es:'Spanish', fr:'French', de:'German', it:'Italian', pt:'Portuguese',
  nl:'Dutch', pl:'Polish', sv:'Swedish', ru:'Russian', uk:'Ukrainian', tr:'Turkish',
  ar:'Arabic', he:'Hebrew', hi:'Hindi', zh:'Chinese', ja:'Japanese', ko:'Korean',
}
const numeric = /^\d{1,12}$/
const empty: Page = { items:[], more:false }

function options(i: Query) {
  const browse = !i.q && !i.author && !i.subject && !i.publisher && !i.language && !i.yearFrom && !i.yearTo
  const size = i.suggest ? 7 : i.source ? 16 : 8
  return { size, offset:(i.page-1)*size, open:browse || !!i.open, pdf:browse || !!i.pdf }
}

async function ncbiPage(i: Query): Promise<Page> {
  const { type, value } = i.key
  // A PMCID can be assigned before the full text is public. Only show
  // articles whose PMC Live Date has arrived.
  const today = new Date().toISOString().slice(0,10).replaceAll('-', '/')
  const clauses = ['1000:'+today+'[pmcrdat]']
  if (type === 'pmcid' && numeric.test(value)) clauses.push(value+'[UID]')
  else if (type === 'pmid' && numeric.test(value)) clauses.push(value+'[PMID]')
  else if (type === 'doi' && !/["\\\[\]]/.test(value)) clauses.push('"'+value+'"[PID]')
  else if (type === 'text') {
    // Keep user text separate from NCBI field tags and Boolean operators.
    if (i.q) {
      const terms = norm(i.q).split(' ').filter(Boolean)
      if (!terms.length) return empty
      const keywords = terms.map((word, n) => {
        const prefix = i.suggest && n===terms.length-1 && word.length>=4
        return '"'+word+(prefix ? '*' : '')+'"[Title]'
      }).join(' AND ')
      // A stopword on its own may have no postings in PMC even though the
      // full title phrase is indexed. Preserve both ways to find a work.
      const phrase = terms.join(' ')
      const alternatives = ['"'+phrase+'"[Title]']
      if ((terms.length>1 && terms.length<=8) || i.suggest) alternatives.push('('+keywords+')')
      if (phrase.length>=4 && terms.length<=3) alternatives.push('"'+phrase+'*"[Author]')
      clauses.push('('+alternatives.join(' OR ')+')')
    }
  } else return empty

  if (i.subject) clauses.push('"'+norm(i.subject)+'"[Title]')
  if (i.author) clauses.push('"'+norm(i.author)+'*"[Author]')
  if (i.publisher) clauses.push('"'+norm(i.publisher)+'"[Journal]')
  if (i.language) {
    if (!Object.hasOwn(codes, i.language)) return empty
    clauses.push('"'+codes[i.language]+'"[lang]')
  }
  if (i.yearFrom || i.yearTo) clauses.push((i.yearFrom||1000)+':'+(i.yearTo||3000)+'[PDAT]')

  // Feature the PMC Open Access Subset with PDFs when browsing. A specific
  // search also finds live articles outside the Open Access Subset. ESummary
  // does not supply license or PDF flags, so only claim what ESearch verified.
  const {open,pdf,size,offset} = options(i)
  if (open) clauses.push('"open access"[filter]')
  if (pdf) clauses.push('"has pdf"[filter]')

  const result = row((await ncbi('esearch', {
    term:clauses.join(' AND '), retmax:String(size), retstart:String(offset),
  }, i)).esearchresult)
  if (result.ERROR || !Array.isArray(result.idlist)) throw new Error('Incomplete PMC search')
  const total = Number(result.count)
  if (!Number.isSafeInteger(total) || total<0) throw new Error('Invalid PMC result count')
  const ids = strings(result.idlist).filter(id => numeric.test(id)).slice(0,size)
  if (!ids.length) return { ...empty, total }
  const summary = row((await ncbi('esummary', { id:ids.join(',') }, i)).result)
  if (!Array.isArray(summary.uids)) throw new Error('Incomplete PMC metadata')
  const items: Work[] = []
  for (const id of ids) {
    const r = row(summary[id])
    const title = plain(r.title,1000).replace(/\s+([.,;:?!])/g,'$1')
    const identifier = (type:string) => plain(rows(r.articleids).find(a => a.idtype===type)?.value,240)
    const pmcid = identifier('pmcid')
    const pmid = identifier('pmid')
    const doi = doiOf(identifier('doi'))
    if (!title || pmcid !== 'PMC'+id || (type==='pmid' && value!==pmid) ||
       (type==='doi' && value!==doi) || (type==='pmcid' && value!==id)) continue
    const url = 'https://pmc.ncbi.nlm.nih.gov/articles/'+pmcid+'/'
    const date = plain(r.pubdate) || plain(r.sortdate) || plain(r.epubdate)
    items.push({
      id:doi ? 'doi:'+doi : 'pmc:'+id, kind:'paper', source:'PubMed Central',
      title, authors:rows(r.authors).map(a => plain(a.name)).filter(Boolean).slice(0,60),
      year:digitYear(date.match(/\b\d{4}\b/)?.[0]), publisher:plain(r.fulljournalname || r.source)||undefined,
      identifiers:[pmcid,...(numeric.test(pmid) ? ['PMID:'+pmid] : [])],
      language:i.language || undefined, subjects:[], doi, open, url, pdf:pdf ? url+'pdf/' : undefined,
    })
  }
  return {items, total, more:!i.suggest && offset+size<total}
}

// Europe PMC also indexes abstracts, patents and preprints outside NCBI's
// collection. Require IN_PMC in the query and confirm membership per record.
const ebi = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search'
const iso: Record<string,string> = {
  en:'eng', es:'spa', fr:'fre', de:'ger', it:'ita', pt:'por', nl:'dut', pl:'pol',
  sv:'swe', ru:'rus', uk:'ukr', tr:'tur', ar:'ara', he:'heb', hi:'hin', zh:'chi',
  ja:'jpn', ko:'kor',
}
function europeQuery(i:Query) {
  const {type,value} = i.key
  const parts = ['IN_PMC:Y']
  if (type==='pmcid' && numeric.test(value)) parts.push('PMCID:PMC'+value)
  else if (type==='pmid' && numeric.test(value)) parts.push('SRC:MED','EXT_ID:'+value)
  else if (type==='doi' && /^10\.\d{4,9}\/[^\s"\\*?]+$/i.test(value)) parts.push('DOI:"'+value+'"')
  else if (type==='text') {
    if (i.q) {
      const phrase = norm(i.q)
      if (!phrase) return
      const words = phrase.split(' ')
      const title = words.map((word,n)=>i.suggest && n===words.length-1
        ? 'TITLE:'+word+'*' : 'TITLE:"'+word+'"')
      parts.push('(('+title.join(' AND ')+') OR AUTH:"'+phrase+'")')
    }
  } else return
  if (i.subject) parts.push('TITLE:"'+norm(i.subject)+'"')
  if (i.author) parts.push('AUTH:"'+norm(i.author)+'"')
  if (i.publisher) parts.push('JOURNAL:"'+norm(i.publisher)+'"')
  if (i.language) {
    if (!Object.hasOwn(iso,i.language)) return
    parts.push('LANG:'+iso[i.language])
  }
  if (i.yearFrom || i.yearTo) parts.push('PUB_YEAR:['+(i.yearFrom||1000)+' TO '+(i.yearTo||3000)+']')
  const {open,pdf} = options(i)
  if (open) parts.push('OPEN_ACCESS:Y')
  if (pdf) parts.push('HAS_PDF:Y')
  return parts.join(' AND ')
}

function cursor(value:unknown) {
  return typeof value==='string' && /^[A-Za-z0-9+/_=-]{1,2048}$/.test(value) ? value : undefined
}

async function europePage(i:Query, continuation?:string): Promise<Page> {
  const query = europeQuery(i)
  if (!query) return empty
  const {size,offset,open,pdf} = options(i)
  let mark = continuation || '*'
  if (!continuation && offset>0) {
    // If a snapshot or NCBI supplied the previous page, seek once with only
    // IDs. Europe PMC ignores "page" and caps a request at 1,000 records.
    if (offset>1000) throw new Error('PMC continuation needed')
    const seek = await request(ebi,{query,format:'json',resultType:'idlist',pageSize:String(offset),cursorMark:'*'},i)
    if (Number(seek.hitCount)<=offset) return {...empty,total:Number(seek.hitCount)}
    const next = cursor(seek.nextCursorMark)
    if (!next) throw new Error('Missing Europe PMC continuation')
    mark = next
  }
  const data = await request(ebi,{query,format:'json',resultType:'core',pageSize:String(size),cursorMark:mark},i)
  const total = Number(data.hitCount)
  if (!Number.isSafeInteger(total) || total<0 || !Array.isArray(row(data.resultList).result))
    throw new Error('Incomplete Europe PMC metadata')
  const items: Work[] = []
  const {type,value} = i.key
  for (const r of rows(row(data.resultList).result).slice(0,size)) {
    const pmcid = typeof r.pmcid==='string' ? r.pmcid : ''
    if (r.inPMC!=='Y' || !/^PMC\d{1,12}$/.test(pmcid) || r.hasBook==='Y') continue
    if ((pdf && r.hasPDF!=='Y') || (open && r.isOpenAccess!=='Y')) continue
    const pmid = plain(r.pmid)
    const doi = doiOf(r.doi)
    if ((type==='pmcid' && pmcid!=='PMC'+value) || (type==='pmid' && pmid!==value) ||
        (type==='doi' && doi!==value)) continue
    const title = plain(r.title,1000)
    if (!title) continue
    const journal = row(row(r.journalInfo).journal)
    const authors = rows(row(r.authorList).author).map(a=>plain(a.fullName || a.collectiveName)).filter(Boolean)
    const url = 'https://pmc.ncbi.nlm.nih.gov/articles/'+pmcid+'/'
    const work: Work = {
      id:doi?'doi:'+doi:'pmc:'+pmcid.slice(3), kind:'paper', source:'PubMed Central', title,
      authors:(authors.length ? authors : strings(plain(r.authorString,1000).split(', '))).slice(0,60),
      year:digitYear(r.pubYear), language:language(r.language), doi,
      publisher:plain(journal.title || journal.medlineAbbreviation || r.journalTitle)||undefined,
      subjects:[...strings(row(r.keywordList).keyword),
        ...strings(rows(row(r.meshHeadingList).meshHeading).map(m=>m.descriptorName))].slice(0,80),
      identifiers:[pmcid,...(numeric.test(pmid)?['PMID:'+pmid]:[])],
      open:r.isOpenAccess==='Y',url,pdf:r.hasPDF==='Y'?url+'pdf/':undefined,
    }
    if (matches(work,i)) items.push(work)
  }
  const next = cursor(data.nextCursorMark)
  const more = !i.suggest && offset+size<total && !!next && next!==mark
  return {items,total,more,nextCursor:more ? next : undefined}
}

export async function pmc(i: Query): Promise<Page> {
  // Keep a paginated Europe PMC search on the same index even if NCBI
  // becomes available again. The two catalogs sort their results differently.
  const mark = i.page>1 ? cursor(i.cursors?.pmc) : undefined
  if (mark) return europePage(i,mark)
  try { return await ncbiPage(i) }
  catch (primaryError) {
    try { return await europePage(i) }
    catch { throw primaryError }
  }
}
