import {test} from 'node:test'
import assert from 'node:assert/strict'
import {search} from '../server/catalog.js'
import {resolveSources} from '../src/discovery.js'
import type {SearchInput} from '../src/types.js'

test('public discovery only sends search arguments to OpenAlex without credentials or referrer',async t=>{
  const input:SearchInput={q:'hydrodynamics',source:'OpenAlex',kind:'nonfiction',page:3}
  const calls:URL[]=[]
  t.mock.method(globalThis,'fetch',async(url:URL,init:RequestInit)=>{
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    assert.equal(init.referrerPolicy,'no-referrer')
    assert.equal(url.origin,'https://api.openalex.org')
    assert(!url.searchParams.has('api_key'))
    calls.push(url)
    return Response.json({meta:{count:135},results:[
      {id:'https://openalex.org/W777',type:'book',title:'Hydrodynamics',open_access:{is_oa:true}},
      {id:'https://openalex.org/W888',type:'article',title:'Other'},
    ]})
  })
  const plan=await search(input,true)
  assert.equal(calls.length,0)
  assert.equal(plan.direct?.[0].feed,'books')
  const result=await resolveSources(input,plan,new AbortController().signal)
  assert.equal(calls[0].searchParams.get('filter'),'type:book,title.search:hydrodynamics')
  assert.equal(calls[0].searchParams.get('page'),'3')
  assert.equal(calls[0].searchParams.get('corpus'),'all')
  assert.equal(result.items.length,1)
  assert.equal(result.sourceTotal,135)
  assert.equal(result.items[0].url,'https://openalex.org/W777')
  assert.deepEqual(result.warnings,[])
  assert.equal(result.more,true)
})
test('a public discovery failure shows saved matches and says that results are incomplete',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429}))
  const input:SearchInput={q:'',kind:'paper',source:'arXiv'}
  const res=await resolveSources(input,await search(input,true),new AbortController().signal)
  assert.match(res.warnings[0],/limit/)
  assert(res.items.length>0)
  assert(res.items.every(w=>w.source==='arXiv'))
  assert.equal(res.sourceTotal,undefined)
})
test('the browser never receives the server credential or a direct request when keyed',async t=>{
  const prev=process.env.OPENALEX_API_KEY
  try{
    process.env.OPENALEX_API_KEY='server-only-test'
    t.mock.method(globalThis,'fetch',async()=>Response.json({meta:{count:0},results:[]}))
    const res=await search({q:'W273884',kind:'nonfiction',source:'OpenAlex'},true)
    assert.equal(res.direct,undefined)
    assert(!JSON.stringify(res).includes('server-only-test'))
  }finally{if(prev===undefined)delete process.env.OPENALEX_API_KEY;else process.env.OPENALEX_API_KEY=prev}
})

test('keyed service outage preserves public search and keeps credentials server-side',async t=>{
  const old=process.env.OPENALEX_API_KEY
  try{
    process.env.OPENALEX_API_KEY='private-fixture'
    t.mock.method(globalThis,'fetch',async(url:URL)=>{
      if(url.searchParams.has('api_key'))return new Response('',{status:429})
      return Response.json({meta:{count:1},results:[{id:'https://openalex.org/W712',type:'book',title:'Mechanics'}]})
    })
    const input: SearchInput={q:'Mechanics',kind:'nonfiction',source:'OpenAlex'}
    const result=await search(input,true)
    assert(!JSON.stringify(result).includes('private-fixture'))
    const client=await resolveSources(input,result,new AbortController().signal)
    assert.equal(client.items[0].id,'oa:W712')
    const deep=await search({...input,page:700,cursors:{books:'after-first-window'}},true)
    assert.equal(deep.direct,undefined)
    assert.match(deep.warnings[0],/limit/)
  }finally{if(old===undefined)delete process.env.OPENALEX_API_KEY;else process.env.OPENALEX_API_KEY=old}
})

test('live book browsing keeps distinct OpenAlex IDs, untitled books and research about a novel method',async t=>{
  const input:SearchInput={q:'',source:'OpenAlex',kind:'nonfiction',sort:'newest'}
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    assert.equal(url.searchParams.get('sort'),'publication_year:desc')
    return Response.json({meta:{count:3},results:[101,102,103].map(n=>({
      id:'https://openalex.org/W'+n,type:'book',title:n===103?null:'A novel method for data analysis',doi:'10.1000/abc'
    }))})
  })
  const result=await resolveSources(input,await search(input,true),new AbortController().signal)
  assert.deepEqual(result.items.map(w=>w.id),['oa:W101','oa:W102','oa:W103'])
  assert.match(result.items[2].title,/W103/)
})
