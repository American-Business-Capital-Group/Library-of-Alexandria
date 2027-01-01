import assert from 'node:assert/strict'
import test from 'node:test'
import {search} from '../server/catalog.js'
import {editions} from '../server/openstax-data.js'
import {otlRows} from '../server/otl-data.js'
import {localMatch, lookup, suggestedIdentifier} from '../src/query.js'
import {searchShelf} from '../src/shelf.js'
import {catalogSearch} from '../src/discovery.js'
import type {Entry, Work} from '../src/types.js'

const otl = 'https://open.umn.edu/opentextbooks/textbooks/'
const stax = 'https://openstax.org/books/'
const books = [
  ...otlRows.map(row => ({id:'otl:'+row[0], url:otl+row[8]})),
  ...editions,
]

test('every installed textbook URL resolves to its own ID, including long and multilingual slugs', () => {
  assert.ok(books.length >= 2016)
  assert.ok(books.some(book => book.url.length > 160))
  assert.ok(books.some(book => decodeURIComponent(book.url) !== book.url))
  for (const {id,url} of books) {
    const [type,value] = id.split(':')
    for (const link of new Set([url, decodeURIComponent(url)])) {
      for (const suggest of [false,true]) assert.deepEqual(lookup(link,suggest), {type,value}, link)
    }
  }
})

test('complete textbook links give exact offline suggestions and respect catalog filters', async t => {
  const network = t.mock.method(globalThis,'fetch',() => { throw Error('Unexpected network call') })
  // Both numbers are also prefixes of other records in their catalogs.
  for (const [q,id] of [
    [otl+'financial-accounting/?ref=course#read','otl:4'],
    [stax+'calculus-volume-1','openstax:74'],
    [stax+'calculus-volume-1/pages/2-1-a-preview-of-calculus?ref=course#ch2','openstax:74'],
    ['https://openstax.org/details/books/calculus-volume-1/','openstax:74'],
  ]) {
    for (const suggest of [true,false]) {
      const result = await search({q,suggest})
      assert.deepEqual(result.items.map(w => w.id),[id],q)
      assert.equal(suggestedIdentifier(result.items[0],lookup(q,true)),id.toUpperCase())
      assert.deepEqual((await search({q,suggest,kind:'paper'})).items,[])
      assert.deepEqual((await search({q,suggest,language:'zz'})).items,[])
    }
  }
  assert.equal(network.mock.calls.length,0)
})

test('a pasted link finds the original saved entry or verified alias without searching notes for IDs', () => {
  const q = books.find(book => book.id === 'otl:803')!.url
  const work: Work = {id:'otl:803',title:'Grammatical theory',authors:[],subjects:[],kind:'textbook',
    source:'Open Textbook Library',url:q,open:true}
  const alias: Work = {...work,id:'doab:32274',source:'Directory of Open Access Books',
    kind:'nonfiction',url:'https://directory.doabooks.org/handle/20.500.12854/32274',identifiers:['OTL:803']}
  const entries: Entry[] = [work,alias,{...work,id:'otl:8030'}].map(w =>
    ({work:w,status:'Reading',savedAt:'2027-01-01',notes:q}))
  for (const suggest of [false,true]) {
    const key = lookup(q,suggest)
    assert.equal(localMatch(alias,{q,key,suggest,page:1}),true)
    assert.deepEqual(searchShelf(entries,{q,suggest}),[work,alias])
    assert.deepEqual(searchShelf(entries,{q,suggest,source:alias.source}),[alias])
    assert.deepEqual(searchShelf(entries,{q,suggest,status:'Finished'}),[])
    assert.equal(suggestedIdentifier(alias,key),'OTL:803')
  }
})

test('unknown, malformed and lookalike links cannot select a textbook', () => {
  for (const q of [
    otl+'financial-accounting/extra', otl+'financial-accounting%ZZ', otl+'unknown-book',
    stax+'algebra-1/extra', stax+'unknown-book/pages/quick-start', stax+'algebra-1%2Fpages%2Fquick-start',
    'https://open.umn.edu.example.org/opentextbooks/textbooks/financial-accounting',
    'https://openstax.org.example.org/books/algebra-1', 'https://user@openstax.org/books/algebra-1',
    'https://openstax.org:1234/books/algebra-1', 'https://example.org/?url='+stax+'algebra-1',
  ]) {
    for (const suggest of [true,false]) assert.ok(!['otl','openstax'].includes(lookup(q,suggest).type),q)
  }
})

test('the browser sends only the ID and filters, and keeps unknown textbook links off the network', async t => {
  const calls:unknown[] = []
  t.mock.method(globalThis,'fetch', async (url:string, init:RequestInit) => {
    assert.equal(url, '/api/desk')
    calls.push(JSON.parse(String(init.body)))
    return Response.json({items:[],warnings:[],more:false})
  })
  const signal = new AbortController().signal
  const link = otl+'financial-accounting?ref='+'a'.repeat(240)+'#notes'
  await catalogSearch({q:link,suggest:true,language:'en'},signal)
  for(const q of [otl+'unknown',stax+'algebra-1%2Fpages%2Fpart',stax+'calculus-volume-1/pages/%ZZ']){
    const result = await catalogSearch({q},signal)
    assert.ok(result.warnings.length)
    assert.deepEqual(result.items,[])
  }
  assert.deepEqual(calls,[{action:'search',data:{q:'OTL:4',suggest:false,page:1,language:'en',direct:true}}])
})
