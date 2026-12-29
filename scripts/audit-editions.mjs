#!/usr/bin/env node
// Node 22.16+. Supply one JSON object from a trusted secret manager on stdin.
// The only output is aggregate counts or a fixed diagnostic with a page/item number.
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {heldDigests} from '../server/publication-holds.ts'

const usage='Usage: node scripts/audit-editions.mjs https://your-library.example [--full]\nPipe a JSON object with email and password fields on stdin. Add --full to download and hash every PDF in memory.'
const pageSize=16

class AuditError extends Error {}
function check(value,message){
  if(!value)throw new AuditError(message)
}
function target(url){
  const message='Supply an explicit HTTPS library origin or /library URL without credentials, query or fragment.'
  check(typeof url==='string' && /^https:\/\/[^/\\@?#\s]+(?:\/library)?\/?$/.test(url),message)
  try{return new URL(url).origin}catch{throw new AuditError(message)}
}

async function credentials(input){
  const message='Pipe one JSON object containing only email and password through stdin.'
  check(input && !input.isTTY,message)
  try{
    let raw=''
    input.setEncoding('utf8')
    for await(const chunk of input){
      raw+=chunk
      check(raw.length<=8192,message)
    }
    const data=JSON.parse(raw)
    check(data && Object.keys(data).length===2 && typeof data.email==='string' && data.email.trim() &&
      typeof data.password==='string' && data.password.length,message)
    return {email:data.email,password:data.password}
  }catch{throw new AuditError(message)}
}

async function digest(response,copy,label){
  const sha=createHash('sha256')
  let bytes=0
  check(response.body,label+' has no PDF body.')
  try{
    for await(const chunk of response.body){
      bytes+=chunk.byteLength
      check(bytes<=copy.bytes,label+' exceeds the advertised size.')
      sha.update(chunk)
    }
  }catch(error){
    if(error instanceof AuditError)throw error
    throw new AuditError(label+' download was interrupted.')
  }
  check(bytes===copy.bytes,label+' is truncated.')
  check(sha.digest('hex')===copy.sha256,label+' SHA-256 mismatch.')
}

export async function auditEditions({url,full=false,input=process.stdin,fetchImpl=fetch,signal}){
  const origin=target(url)
  let cookie=''
  async function request(path,label,options,status=200,anonymous=false,independent=false){
    const method=options.method
    const timeout=AbortSignal.timeout(method==='GET'?180000:30000)
    let result
    try{
      result=await fetchImpl(origin+path,{
        ...options,redirect:'error',credentials:'omit',cache:'no-store',
        signal:signal && !independent?AbortSignal.any([signal,timeout]):timeout,
        headers:{...options.headers,...(cookie && !anonymous?{cookie}:{})}
      })
    }catch{throw new AuditError(label+' request failed or was redirected.')}
    if(result.redirected || (result.url && result.url!==origin+path) || result.status!==status){
      await result.body?.cancel().catch(()=>{})
      throw new AuditError(label+' failed (HTTP '+result.status+').')
    }
    return result
  }
  async function desk(action,data={}){
    const result=await request('/api/desk',action,{
      method:'POST',headers:{origin,'X-Library':'desk','Content-Type':'application/json'},
      body:JSON.stringify({action,data})
    },200,false,action==='logout' || action==='login')
    if(action==='login'){
      // Do not read the profile or notes returned by login. Capture only the session.
      const session=result.headers.getSetCookie().find(line=>/^__Host-desk=[a-f0-9]{64}\.[a-f0-9]{64}(?:;|$)/.test(line))
      cookie=session?.split(';')[0] || ''
      await result.body?.cancel().catch(()=>{})
      check(cookie,'Login returned no valid library session.')
      return
    }
    try{return await result.json()}catch{throw new AuditError(action+' returned unreadable data.')}
  }
  async function verify(copy,number){
    // Disregard all provider URLs in a record. Only request the local, hash-addressed PDF.
    const path='/library/files/'+copy.sha256+'.pdf'
    const label='Edition '+number
    const headers={'Accept-Encoding':'identity'}
    await request(path,label+' anonymous access check',{method:'HEAD',headers},401,true)
    const head=await request(path,label+' signed-in access check',{method:'HEAD',headers})
    check(head.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/pdf' &&
      head.headers.get('content-length')===String(copy.bytes),label+' has incorrect PDF headers.')
    const etag=head.headers.get('etag')
    check(!etag || etag.replace(/^W\//,'')==='"'+copy.sha256+'"',label+' has an unexpected ETag.')
    if(full){
      const result=await request(path,label+' download',{method:'GET',headers})
      await digest(result,copy,label)
    }
  }
  const login=await credentials(input)
  check(!signal?.aborted,'Audit canceled.')
  try{
    await desk('login',login)
    const held=heldDigests()
    for(const hash of held){
      check(/^[a-f0-9]{64}$/.test(hash),'Invalid digest in publication holds.')
      const path='/library/files/'+hash+'.pdf'
      await request(path,'Withheld edition header',{method:'HEAD'},404)
      const denied=await request(path,'Withheld edition range',{method:'GET',headers:{Range:'bytes=0-4'}},404)
      await denied.body?.cancel().catch(()=>{})
    }
    const coverage=await desk('coverage')
    const count=coverage?.copies
    check(Number.isSafeInteger(count) && count>0 && count<=pageSize*4_000_000,'No verifiable hosted inventory.')
    const ids=new Set(),hashes=new Set()
    const batches=Math.ceil(count/pageSize)
    let pages=0,bytes=0
    for(let page=1;page<=batches;page++){
      const result=await desk('search',{source:'Hosted books',q:'',page})
      check(result?.sourceTotal===count && Array.isArray(result.items) && result.items.length===Math.min(pageSize,count-ids.size) &&
        result.more===(page<batches) && Array.isArray(result.warnings) && result.warnings.length===0,
        'Inconsistent inventory on results page '+page+'.')
      const pending=[]
      for(const item of result.items){
        const id=item?.id, copy=item?.copy, number=ids.size+1
        check(typeof id==='string' && id.trim() && typeof copy?.sha256==='string' && /^[a-f0-9]{64}$/.test(copy.sha256) &&
          Number.isSafeInteger(copy.pages) && copy.pages>0 && Number.isSafeInteger(copy.bytes) && copy.bytes>0,
          'Invalid metadata for edition '+number+'.')
        check(!ids.has(id) && !hashes.has(copy.sha256),'Duplicate ID or PDF digest at edition '+number+'.')
        ids.add(id)
        hashes.add(copy.sha256)
        pages+=copy.pages
        bytes+=copy.bytes
        pending.push({copy,number})
      }
      // Await both in-flight checks even when one fails before revoking the session.
      for(let i=0;i<pending.length;i+=2){
        const pair=await Promise.allSettled(pending.slice(i,i+2).map(({copy,number})=>verify(copy,number)))
        const failed=pair.find(result=>result.status==='rejected')
        if(failed)throw failed.reason
      }
    }
    check(ids.size===count && hashes.size===count && Number.isSafeInteger(pages) && Number.isSafeInteger(bytes) &&
      (coverage.pages===undefined || coverage.pages===pages) && (coverage.bytes===undefined || coverage.bytes===bytes),
      'The inventory differs from the coverage totals.')
    return {editions:count,resultPages:batches,pages,bytes,anonymousDenied:count,authenticatedHeaders:count,verifiedDigests:full?count:0,holdsDenied:held.length}
  }finally{
    if(cookie){
      const ended=await desk('logout')
      check(ended?.ok===true,'Logout could not be confirmed.')
    }
  }
}

async function main(){
  const args=process.argv.slice(2)
  if(args.length===1 && args[0]==='--help'){console.log(usage);return}
  check(args.length===1 || (args.length===2 && args[1]==='--full'),usage)
  const stop=new AbortController()
  const cancel=()=>stop.abort()
  process.once('SIGINT',cancel)
  process.once('SIGTERM',cancel)
  try{
    const summary=await auditEditions({url:args[0],full:args[1]==='--full',signal:stop.signal})
    console.log(JSON.stringify(summary))
  }finally{
    process.off('SIGINT',cancel)
    process.off('SIGTERM',cancel)
  }
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  main().catch(error=>{
    // Never print raw exception text, provider responses, cookies or supplied arguments.
    console.error(error instanceof AuditError?error.message:'The inventory audit could not finish.')
    process.exitCode=1
  })
}
