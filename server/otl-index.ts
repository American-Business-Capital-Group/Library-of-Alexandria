import type { Work } from '../src/types.js'
import { norm, type Query, type Page } from './catalog.js'
import { contributorMatch, fieldMatch } from '../src/query.js'
import { findIsbn } from '../src/isbn.js'
import { otlRows, type OtlRow } from './otl-data.js'

const source = 'Open Textbook Library'

function work([id, title, authors, year, language, publisher, subjects, isbns, slug, pdf]: OtlRow, i: Query): Work {
  const isbn = i.key.type === 'isbn' ? findIsbn(isbns, i.key.value, i.suggest) : isbns[0]
  return { id: 'otl:' + id, title, authors, kind: 'textbook', source, open: true, language, subjects, isbn,
    year: year ?? undefined, publisher: publisher ?? undefined, pdf: pdf ?? undefined,
    identifiers: ['OTL:' + id, ...isbns.filter(code => code !== isbn)],
    url: 'https://open.umn.edu/opentextbooks/textbooks/' + slug }
}

function makeIndex() {
  return otlRows.map(row => {
    const title = norm(row[1]), authors = norm(row[2].join(' ')), publisher = norm(row[5] || '')
    const subjects = norm([row[1], ...row[6]].join(' '))
    return { row, title, authors, publisher, subjects, text: [subjects, authors, publisher].join(' ') }
  })
}

// Preserve distinct OTL IDs. Some translations share a title, others reuse ISBNs.
let index: ReturnType<typeof makeIndex> | undefined
export async function indexedOtl(i: Query, pdfs?: ReadonlySet<string>): Promise<Page> {
  const { type, value } = i.key
  if ((i.source && i.source !== source) || (i.kind && i.kind !== 'textbook') || !['text', 'otl', 'isbn'].includes(type)) {
    return { items: [], total: 0, more: false }
  }
  const query = type === 'text' ? norm(i.q) : ''
  const subject = norm(i.subject || '').split(' '), publisher = norm(i.publisher || '').split(' ')
  const terms = query.split(' ')
  const found = (index ??= makeIndex()).filter(entry => {
    const [id, , , year, lang, , , isbns, , pdf] = entry.row
    if (type === 'otl' && !(i.suggest ? String(id).startsWith(value) : String(id)===value)) return false
    if (type === 'isbn' && !findIsbn(isbns, value, i.suggest)) return false
    return (!i.language || lang === i.language) && (!i.pdf || !!pdf || pdfs?.has('otl:' + id)) &&
      (!i.yearFrom || (year ?? 0) >= i.yearFrom) && (!i.yearTo || (year ?? Infinity) <= i.yearTo) &&
      contributorMatch(entry.row[2],i.author) && fieldMatch(entry.publisher,publisher) &&
      fieldMatch(entry.subjects,subject) && fieldMatch(entry.text,terms)
  })
  if (i.sort === 'title') found.sort((a, b) => a.row[1].localeCompare(b.row[1]))
  else if (i.sort === 'newest') found.sort((a, b) => (b.row[3] ?? 0) - (a.row[3] ?? 0))
  else if (i.sort === 'oldest') found.sort((a, b) => (a.row[3] ?? Infinity) - (b.row[3] ?? Infinity))
  else if (type==='otl' && i.suggest) found.sort((a,b)=>Number(String(b.row[0])===value)-Number(String(a.row[0])===value))
  else if (query) {
    const score = (title: string) => title === query ? 4 : title.startsWith(query) ? 3 :
      title.includes(query) ? 2 : terms.every(term => title.includes(term)) ? 1 : 0
    found.sort((a, b) => score(b.title) - score(a.title))
  }
  const size = i.suggest ? 7 : i.source ? 20 : 10
  const start = (i.page - 1) * size
  return { items: found.slice(start, start + size).map(entry => work(entry.row, i)), total: found.length,
    more: !i.suggest && start + size < found.length }
}
