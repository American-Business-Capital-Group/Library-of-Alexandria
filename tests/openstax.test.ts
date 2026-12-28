import test from 'node:test'
import assert from 'node:assert/strict'
import { openStax } from '../server/openstax.js'
import { editions } from '../server/openstax-data.js'
import type { Query } from '../server/catalog.js'

function page(q = '', options: Partial<Query> = {}) {
  return openStax({ q, source: 'OpenStax', page: 1, key: { type: 'text', value: q }, ...options })
}

test('OpenStax reader links cover all indexed editions without a network request', async t => {
  const network = t.mock.method(globalThis, 'fetch', () => { throw new Error('Offline') })
  const ids = new Set<string>()
  assert.ok(editions.length > 70)
  for (let n = 1; n <= Math.ceil(editions.length / 16); n++) {
    const { items, more, total } = await page('', { page: n })
    assert.equal(total, editions.length)
    assert.equal(more, n * 16 < editions.length)
    assert.equal(items.length, Math.min(16, editions.length - (n - 1) * 16))
    for (const work of items) {
      assert.equal(work.kind, 'textbook')
      assert.equal(work.source, 'OpenStax')
      assert.equal(work.open, true)
      assert.match(work.url, /^https:\/\/openstax\.org\/books\//)
      if (work.pdf) assert.match(work.pdf, /^https:\/\/assets\.openstax\.org\/.+\.pdf$/i)
      assert.ok(!ids.has(work.id))
      ids.add(work.id)
    }
  }
  assert.equal(ids.size, editions.length)
  assert.equal(network.mock.calls.length, 0)
})

test('OpenStax matches both digital and paper ISBNs and keeps alternate identifiers', async () => {
  const digital = '9781947172524', print = '9781947172517'
  assert.deepEqual((await page('OpenStax:207')).items.map(w => w.isbn), [digital])
  for (const [isbn, other] of [[digital, print], [print, digital]]) {
    const { items } = await page(isbn, { key: { type: 'isbn', value: isbn } })
    assert.equal(items.length, 1)
    assert.equal(items[0].title, 'Biology 2e')
    assert.equal(items[0].isbn, isbn)
    assert.ok(items[0].identifiers?.includes(other))
  }
})

test('OpenStax applies filters and ordering across the whole index before paging', async () => {
  const result = await page('calculo volumen 1', { author: 'Strang', subject: 'Matematicas', language: 'es',
    kind: 'textbook', pdf: true, yearFrom: 2022, yearTo: 2022 })
  assert.deepEqual(result.items.map(w => w.title), ['Cálculo volumen 1'])
  assert.equal(result.more, false)
  assert.equal(result.total, 1)
  assert.equal((await page('calculo', { kind: 'paper' })).items.length, 0)
  const first = await page('', { sort: 'newest', source: undefined })
  const second = await page('', { sort: 'newest', page: 2, source: undefined })
  assert.equal(first.items.length, 6)
  assert.ok(first.items.at(-1)!.year! >= second.items[0].year!)
})
