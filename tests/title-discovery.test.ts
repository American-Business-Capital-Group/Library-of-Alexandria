import {test} from 'node:test'
import assert from 'node:assert/strict'
import {catalogSearch,resolveSources} from '../src/discovery.js'
import {titleIndex} from '../src/query.js'
import {search} from '../server/catalog.js'
import type {Results,Work} from '../src/types.js'

const input={source:titleIndex,q:'978123',page:1}
const archive={version:'2026-10-14',complete:true}
const work=(n:number):Work=>({
  id:'oa:W'+n,identifiers:['W'+n],title:'978123 examples',kind:'nonfiction',authors:[],
  source:'OpenAlex',url:'https://openalex.org/W'+n,subjects:[],open:false
})
const page:Results={archive,items:[work(1)],more:false,warnings:[]}

test('title search fills a single page from bounded scans without calling a live provider',async t=>{
  const seen:unknown[]=[]
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(url,'/api/desk')
    assert.equal(init.credentials,'same-origin')
    const {action,data}=JSON.parse(String(init.body))
    assert.equal(action,'search')
    assert.equal(data.direct,false)
    assert.equal(data.q,input.q)
    seen.push([data.page,data.cursors?.title])
    if(seen.length===1)return Response.json({...page,scan:'scan1'})
    if(seen.length===2)return Response.json({...page,scan:'scan2',items:[]})
    if(seen.length===3)return Response.json({...page,items:[work(2)],more:true,next:{title:'next'}})
    return Response.json({...page,items:[work(3)]})
  })
  const signal=new AbortController().signal
  const result=await catalogSearch(input,signal)
  assert.deepEqual(result.items,[work(1),work(2)])
  assert(result.more && !result.scan)
  const next=await catalogSearch({...input,page:2,cursors:result.next},signal)
  assert.deepEqual(next.items,[work(3)])
  assert.deepEqual(seen,[[1,undefined],[1,'scan1'],[1,'scan2'],[2,'next']])
})

test('blank browsing, suggestions and an unexpected provider plan never trigger enrichment',async t=>{
  const calls:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string)=>{
    calls.push(String(url))
    return Response.json(page)
  })
  const signal=new AbortController().signal
  assert.deepEqual(await catalogSearch({...input,q:''},signal),page)
  assert.deepEqual(await catalogSearch({...input,suggest:true},signal),page)
  assert.deepEqual(await resolveSources(input,{...page,direct:[{feed:'books',fallback:[],hasMore:false}]},signal),page)
  const filtered=await search({...input,pdf:true},true)
  assert.match(filtered.warnings[0],/filter/)
  assert.deepEqual(calls,['/api/desk','/api/desk'])
})

test('a failed continuation discards partial rows and stops on cycles or edition changes',async t=>{
  let second:Results
  t.mock.method(globalThis,'fetch',async (_:string,init:RequestInit)=>
    Response.json(JSON.parse(String(init.body)).data.cursors?second:{...page,scan:'a'}))
  const signal=new AbortController().signal
  second={warnings:['Retry'],items:[],more:false}
  await assert.rejects(catalogSearch(input,signal),/Retry/)
  for(second of [{...page,scan:'a'},{...page,archive:undefined},{...page,archive:{...archive,version:'different'}}])
    await assert.rejects(catalogSearch(input,signal),/Retry/)
})

test('cancelling a title query cannot start the next scan',async t=>{
  const controller=new AbortController()
  let calls=0
  t.mock.method(globalThis,'fetch',async ()=>{
    calls++
    controller.abort()
    return Response.json({...page,scan:'a'})
  })
  await assert.rejects(catalogSearch(input,controller.signal),{name:'AbortError'})
  assert.equal(calls,1)
})

test('private filters persist across continuations and progress can cancel the next request',async t=>{
  const query={...input,open:true,yearFrom:1991,yearTo:2020,language:'en'}
  const progress:number[][]=[]
  let calls=0
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(url,'/api/desk')
    const {data}=JSON.parse(String(init.body))
    assert.deepEqual(data,{...query,direct:false,...(calls?{cursors:{title:'filtered'}}:{})})
    calls++
    return Response.json({...page,scan:calls===1?'filtered':'again',progress:{checked:10*calls,total:35}})
  })
  const controller=new AbortController()
  await assert.rejects(catalogSearch(query,controller.signal,(checked,total)=>{
    progress.push([checked,total])
    if(checked===20)controller.abort()
  }),{name:'AbortError'})
  assert.deepEqual(progress,[[10,35],[20,35]])
  assert.equal(calls,2)
})
