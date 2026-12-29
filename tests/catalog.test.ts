import { test } from 'node:test'
import assert from 'node:assert/strict'
import { search } from '../server/catalog.js'

test('all four tabs have multiple browsable pages and an offline fallback', async t => {
  const fetch=t.mock.method(globalThis,'fetch',(_url:URL)=>{ throw new Error('no network') })
  for(const kind of [undefined,'paper','textbook','nonfiction'] as const) {
    const seen=new Set<string>()
    for(const page of [1,2,3,4]) {
      const {items,more}=await search({q:'',kind,page})
      assert.ok(items.length>8)
      assert.equal(more,true)
      assert.ok(items.every(w=>!kind || w.kind===kind))
      for(const w of items){
        assert(!seen.has(w.id),w.title)
        seen.add(w.id)
        assert.equal(new URL(w.url).protocol,'https:')
        if(w.pdf) assert.equal(new URL(w.pdf).protocol,'https:')
      }
    }
  }
  assert.ok(fetch.mock.calls.every(c=>new URL(String(c.arguments[0])).hostname==='api.openalex.org'))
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
    if(q.startsWith('OTL:')) assert.equal(warnings.length,0)
    else assert.ok(warnings.some(w=>w.includes('request limit')))
  }
  const paper=(await search({q:'1706.03762'})).items[0]
  assert.equal(paper.url,'https://arxiv.org/abs/1706.03762')
  assert.equal(paper.pdf,'https://arxiv.org/pdf/1706.03762')
})

test('Open Library excludes fiction, distinguishes textbooks and keeps the searched ISBN', async t=>{
  let query=''
  t.mock.method(globalThis,'fetch',async(input:URL)=>{
    query=input.searchParams.get('q')||''
    return Response.json({numFound:4,docs:[
      {key:'/works/OL1W',title:'Accepted',author_name:['J. Jones'],subject:['Science','Textbooks'],isbn:['9781234567890','9781234567897'],language:['eng']},
      {key:'/works/OL2W',title:'Rejected',subject:['Science fiction','History']},
      {key:'/works/OL3W',title:'Untyped',subject:[]},
      {key:'/works/OL4W',title:'Unrelated edition',subject:['Science'],isbn:['9781234567890']},
    ]})
  })
  const {items}=await search({q:'ISBN-13: 978-1-234-56789-7',source:'Open Library'})
  assert.equal(query,'(isbn:9781234567897 OR isbn:123456789X)')
  assert.equal(items.length,1)
  assert.equal(items[0].kind,'textbook')
  assert.equal(items[0].isbn,'9781234567897')
  assert.equal(items[0].language,'en')
})

test('the complete textbook index supports filters, shared identifiers and last-page access',async t=>{
  t.mock.method(globalThis,'fetch',()=>{throw new Error('Index must not use the network')})
  const source='Open Textbook Library'
  const titles=await search({q:'9789942701404',source})
  assert.deepEqual(titles.items.map(w=>w.id),['otl:1164','otl:1166'])
  const end=await search({q:'',kind:'textbook',source,page:97})
  assert.equal(end.more,false)
  assert.equal(end.sourceTotal,1932)
  assert.equal(end.items.at(-1)?.id,'otl:2170')
  const filters=await search({q:'',source,pdf:true,open:true,language:'en'})
  assert.ok(filters.more)
  assert.ok(filters.items.every(w=>w.pdf?.startsWith('https://') && w.language==='en'))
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
    if(url.hostname==='eutils.ncbi.nlm.nih.gov')return Response.json({esearchresult:{count:'0',idlist:[]}})
    return Response.json({message:{'total-results':13,items:[{DOI:'10.9999/Abc',type:'journal-article',author:[{given:'Grace',family:'Hopper'}],
      title:['Useful <i>research</i>'],published:{'date-parts':[[1990]]}}]}})
  })
  const [a,b]=await Promise.all([1,2].map(()=>search({q:'useful research',kind:'paper'})))
  assert.equal(a.items[0].doi,'10.9999/abc')
  assert.equal(a.items[0].title,'Useful research')
  assert.equal(a.more,true)
  assert.equal(a.warnings.length,1)
  assert.deepEqual(a,b)
  assert.deepEqual(hosts.sort(),['api.crossref.org','api.openalex.org','eutils.ncbi.nlm.nih.gov'])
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
  assert.ok(filters.some(f=>f.includes('doi:10.1038/nat')))
})

test('OpenAlex book lookup reaches expanded metadata and forwards only the correct continuation', async t=>{
  const old=process.env.OPENALEX_API_KEY
  process.env.OPENALEX_API_KEY='fixture-key'
  try{
    const calls:URL[]=[]
    t.mock.method(globalThis,'fetch',async(url:URL)=>{
      calls.push(url)
      return Response.json({meta:{count:14000000,next_cursor:'next-book-page'},results:[{
        type:'book',id:'https://openalex.org/W3179',title:'An Indexed Book',ids:{isbn:['9780123456789']},
        primary_topic:{display_name:'Economics'},open_access:{is_oa:false}
      }]})
    })
    const request={q:'',source:'OpenAlex',kind:'nonfiction' as const}
    const first=await search(request)
    assert.equal(first.sourceTotal,14000000)
    assert.equal(first.items[0].open,false)
    assert.equal(first.items[0].isbn,'9780123456789')
    assert(!JSON.stringify(first).includes('fixture-key'))
    assert.equal(calls[0].searchParams.get('corpus'),'all')
    assert.equal(calls[0].searchParams.get('filter'),'type:book')
    assert.equal(calls[0].searchParams.get('cursor'),'*')
    const next=await search({...request,page:626,cursors:first.next})
    assert.equal(next.more,true)
    assert.equal(calls[1].searchParams.get('cursor'),'next-book-page')
    assert(!calls[1].searchParams.has('page'))
  }finally{if(old===undefined) delete process.env.OPENALEX_API_KEY;else process.env.OPENALEX_API_KEY=old}
})
