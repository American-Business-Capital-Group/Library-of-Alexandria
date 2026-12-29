import test from 'node:test'
import assert from 'node:assert/strict'
import { indexedOtl } from '../server/otl-index.js'
import type { Query } from '../server/catalog.js'
import { otlRows } from '../server/otl-data.js'

function page(q = '', options: Partial<Query> = {}) {
  return indexedOtl({ q, source: 'Open Textbook Library', page: 1, key: { type: 'text', value: q }, ...options })
}

test('all public OTL IDs are browsable offline with reliable navigation', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network call') })
  const ids = new Set<string>()
  assert.ok(otlRows.length >= 1932)
  for (let n = 1; n <= Math.ceil(otlRows.length / 20); n++) {
    const { items, more, total } = await page('', { page: n })
    assert.equal(total, otlRows.length)
    assert.equal(more, n * 20 < otlRows.length)
    assert.equal(items.length, Math.min(20, otlRows.length - (n - 1) * 20))
    for (const w of items) {
      assert.equal(w.kind, 'textbook')
      assert.equal(w.source, 'Open Textbook Library')
      assert.equal(w.open, true)
      assert.match(w.url, /^https:\/\/open\.umn\.edu\/opentextbooks\/textbooks\/[a-zA-Z0-9%-]+$/)
      if (w.pdf) assert.match(w.pdf, /^https:\/\/[^?]+(?:\.pdf|\/open\/download\?type=(?:print_)?pdf)$/i)
      assert.ok(w.language && w.subjects.length && w.title)
      ids.add(w.id)
    }
  }
  assert.equal(ids.size, otlRows.length)
  assert.equal((await page('', { source: undefined })).items.length, 10)
  assert.equal(network.mock.calls.length, 0)
})

test('OTL filters are applied across the full collection before paging and suggestions', async () => {
  const institution=await page('accounting', {publisher:'Minnesota Publishing',subject:'accounting world'})
  assert.ok(institution.items.some(book=>book.id==='otl:4'))
  const last = await page('read faster', { author: 'Krause', publisher: 'Oregon', subject: 'Humanities',
    language: 'en', yearFrom: 2023, yearTo: 2023 })
  assert.ok(last.items.some(w => w.id === 'otl:2170'))
  const book = await page('evolucion a la vista', { author: 'Galan', language: 'es', kind: 'textbook' })
  assert.ok(book.items.some(w => w.id === 'otl:2168'))
  const suggest = await page('math', { suggest: true })
  assert.equal(suggest.items.length, 7)
  assert.equal(suggest.more, false)
  const first = await page('', { pdf: true, sort: 'oldest' })
  const next = await page('', { pdf: true, sort: 'oldest', page: 2 })
  assert.equal(first.total, otlRows.filter(row => row[9]).length)
  assert.ok(first.items.every(w => w.pdf))
  assert.ok(first.items.at(-1)!.year! <= next.items[0].year!)
})

test('OTL records retain 10- and 13-digit ISBNs, including shared identifiers', async () => {
  const result = await page('0961408820', { key: { type: 'isbn', value: '0961408820' } })
  assert.equal(result.items[0].isbn, '0961408820')
  assert.ok(result.items[0].identifiers?.includes('9780961408824'))
  const shared = await page('9789942701404', { key: { type: 'isbn', value: '9789942701404' } })
  assert.deepEqual(shared.items.map(w => w.id), ['otl:1164', 'otl:1166'])
  const byId = await page('OTL:137', { key: { type: 'otl', value: '137' } })
  assert.equal(byId.items[0].title, 'Managerial Accounting')
  assert.equal(byId.total, 1)
})
