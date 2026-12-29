import { test } from 'node:test'
import assert from 'node:assert/strict'
import { doab } from '../server/doab.js'
import type { Query } from '../server/catalog.js'

const query: Query = { q:'', key:{type:'text',value:''}, page:1, kind:'nonfiction',source:'Directory of Open Access Books' }
const item = {
  type:'book', id:'https://openalex.org/W3222', title:'<b>Renewable Energy</b>',
  ids:{isbn:['9783030805180','9783030805197']}, publication_year:2023, language:'en',
  doi:'https://doi.org/10.1234/RENEW',
  authorships:[{author:{display_name:'Rosa Gomez'}}],
  primary_location:{source:{host_organization_name:'University Press'}},
  locations:[{source:{id:'https://openalex.org/S4306400539'},id:'pmh:oai:directory.doabooks.org:20.500.12854/544'}],
  primary_topic:{display_name:'Climate change'}, best_oa_location:{pdf_url:'https://example.org/renewable.pdf'},
}

test('DOAB page requests are restricted to indexed books with DOAB provenance',async t=>{
  const fetch = t.mock.method(globalThis,'fetch',async(url:URL)=>Response.json({
    meta:{count:41}, results:[item,{...item,locations:[]},{...item,type:'article'},
      {...item,id:'https://openalex.org/W3200',locations:[{source:{id:'https://openalex.org/S1'}}]}],
  }))
  const page = await doab({...query,page:2})
  const url = fetch.mock.calls[0].arguments[0]
  assert.ok(url instanceof URL)
  assert.equal(page.total,41)
  assert.equal(url.origin,'https://api.openalex.org')
  assert.match(url.searchParams.get('filter')!,/locations.source.id:S4306400539,type:book/)
  assert.equal(url.searchParams.get('page'),'2')
  assert.equal(page.items.length,1)
  assert.ok(page.more)
  const book = page.items[0]
  assert.equal(book.url,'https://directory.doabooks.org/handle/20.500.12854/544')
  assert.equal(book.title,'Renewable Energy')
  assert.equal(book.publisher,'University Press')
  assert.equal(book.source,query.source)
  assert.equal(book.doi,'10.1234/renew')
  assert.deepEqual(book.authors,['Rosa Gomez'])
  assert.equal(book.open,true)
})

test('DOAB targets ISBN, DOI, author, title, language, dates and PDF metadata',async t=>{
  const filters:string[]=[]
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    filters.push(url.searchParams.get('filter')!)
    return Response.json({meta:{count:1},results:[{
      ...item,best_oa_location:{pdf_url:'javascript:bad'},
      locations:[{source:item.locations[0].source,id:'pmh:oai:doab-books:33',landing_page_url:'javascript:bad'}],
    }]})
  })
  const result = await doab({...query,q:'9783030805197',key:{type:'isbn',value:'9783030805197'}})
  assert.equal(result.items[0].isbn,'9783030805197')
  assert.equal(result.items[0].url,'https://doi.org/10.1234/renew')
  assert.equal(result.items[0].pdf,undefined)
  await doab({...query,q:'10.1234/renew',key:{type:'doi',value:'10.1234/renew'}})
  await doab({...query,q:'Renewable energy',key:{type:'text',value:'Renewable energy'},language:'en',yearFrom:2020,
    yearTo:2024,author:'Gomez',subject:'Climate change',pdf:true})
  assert.ok(filters[0].includes('isbn:9783030805197'))
  assert.ok(filters[1].includes('doi:10.1234/renew'))
  for(const filter of ['title.search:renewable energy','language:en','publication_year:2020-2024',
    'raw_author_name.search:gomez','title_and_abstract.search:climate change','has_pdf_url:true']) {
    assert.ok(filters[2].includes(filter))
  }
})

test('linked DOAB records preserve literal DOI delimiters and distinguish prefixes',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({meta:{count:2},results:[
    item,{...item,id:'https://openalex.org/W3201',doi:'10.1234/other-renew'}]}))
  const prefix={...query,q:'10.1234/re',key:{type:'doi',value:'10.1234/re'}}
  assert.deepEqual((await doab({...prefix,suggest:true})).items.map(w=>w.doi),['10.1234/renew'])
  assert.deepEqual((await doab(prefix)).items,[])
})

test('offline DOAB fallback spans multiple pages and indexes alternate ISBNs',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:429}))
  const seen = new Set<string>()
  for(let page=1;page<=10;page++) {
    const results = await doab({...query,page})
    assert.match(results.warning!,/saved selection/)
    for(const work of results.items) {
      assert.ok(!seen.has(work.id))
      seen.add(work.id)
      assert.match(work.url,/^https:\/\/directory\.doabooks\.org\/handle\/20\.500\.12854\/\d+$/)
      assert.ok(work.open && work.isbn && work.doi)
    }
    if(!results.more) break
    assert.ok(page<10)
  }
  assert.ok(seen.size>=60)
  const result = await doab({...query,q:'9783030805197',key:{type:'isbn',value:'9783030805197'}})
  assert.equal(result.items.length,1)
  assert.equal(result.items[0].doi,'10.1007/978-3-030-80519-7')
})

test('repository handles preserve numeric edition suffixes',async t=>{
  const location={...item.locations[0],id:'pmh:oai:directory.doabooks.org:20.500.12854/98693.3'}
  t.mock.method(globalThis,'fetch',async()=>Response.json({
    meta:{count:1},results:[{...item,locations:[location]}]
  }))
  const result=await doab(query)
  assert.equal(result.items[0]?.url,'https://directory.doabooks.org/handle/20.500.12854/98693.3')
  assert(result.items[0]?.identifiers?.includes('DOAB:98693.3'))
})
