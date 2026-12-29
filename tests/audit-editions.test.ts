import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {Readable} from 'node:stream'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {heldDigests} from '../server/publication-holds.js'

const script=new URL('../scripts/audit-editions.mjs',import.meta.url)
const {auditEditions}=await import(script.href)
const origin='https://library.invalid'
const input=JSON.stringify({email:'fixture@reader.invalid',password:'synthetic-secret'})
const cookie='__Host-desk='+'a'.repeat(64)+'.'+'b'.repeat(64)

function fixture(count=17){
  const files=Array.from({length:count},(_,i)=>Buffer.from('%PDF-1.7 mock '+i+'\n%%EOF'))
  const items=files.map((f,i)=>({id:'book-'+i,pdf:'https://outside.invalid/book.pdf',
    copy:{pages:i+1,bytes:f.length,sha256:createHash('sha256').update(f).digest('hex')}}))
  const coverage={copies:count,bytes:files.reduce((n,f)=>n+f.length,0),pages:count*(count+1)/2}
  const calls={logins:0,logouts:0,anonymous:0,headers:0,gets:0,peak:0,active:0,results:[] as number[]}
  const options={leak:false,badHeaders:false,expired:false,logoutError:false,redirect:false,wrongMore:false,failPage:0,corrupt:false,heldRange:false}
  async function fetchImpl(url:string,init:RequestInit){
    assert.equal(init.redirect,'error')
    assert.equal(init.credentials,'omit')
    const headers=new Headers(init.headers)
    if(url===origin+'/api/desk'){
      assert.equal(init.method,'POST')
      assert.equal(headers.get('origin'),origin)
      assert.equal(headers.get('x-library'),'desk')
      const {action,data}=JSON.parse(String(init.body))
      if(action==='login'){
        calls.logins++
        assert.equal(headers.has('cookie'),false)
        assert.deepEqual(data,JSON.parse(input))
        return Response.json({entries:[{notes:'private-fixture-note'}]},
          {headers:{'Set-Cookie':cookie+'; Path=/; HttpOnly; Secure'}})
      }
      assert.equal(headers.get('cookie'),cookie)
      if(action==='logout'){
        assert.equal(calls.active,0)
        calls.logouts++
        return Response.json({ok:!options.logoutError})
      }
      if(action==='coverage')return Response.json(coverage)
      assert.equal(action,'search')
      assert.equal(data.source,'Hosted books')
      calls.results.push(data.page)
      if(data.page===options.failPage)throw new Error('network error '+input+' '+cookie)
      return Response.json({items:items.slice((data.page-1)*16,data.page*16),sourceTotal:count,
        warnings:[],more:options.wrongMore || data.page*16<count})
    }
    if(heldDigests().some(hash=>url===origin+'/library/files/'+hash+'.pdf')){
      assert.equal(headers.get('cookie'),cookie)
      if(init.method==='GET')assert.equal(headers.get('range'),'bytes=0-4')
      return new Response(null,{status:init.method==='GET' && options.heldRange?206:404})
    }
    const i=items.findIndex(w=>url===origin+'/library/files/'+w.copy.sha256+'.pdf')
    assert(i>=0,'Only the same-origin PDF path may be requested')
    if(!headers.has('cookie')){
      assert.equal(init.method,'HEAD')
      calls.anonymous++
      return new Response(null,{status:options.leak?200:401})
    }
    assert.equal(headers.get('cookie'),cookie)
    if(options.redirect)return Response.redirect('https://outside.invalid',302)
    if(options.expired)return new Response(null,{status:401})
    const {bytes,sha256}=items[i].copy
    if(init.method==='HEAD'){
      calls.headers++
      return new Response(null,{headers:{'Content-Type':'application/pdf','Content-Length':String(options.badHeaders?bytes+1:bytes),
        ETag:'"'+sha256+'"'}})
    }
    assert.equal(init.method,'GET')
    calls.gets++
    calls.active++
    calls.peak=Math.max(calls.peak,calls.active)
    const bytesToSend=options.corrupt && i===0?Buffer.alloc(bytes):files[i]
    return new Response(new ReadableStream({start(controller){
      controller.enqueue(bytesToSend.subarray(0,6))
      setTimeout(()=>{
        controller.enqueue(bytesToSend.subarray(6))
        calls.active--
        controller.close()
      },i===0?1:5)
    }}))
  }
  const run=(full=false,url=origin+'/library')=>auditEditions({url,full,input:Readable.from([input]),fetchImpl})
  return {options,items,coverage,calls,run}
}

