import { test } from 'node:test'
import assert from 'node:assert/strict'
import { search } from '../server/catalog.js'

test('the unfiltered library offers an offline selection per tab', async t => {
  const fetch=t.mock.method(globalThis,'fetch',()=>{ throw new Error('no network') })
  const {items,more}=await search({q:''})
  assert.equal(items.length,24)
  assert.equal(more,false)
  assert.equal(new Set(items.map(w=>w.id)).size,items.length)
  for(const w of items){
    assert.equal(new URL(w.url).protocol,'https:')
    if(w.pdf) assert.equal(new URL(w.pdf).protocol,'https:')
    if(w.kind==='paper') assert.ok(w.doi)
    else assert.match(w.isbn!,/^\d{13}$/)
  }
  for(const kind of ['paper','textbook','nonfiction'] as const) {
    const {items}=await search({q:'',kind,sort:'newest'})
    assert.equal(items.length,8)
    assert.ok(items.every(w=>w.kind===kind))
    assert.ok(items.every((w,n)=>n===0 || w.year!<=items[n-1].year!))
  }
  assert.equal(fetch.mock.calls.length,0)
})

test('suggestions can use the first letters or ISBN digits offline', async t => {
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}))
  const title=await search({q:'at',suggest:true,kind:'nonfiction'})
  assert.equal(title.items[0].title,'Atomic Habits')
  const isbn=await search({q:'978-0-374',suggest:true,kind:'nonfiction'})
  assert.equal(isbn.items[0].title,'Thinking, Fast and Slow')
  assert.equal(isbn.more,false)
  assert.ok(isbn.items.length<=7)
  assert.ok(isbn.warnings.length)
})

test('exact record numbers route to metadata sources and retain offline matches',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:429}))
  for(const [q,name] of [
    ['arXiv:1706.03762v3','Attention Is All You Need'],
    ['https://doi.org/10.1038/NATURE14539','Deep learning'],
    ['PMID:26017442','Deep learning'],
    ['W2919115771','Deep learning'],
    ['OTL:137','Managerial Accounting'],
  ]){
    const {items,warnings}=await search({q})
    assert.deepEqual(items.map(w=>w.title),[name])
    assert.ok(warnings.some(w=>w.includes('request limit')))
  }
  const paper=(await search({q:'1706.03762'})).items[0]
  assert.equal(paper.url,'https://arxiv.org/abs/1706.03762')
  assert.equal(paper.pdf,'https://arxiv.org/pdf/1706.03762')
})

test('Open Library excludes fiction, distinguishes textbooks and keeps the searched ISBN', async t=>{
  let query=''
  t.mock.method(globalThis,'fetch',async(input:URL)=>{
    query=input.searchParams.get('q')||''
    return Response.json({numFound:3,docs:[
      {key:'/works/OL1W',title:'Accepted',author_name:['J. Jones'],subject:['Science','Textbooks'],isbn:['9781234567890','9781234567897'],language:['eng']},
      {key:'/works/OL2W',title:'Rejected',subject:['Science fiction','History']},
      {key:'/works/OL3W',title:'Untyped',subject:[]},
    ]})
  })
  const {items}=await search({q:'ISBN-13: 978-1-234-56789-7',source:'Open Library'})
  assert.equal(query,'isbn:9781234567897')
  assert.equal(items.length,1)
  assert.equal(items[0].kind,'textbook')
  assert.equal(items[0].isbn,'9781234567897')
  assert.equal(items[0].language,'en')
})

test('textbook records retain only safe direct PDFs and obey advanced filters',async t=>{
  const common={title:'Group dynamics',copyright_year:2014,language:'eng',
    subjects:[{name:'Sociology'}],publishers:[{name:'University of Example'}],
    contributors:[{first_name:'Ada',last_name:'García'}]}
  t.mock.method(globalThis,'fetch',async()=>Response.json({
    data:[
      {...common,id:301,url:'https://open.umn.edu/opentextbooks/textbooks/groups',formats:[{type:'PDF',url:'https://example.org/edition.pdf'}]},
      {...common,id:302,url:'https://open.umn.edu/opentextbooks/textbooks/groups2',formats:[{type:'PDF',url:'javascript:alert(1)'}]},
      {...common,id:303,url:'https://open.umn.edu/opentextbooks/textbooks/groups3',formats:[{type:'PDF',url:'https://example.org/not-a-direct-link'}]},
    ],links:{total_pages:4}
  }))
  const {items,more}=await search({q:'groups',kind:'textbook',source:'Open Textbook Library',yearFrom:2011,yearTo:2015,
    publisher:'University',author:'Garcia',subject:'sociology',language:'en',open:true,pdf:true})
  assert.equal(more,true)
  assert.equal(items.length,1)
  assert.equal(items[0].pdf,'https://example.org/edition.pdf')
  assert.equal(items[0].authors[0],'Ada García')
})

test('OpenAlex autocomplete resolves full records before showing papers',async t=>{
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    const id='https://openalex.org/W1542'
    if(url.pathname.startsWith('/autocomplete/')) return Response.json({results:[{id}]})
    assert.ok(url.searchParams.get('filter')?.includes('openalex:W1542'))
    return Response.json({meta:{count:1},results:[{id,title:'First paper',publication_year:2018,
      doi:'https://doi.org/10.9999/XYZ',authorships:[{author:{display_name:'J. Smith'}}]}]})
  })
  const {items}=await search({q:'first pap',suggest:true,kind:'paper'})
  assert.equal(items[0].year,2018)
  assert.equal(items[0].doi,'10.9999/xyz')
  assert.deepEqual(items[0].authors,['J. Smith'])
})

test('an OpenAlex rate limit leaves Crossref results and deduplicates concurrent lookups',async t=>{
  const hosts:string[]=[]
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    hosts.push(url.hostname)
    if(url.hostname==='api.openalex.org') return new Response(null,{status:429})
    return Response.json({message:{'total-results':13,items:[{DOI:'10.9999/Abc',type:'journal-article',author:[{given:'Grace',family:'Hopper'}],
      title:['Useful <i>research</i>'],published:{'date-parts':[[1990]]}}]}})
  })
  const [a,b]=await Promise.all([1,2].map(()=>search({q:'useful research',kind:'paper'})))
  assert.equal(a.items[0].doi,'10.9999/abc')
  assert.equal(a.items[0].title,'Useful research')
  assert.equal(a.more,true)
  assert.equal(a.warnings.length,1)
  assert.deepEqual(a,b)
  assert.deepEqual(hosts,['api.openalex.org','api.crossref.org'])
})

test('typing part of a DOI requests prefix matches, submitting uses the full identifier',async t=>{
  const filters:string[]=[]
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    filters.push(url.searchParams.get('filter')||'')
    return Response.json({meta:{count:0},results:[]})
  })
  const prefix=await search({q:'10.1038/nat',suggest:true,source:'OpenAlex'})
  const exact=await search({q:'10.1038/nat',source:'OpenAlex'})
  assert.equal(prefix.items[0].doi,'10.1038/nature14539')
  assert.equal(exact.items.length,0)
  assert.ok(filters[0].includes('doi_starts_with:10.1038/nat'))
  assert.ok(filters[1].includes('doi:10.1038/nat'))
})
