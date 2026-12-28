// Run with node scripts/refresh-openstax.mjs --write to refresh the metadata snapshot.
// The public OpenStax Wagtail API supplies all locales in one catalog. We only
// store bibliographic facts and links. No books, descriptions or images are copied.
import { writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const endpoint = new URL('https://openstax.org/apps/cms/api/v2/pages/')
endpoint.search = new URLSearchParams({
  type: 'books.Book', limit: '200',
  fields: 'book_state,publish_date,digital_isbn_13,print_isbn_13,print_softcover_isbn_13,authors,pdf_url,webview_rex_link,book_subjects(subject_name),book_categories',
}).toString()

const records = []
let count
do {
  if (records.length) endpoint.searchParams.set('offset', String(records.length))
  const response = await fetch(endpoint, {
    redirect: 'error', signal: AbortSignal.timeout(25_000), headers: { accept: 'application/json' },
  })
  assert(response.ok, 'OpenStax returned HTTP ' + response.status)
  const { meta, items } = await response.json()
  assert(Number.isInteger(meta.total_count) && meta.total_count > 0 && items.length > 0)
  count ??= meta.total_count
  assert.equal(count, meta.total_count, 'Catalog changed during refresh')
  records.push(...items)
} while (records.length < count)
assert.equal(records.length, count)
assert.equal(new Set(records.map(b => b.id)).size, count, 'Duplicate OpenStax IDs')

const unique = values => [...new Set(values.filter(Boolean))]
const clean = value => value?.replace(/\s+/g, ' ').trim()
const books = records.filter(b => b.book_state === 'live').map(b => {
  assert(Number.isSafeInteger(b.id) && b.id > 0 && clean(b.title))
  assert(/^https:\/\/openstax\.org\/books\/[^/]+\/pages\//.test(b.webview_rex_link), 'Invalid reader URL for ' + b.id)
  if (b.pdf_url) assert(/^https:\/\/assets\.openstax\.org\/.+\.pdf$/i.test(b.pdf_url), 'Invalid PDF URL for ' + b.id)
  assert(/^[a-z]{2}$/.test(b.meta.locale))
  const year = Number(b.publish_date.slice(0, 4))
  assert(Number.isInteger(year) && year >= 1900)
  const authors = b.authors.map(a => a.value).filter(a => a?.name)
  const senior = authors.filter(a => a.senior_author)
  const names = unique((senior.length ? senior : authors).map(a => clean(a.name)))
  assert(names.length > 0 && names.length <= 60, 'Check author list for ' + b.id)
  const isbns = unique([b.digital_isbn_13, b.print_isbn_13, b.print_softcover_isbn_13]
    .map(isbn => isbn?.replace(/[\s\u00ad-]/g, '')))
  for (const isbn of isbns) {
    assert(/^97[89]\d{10}$/.test(isbn) && [...isbn].reduce((sum, d, n) => sum + Number(d) * (n % 2 ? 3 : 1), 0) % 10 === 0, 'Invalid ISBN for ' + b.id)
  }
  return {
    id: 'openstax:' + b.id, title: clean(b.title), authors: names, year, language: b.meta.locale,
    subjects: unique([...b.book_subjects.map(s => clean(s.subject_name)), ...b.book_categories.map(s => clean(s.subject_category))]),
    isbn: isbns[0], identifiers: ['OpenStax:' + b.id, ...isbns.slice(1)],
    url: new URL(b.webview_rex_link).href, pdf: b.pdf_url ? new URL(b.pdf_url).href : undefined,
  }
}).sort((a, b) => a.title.localeCompare(b.title, 'en'))

assert(books.length >= 70, 'Unexpectedly small catalog')
assert.equal(new Set(books.map(b => b.url)).size, books.length, 'Duplicate reader URLs')
console.log(books.length + ' live OpenStax editions out of ' + count + ' records')
if (process.argv.includes('--write')) {
  const output = [
    '// Generated with node scripts/refresh-openstax.mjs --write from the OpenStax CMS.',
    '// Active editions only. Reader and PDF links remain hosted by OpenStax.',
    'export const editions = [', ...books.map(b => '  ' + JSON.stringify(b) + ','), ']', '',
  ]
  await writeFile(new URL('../server/openstax-data.ts', import.meta.url), output.join('\n'))
}