test('default audit traverses a partial final page and checks every file with and without authentication',async()=>{
  const audit=fixture()
  const result=await audit.run()
  assert.deepEqual(result,{editions:17,resultPages:2,bytes:audit.coverage.bytes,pages:153,
    anonymousDenied:17,authenticatedHeaders:17,verifiedDigests:0,holdsDenied:heldDigests().length})
  assert.deepEqual(audit.calls,{logins:1,logouts:1,anonymous:17,headers:17,gets:0,peak:0,active:0,results:[1,2]})
  assert.doesNotMatch(JSON.stringify(result),/private-fixture|synthetic|reader.invalid|__Host/)
})

test('the audit rejects a withdrawn file still reachable by byte range',async t=>{
  if(!heldDigests().length)return t.skip('No publication holds')
  const audit=fixture(1)
  audit.options.heldRange=true
  await assert.rejects(audit.run(),/Withheld edition range failed/)
  assert.equal(audit.calls.logouts,1)
  assert.equal(audit.calls.headers,0)
})

test('full audit hashes streamed bytes with at most two simultaneous downloads',async()=>{
  const audit=fixture(16)
  assert.equal((await audit.run(true,origin)).verifiedDigests,16)
  assert.equal(audit.calls.peak,2)
  assert.equal(audit.calls.gets,16)
  assert.deepEqual(audit.calls.results,[1])
  assert.equal(audit.calls.logouts,1)
})

test('a wrong digest stops subsequent downloads and waits for the current pair before logout',async()=>{
  const audit=fixture(4)
  audit.options.corrupt=true
  await assert.rejects(audit.run(true),/SHA-256 mismatch/)
  assert.equal(audit.calls.gets,2)
  assert.equal(audit.calls.logouts,1)
})

test('duplicate IDs or file digests across result pages fail even when the totals match',async()=>{
  for(const duplicate of ['id','sha256']){
    const audit=fixture()
    if(duplicate==='id')audit.items[16].id=audit.items[0].id
    else audit.items[16].copy.sha256=audit.items[0].copy.sha256
    await assert.rejects(audit.run(),/Duplicate/)
    assert.equal(audit.calls.logouts,1)
  }
})

test('a broken access check, changed file, redirect or inconsistent pagination fails and revokes the session',async()=>{
  for(const flag of ['leak','badHeaders','expired','redirect','wrongMore','logoutError'] as const){
    const audit=fixture(1)
    audit.options[flag]=true
    await assert.rejects(audit.run(),/access check|PDF headers|Inconsistent inventory|Logout/)
    assert.equal(audit.calls.logouts,1)
  }
  const audit=fixture(2)
  audit.coverage.bytes++
  await assert.rejects(audit.run(),/coverage totals/)
  assert.equal(audit.calls.logouts,1)
})

test('network errors do not expose credentials, cookies or private notes',async()=>{
  const audit=fixture()
  audit.options.failPage=2
  await assert.rejects(audit.run(),{message:'search request failed or was redirected.'})
  assert.equal(audit.calls.logouts,1)
})

test('invalid targets, positional credentials and malformed stdin fail before sign-in',async()=>{
  const audit=fixture(1)
  for(const url of ['','http://library.invalid','https://example@library.invalid',origin+'?query',origin+'/login',origin+'#frag',origin+'/../']){
    await assert.rejects(audit.run(false,url),/HTTPS/)
  }
  assert.equal(audit.calls.logins,0)
  for(const args of [[origin,'--password','synthetic-secret'],[origin],[]]){
    const result=spawnSync(process.execPath,[fileURLToPath(script),...args],{input:'synthetic-secret',encoding:'utf8'})
    assert.equal(result.status,1)
    assert.equal(result.stdout,'')
    assert.doesNotMatch(result.stderr,/synthetic-secret/)
    assert.match(result.stderr,/Pipe|Usage/)
  }
})
