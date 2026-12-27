import test from 'node:test'
import assert from 'node:assert/strict'
import { identify, compose, complete } from '../src/prometheon.ts'

const example = { name:'prometheon-3b', version:'synthetic', context:2048, digest:'0'.repeat(64),
  parameters:3000000000, trained_tokens:42 }
const proof = { name:'prometheon-proof-001', digest:'284ed2b5070e6b985940334755f8930a854e70a18505f6ea6172c79ae51e6adf',
  parameters:336128000, context:1024, trained_tokens:1199996928 }
const tags = entry => Response.json({models:[entry]})
const signal = new AbortController().signal

test('Prompt preview numbers excerpts and omits all unselected content',()=>{
  assert.equal(compose(' Continue ',[{title:'Book',text:'First'},{title:'Paper',text:'Second'}]),
    '[1] Book\nFirst\n\n[2] Paper\nSecond\n\nContinue')
  assert.equal(compose('Only text',[]),'Only text')
  assert.throws(()=>compose('  ',[]))
})
test('Private runtime receives only a checked request, without redirects or cookies',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls.push([url, options])
    return options.method==='GET'?tags(example):Response.json({model:example.name,digest:example.digest,response:'continued'})
  })
  const prompt='Example passage'
  const release=await identify('core')
  assert.equal(await complete('core',release,prompt,signal),'continued')
  assert.equal(calls.length,3)
  for(const [url,options] of calls){
    assert.equal(url,'http://127.0.0.1:11437/api/'+(options.method==='GET'?'tags':'generate'))
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'error')
    assert.equal(options.referrerPolicy,'no-referrer')
  }
  assert.deepEqual(JSON.parse(calls[2][1].body),{prompt,digest:example.digest,model:example.name,max_tokens:128})
})
test('Rejects a changed release before submitting text',async t=>{
  let posts=0
  t.mock.method(globalThis,'fetch',async (_,options)=>{
    if(options.method==='POST')posts++
    return tags({...example,digest:'1'.repeat(64)})
  })
  await assert.rejects(complete('core',example,'Sensitive excerpt',signal),/changed/)
  assert.equal(posts,0)
})
test('Rejects another model, wrong digest, remote forwarding and malformed metadata',async t=>{
  let candidate
  t.mock.method(globalThis,'fetch',async ()=>tags(candidate))
  for(const patch of [{remote_host:'example.org'},{digest:'a'.repeat(64)},{trained_tokens:0},{name:example.name}]){
    candidate={...proof,...patch}
    await assert.rejects(identify('proof'),/matching/)
  }
  for(const patch of [{remote_model:'example'},{digest:'X'},{context:0},{parameters:1},{version:''}]){
    candidate={...example,...patch}
    await assert.rejects(identify('core'),/matching/)
  }
})
test('Proof 001 is a distinct release on its own port',async t=>{
  let port
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    port=new URL(url).port
    return options.method==='GET'?tags(proof):Response.json({model:proof.name,digest:proof.digest,response:'Proof text'})
  })
  assert.equal(await complete('proof',await identify('proof'),'Text',signal),'Proof text')
  assert.equal(port,'11436')
})
test('Overflow and unexpected replies cannot be displayed as model output',async t=>{
  let reply = new Response(null,{status:413})
  t.mock.method(globalThis,'fetch',async (_,options)=>options.method==='GET'?tags(example):reply)
  await assert.rejects(complete('core',example,'Passage',signal),/context/)
  reply=Response.json({model:example.name,digest:'2'.repeat(64),response:'incorrect release'})
  await assert.rejects(complete('core',example,'Passage',signal),/usable/)
})
