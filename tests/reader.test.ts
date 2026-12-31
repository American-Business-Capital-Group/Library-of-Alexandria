import test from 'node:test'
import assert from 'node:assert/strict'
import {positionKey,restore,start,changePosition,pageText,findPage,literal} from '../src/reading.js'

test('reader positions are separate by account and edition, without raw identifying values',async()=>{
  const hash='0'.repeat(64)
  const key=await positionKey(' Reader@example.org ',hash)
  assert.match(key,/^loa:page:1:[a-f0-9]{64}$/)
  assert.equal(key,await positionKey('reader@example.org',hash))
  assert.notEqual(key,await positionKey('friend@example.org',hash))
  assert.notEqual(key,await positionKey('reader@example.org','f'.repeat(64)))
  assert(!key.includes(hash))
})
test('invalid browser state cannot choose a nonexistent page or repeat a bookmark',()=>{
  for(const value of [null,'{','null','{}','{"page":42.5,"bookmarks":"2"}'])assert.deepEqual(restore(value,50),start())
  assert.deepEqual(restore('{"page":999,"bookmarks":[3,0,4.2,4,3,"0",1,999]}',4),{page:1,bookmarks:[1,3,4]})
})
test('page visits keep fresh bookmarks and explicit bookmark changes leave the resume page intact',()=>{
  const original={page:9,bookmarks:[3,17]}
  const visit=changePosition(original,{type:'visit',page:13})!
  const add=changePosition(visit,{type:'bookmark',page:4,add:true})!
  assert.deepEqual(add,{page:13,bookmarks:[3,4,17]})
  assert.deepEqual(changePosition(add,{type:'bookmark',page:4,add:true}),add)
  const remove=changePosition(add,{type:'bookmark',page:3,add:false})!
  assert.deepEqual(remove,{page:13,bookmarks:[4,17]})
  assert.deepEqual(changePosition(remove,{type:'bookmark',page:3,add:false}),remove)
  assert.deepEqual(original,{page:9,bookmarks:[3,17]})
})
test('a stale clear cannot erase a new resume location or any newer bookmarks',()=>{
  const current={page:6,bookmarks:[3,10]}
  for(const expected of [{page:5,bookmarks:[3,10]},{page:6,bookmarks:[3,9]},{page:6,bookmarks:[3]}]){
    assert.equal(changePosition(current,{type:'clear',expected}),current)
  }
  assert.equal(changePosition(current,{type:'clear',expected:{page:6,bookmarks:[3,10]}}),null)
  assert.deepEqual(changePosition(restore(null,20),{type:'visit',page:8}),{page:8,bookmarks:[]})
})
test('in-book search matches literal punctuation, ligatures and hyphenated line breaks',()=>{
  const content=pageText([{str:'Efﬁcient data-',hasEOL:true},{str:'bases',hasEOL:false},{type:'endMarkedContent'},{str:' (2.0+)',hasEOL:false}])
  assert.equal(content,'Efficient databases (2.0+)')
  assert(literal('DATABASES   (2.0+)').test(content))
  assert(!literal('E.*').test(content))
})
test('find goes forward and backward, wraps once and can be canceled mid-page',async()=>{
  const pages=['One','Two','Three']
  const read=async(n:number)=>pages[n-1]
  const {signal}=new AbortController()
  const ids:number[]=[]
  assert.equal(await findPage(read,3,4,1,'two',signal,n=>ids.push(n)),2)
  assert.deepEqual(ids,[1,2])
  assert.equal(await findPage(read,3,0,-1,'Three',signal,()=>{}),3)
  ids.length=0
  assert.equal(await findPage(read,3,1,-1,'missing',signal,n=>ids.push(n)),undefined)
  assert.deepEqual(ids,[1,3,2])
  const controller=new AbortController()
  await assert.rejects(findPage(async()=>{controller.abort();return 'One'},3,1,1,'One',controller.signal,()=>{}),{name:'AbortError'})
})
