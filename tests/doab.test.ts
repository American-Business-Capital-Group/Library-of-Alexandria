import { test } from 'node:test'
import assert from 'node:assert/strict'
import { doab } from '../server/doab.js'
import { search } from '../server/catalog.js'
import { withEditions } from '../server/editions.js'
import { doabSelection } from '../server/doab-selection.js'
import { lookup } from '../src/query.js'
import { matchesLive, openAlexClient } from '../src/openalex.js'
import { searchShelf } from '../src/shelf.js'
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
      assert.ok(work.isbn && work.doi)
      if(!work.open){
        assert.equal(work.pdf,undefined)
        assert.match(work.description!,/individual chapters/)
      }
    }
    if(!results.more) break
    assert.ok(page<10)
  }
  assert.ok(seen.size>=60)
  const first = await doab(query)
  assert.equal(first.total,110)
  for(const filter of [{open:true},{pdf:true}]){
    const filtered=await doab({...query,...filter})
    assert.equal(filtered.total,103)
    assert.equal(filtered.items.length,20)
    assert.ok(filtered.items.every(w=>w.open && w.pdf))
  }
  const result = await doab({...query,q:'9783030805197',key:{type:'isbn',value:'9783030805197'}})
  assert.equal(result.items.length,1)
  assert.equal(result.items[0].doi,'10.1007/978-3-030-80519-7')
})

const directory='https://directory.doabooks.org/handle/20.500.12854/'
const location={...item.locations[0],id:'pmh:oai:directory.doabooks.org:20.500.12854/188218'}
const chapter={...item,locations:[location],id:'https://openalex.org/W1122334'}
const typed=(q:string,suggest=false)=>({...query,q,suggest,key:lookup(q,suggest)})

test('live directory results verify the requested OpenAlex number before reporting totals',async t=>{
  const results=[chapter,{...item,id:chapter.id+'5'},{...item,id:'https://openalex.org/W1122335'}]
  t.mock.method(globalThis,'fetch',async()=>Response.json({meta:{count:results.length},results}))
  const q='W1122334'
  const result=await search({q,source:query.source})
  assert.deepEqual(result.items.map(w=>w.identifiers?.[0]),[q])
  assert.equal(result.sourceTotal,1)
  assert.equal(result.more,false)
  assert.equal(result.items[0].open,false)
  assert.equal(result.items[0].pdf,undefined)
  assert.equal(result.items[0].url,directory+'188218')
  assert.match(result.items[0].description!,/individual chapters/)
  for(const filter of [{open:true},{pdf:true}]){
    const filtered=await search({q,source:query.source,...filter})
    assert.deepEqual(filtered.items,[])
    assert.equal(filtered.sourceTotal,0)
  }
  assert.deepEqual((await doab(typed(q,true))).items.map(w=>w.identifiers?.[0]),[q,q+'5'])
  assert.equal((await doab(typed('W112233'))).total,0)
})

test('legacy repository locations recognize dotted directory links and reject imitations',async t=>{
  const legacy={source:location.source,id:'pmh:oai:doab-books:33'}
  const links=[directory+'71836.3/?source=abc#title',directory+'71836.30','https://example.org/handle/20.500.12854/71836.3']
  const results=links.map((landing_page_url,n)=>({...item,id:item.id+n,locations:[{...legacy,landing_page_url}]}))
  t.mock.method(globalThis,'fetch',async()=>Response.json({meta:{count:3},results}))
  const found=await doab(query)
  assert.deepEqual(found.items.map(w=>w.open),[false,true,true])
  assert.equal(found.items[0].url,directory+'71836.3')
  assert.equal(found.items[2].url,'https://doi.org/10.1234/renew')
  assert.deepEqual((await doab({...query,pdf:true})).items.map(w=>w.url),[directory+'71836.30','https://doi.org/10.1234/renew'])
})

test('local OpenAlex hints survive an empty live response without widening a submitted number',async t=>{
  const network=t.mock.method(globalThis,'fetch',async()=>Response.json({meta:{count:0},results:[]}))
  const prefix=typed('W300797',true)
  const hints=await doab(prefix)
  assert.deepEqual(hints.items.map(w=>w.identifiers?.[0]),['W3007972327'])
  assert.equal(hints.items[0].open,false)
  assert.equal(hints.items[0].pdf,undefined)
  assert.deepEqual((await doab(typed('W3007972327'))).items,hints.items)
  assert.deepEqual((await doab(typed('DOAB:35305'))).items,hints.items)
  assert.deepEqual((await doab({...typed('W3007972327'),pdf:true})).items,[])
  assert.equal(network.mock.callCount(),0)
  assert.deepEqual((await doab({...prefix,open:true})).items,[])
  assert.deepEqual((await doab(typed('W300797'))).items,[])
})

test('old directory bookmarks lose chapter PDF claims without changing their stored notes or revision',async()=>{
  const original=doabSelection.find(w=>w.url===directory+'35305')!
  const work={...original,open:true,pdf:'https://example.org/chapter.pdf'}
  const entry={work,notes:'Keep this note',savedAt:'2026-12-12',status:'Reading' as const,revision:'initial'}
  const entries=await withEditions([entry])
  assert.equal(entries[0].work.open,false)
  assert.equal(entries[0].work.pdf,undefined)
  assert.equal(entries[0].work.url,work.url)
  assert.equal(entries[0].work.id,work.id)
  assert.equal(entries[0].notes,entry.notes)
  assert.equal(entries[0].revision,entry.revision)
  assert.ok(work.open && work.pdf)
  assert.equal(searchShelf(entries,{q:'W3007972327'}).length,1)
  assert.equal(searchShelf(entries,{q:'DOAB:35305'}).length,1)
  assert.deepEqual(searchShelf(entries,{q:'',pdf:true}),[])
})

test('direct OpenAlex metadata checks the selected location and keeps independent publisher editions',async()=>{
  const oa={...location,pdf_url:'https://example.org/chapter.pdf'}
  const results=[
    {...chapter,best_oa_location:oa,open_access:{is_oa:true}},
    {...item,best_oa_location:{pdf_url:oa.pdf_url,landing_page_url:directory+'71836.3'}},
    {...chapter,id:'https://openalex.org/W766',primary_location:location,best_oa_location:{pdf_url:'https://example.org/complete.pdf'}},
  ]
  const client=openAlexClient(async()=>({meta:{count:3},results}),false)
  const input={...query,source:'OpenAlex'}
  const page=await client.openAlex(input,true)
  assert.deepEqual(page.items.map(w=>w.open),[false,false,true])
  assert.equal(page.items[0].url,directory+'188218')
  assert.equal(page.items[1].pdf,undefined)
  assert.deepEqual(page.items.filter(w=>matchesLive(w,{...input,pdf:true})).map(w=>w.pdf),['https://example.org/complete.pdf'])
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
