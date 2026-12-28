import type { Work } from '../src/types.js'
import type { Query, Page } from './catalog.js'
import { digitYear, doiOf, norm, plain, request, row, rows, strings } from './catalog.js'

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

export async function pmc(i: Query): Promise<Page> {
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
  const browse = !i.q && !i.author && !i.subject && !i.publisher && !i.language && !i.yearFrom && !i.yearTo
  const open = browse || !!i.open
  const pdf = browse || !!i.pdf
  if (open) clauses.push('"open access"[filter]')
  if (pdf) clauses.push('"has pdf"[filter]')

  const size = i.suggest ? 7 : i.source ? 16 : 8
  const offset = (i.page-1)*size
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
