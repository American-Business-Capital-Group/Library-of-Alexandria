import assert from 'node:assert/strict'
import {test} from 'node:test'
import {search} from '../server/catalog.js'
import {lookup,suggestedIdentifier} from '../src/query.js'
import {searchShelf} from '../src/shelf.js'
import type {Work} from '../src/types.js'

const source='Open Library'
const docs=[
  {key:'/works/OL881233W',title:'Ocean Currents',subject:['Science'],
    edition_key:['OL444444M'],lccn:['2099999999'],oclc:['20260411']},
  {key:'/works/OL881235W',title:'Wind Currents',subject:['Science'],
    edition_key:['OL777777M','OL888888M','OL999999M'],lccn:['2091234567','2076543210','2026041123','20260411']},
  {key:'/works/OL881236W',title:'Waves',subject:['Science']},
  {key:'/works/OL881237W',title:'Atmospheric Circulation',subject:['Science'],
    edition_key:['OL9999990M'],lccn:['2026041124']},
]
function onShelf(work:Work,q:string){
  const entries=[{work,notes:'',status:'Reading' as const,savedAt:'2026-12-01'}]
  return searchShelf(entries,{q}).map(w=>w.id)
}

test('Open Library verifies returned IDs before associating them with a work',async t=>{
  // Advance the provider pacing clock between mocked requests.
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const calls:URL[]=[]
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    assert.equal(url.hostname,'openlibrary.org')
    calls.push(url)
    return Response.json({numFound:docs.length,docs})
  })
  const find=async(q:string,suggest=false)=>{
    now+=2000
    const before=calls.length
    const result=await search({source,q,suggest})
    assert.deepEqual(result.warnings,[])
    assert.equal(calls.length,before+1)
    return result.items
  }
  const expected='ol:OL881235W'
  await t.test('a requested work number must equal the returned work key',async()=>{
    const items=await find('OL881235W')
    assert.deepEqual(items.map(w=>w.id),[expected])
    assert.equal(items[0].url,'https://openlibrary.org/works/OL881235W')
    assert.deepEqual(onShelf(items[0],'OL881235W'),[expected])
    assert.deepEqual(onShelf(items[0],'OL881233W'),[])
  })
  await t.test('a confirmed edition opens its own page and retains the stable work ID',async()=>{
    const items=await find('https://openlibrary.org/books/OL999999M/Wind_Currents')
    assert.ok(calls.at(-1)?.searchParams.get('fields')?.split(',').includes('edition_key'))
    assert.deepEqual(items.map(w=>w.id),[expected])
    const [book]=items
    assert.equal(book.url,'https://openlibrary.org/books/OL999999M')
    assert.ok(book.identifiers?.includes('OL999999M'))
    assert.deepEqual(onShelf(book,'OL999999M'),[expected])
    assert.deepEqual(onShelf(book,'OL881235W'),[expected])
    assert.deepEqual(onShelf(book,'OL9999990M'),[])
  })
  await t.test('exact LCCN matches survive beyond the first two control numbers',async()=>{
    const q='LCCN:20260411'
    const items=await find(q)
    assert.equal(calls.at(-1)?.searchParams.get('q'),'lccn:20260411')
    assert.deepEqual(items.map(w=>w.id),[expected])
    assert.ok(items[0].identifiers?.includes(q))
    assert.deepEqual(onShelf(items[0],q),[expected])
    assert.deepEqual(onShelf(items[0],'LCCN:2026041124'),[])
  })
  await t.test('LCCN suggestions accept only returned prefixes and favor a literal match',async()=>{
    const q='LCCN:20260411'
    const items=await find(q,true)
    assert.equal(calls.at(-1)?.searchParams.get('q'),'lccn:20260411*')
    assert.deepEqual(items.map(w=>w.id).sort(),[expected,'ol:OL881237W'])
    const key=lookup(q,true)
    for(const work of items){
      const number=work.id===expected?q:'LCCN:2026041124'
      assert.equal(suggestedIdentifier(work,key),number)
      assert.deepEqual(onShelf(work,number),[work.id])
    }
  })
})
