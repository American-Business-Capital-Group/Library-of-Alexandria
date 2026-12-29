import type { Work } from '../src/types.js'
import { localMatch, matches, rank, type Page, type Query } from './catalog.js'
import { editions } from './openstax-data.js'
import { findIsbn } from '../src/isbn.js'

// The small CMS snapshot supports complete, globally sorted filters even if
// OpenStax is temporarily unavailable. Reader and PDF URLs point to the publisher.
const books: Work[] = editions.map(edition => ({
  ...edition, source: 'OpenStax', publisher: 'OpenStax', kind: 'textbook', open: true,
}))

export async function openStax(i: Query): Promise<Page> {
  const found: Work[] = []
  const record = /^openstax\s*[:#]?\s*(\d+)$/i.exec(i.q)
  for (const book of books) {
    if (!matches(book, i)) continue
    if (record) {
      const key = 'openstax:' + record[1]
      if (book.id === key) found.unshift(book)
      else if (i.suggest && book.id.startsWith(key)) found.push(book)
    } else if (i.key.type === 'isbn') {
      // A printed copy and its digital edition can have different ISBNs.
      // Display the requested one and keep the other editions searchable.
      const codes = [book.isbn, ...(book.identifiers || [])].filter((id): id is string => !!id)
      const isbn = findIsbn(codes, i.key.value, i.suggest)
      if (isbn) found.push({ ...book, isbn, identifiers: codes.filter(code => code !== isbn) })
    } else if (localMatch({ ...book, isbn: undefined, identifiers: [] }, i)) {
      // A volume number in a title must not match a digit in a record number.
      found.push(book)
    }
  }
  const size = i.suggest ? 7 : i.source ? 16 : 6
  const start = (i.page - 1) * size
  return { items: rank(found, i).slice(start, start + size), more: !i.suggest && found.length > start + size, total: found.length }
}
