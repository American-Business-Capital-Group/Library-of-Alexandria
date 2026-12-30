// Same-origin, owner-only operations. Never send an API credential to a client.
import {createHash} from 'node:crypto'
import {Buffer} from 'node:buffer'
import {z} from 'zod'
import {session,limit,Problem} from '../../server/auth.ts'
import {onHold} from '../../server/publication-holds.ts'
import {invalidateEditions} from '../../server/editions.ts'
import {pdfByteLimit} from '../../server/pdf-limit.ts'
const folder='openalex/2026-10-14/fulltext/'
const sha=b=>createHash('sha256').update(b).digest('hex')
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin','Referrer-Policy':'no-referrer'}
const reply=(data,status=200)=>Response.json(data,{headers,status})
const fail=(code,msg)=>{throw new Problem(code,msg)}
const text=n=>z.string().trim().min(1).max(n)
const url=text(4096).url().refine(s=>{
  const u=new URL(s)
  return u.protocol==='https:' && !u.username && !u.password && !/[?&](?:api[_-]?key|token|x-amz-signature)=/i.test(s)
})
const book=z.object({
  id:text(100).regex(/^(?:doab:\d+(?:\.\d+)*|otl:\d+)$/),title:text(1000),source:z.enum(['Directory of Open Access Books','Open Textbook Library']),
  authors:z.array(text(450)).min(1).max(60),kind:z.enum(['nonfiction','textbook']),year:z.number().int().optional(),
  url,pdf:url,open:z.literal(true),subjects:z.array(text(400)).max(80),publisher:text(1000),
  language:text(80).optional(),isbn:text(80).optional(),doi:text(350).optional(),identifiers:z.array(text(500)).max(40).optional(),
  copy:z.object({sha256:text(64).regex(/^[0-9a-f]{64}$/),bytes:z.number().int().positive().max(pdfByteLimit),
    pages:z.number().int().positive(),license:text(80),licenseUrl:url,credit:text(2400),original:url}).strict()
}).strict().refine(w=>{
  const c=w.copy
  const match=/^https:\/\/creativecommons\.org\/(licenses\/by|licenses\/by-sa|publicdomain\/zero)\/([1-4]\.0)\/?$/.exec(c.licenseUrl)
  const labels={'licenses/by':'CC BY','licenses/by-sa':'CC BY-SA','publicdomain/zero':'CC0'}
  return match && c.license===labels[match[1]]+' '+match[2] && c.original===w.pdf &&
    (w.id.startsWith('otl:') ? w.source==='Open Textbook Library' && w.kind==='textbook' : w.source==='Directory of Open Access Books' && w.kind==='nonfiction')
})
// Keep at most one bounded intake buffer per isolate. Untrusted length headers
// are only hints. Check every chunk and the final byte count against the review.
async function readBounded(message,expected) {
  const header=message.headers.get('content-length')
  const n=header===null?undefined:Number(header)
  if(n!==undefined){
    if(!/^\d+$/.test(header) || !Number.isSafeInteger(n))fail(400,'Invalid content length.')
    if(n>pdfByteLimit)fail(413,'Size limit exceeded.')
    if(expected!==undefined && n!==expected)fail(422,'Byte count mismatch.')
  }
  if(!message.body)fail(400,'Missing content.')
  const data=Buffer.alloc(expected??n??pdfByteLimit)
  let size=0
  for await(const part of message.body){
    if(size+part.byteLength>pdfByteLimit)fail(413,'Size limit exceeded.')
    if(size+part.byteLength>data.length)fail(422,'Byte count mismatch.')
    data.set(part,size)
    size+=part.byteLength
  }
  if(expected!==undefined && size!==expected)fail(422,'Byte count mismatch.')
  if(n!==undefined && n!==size)fail(400,'Incomplete response.')
  return data.subarray(0,size)
}
// Re-read the entire stored object without materializing a second PDF.
async function verifyStored(remote,copy){
  const bad=()=>fail(503,'File verification failed.')
  if(!remote?.body || remote.size!==copy.bytes)bad()
  const hash=createHash('sha256')
  let size=0
  for await(const chunk of remote.body){
    size+=chunk.byteLength
    if(size>copy.bytes)bad()
    hash.update(chunk)
  }
  if(size!==copy.bytes || hash.digest('hex')!==copy.sha256)bad()
}
function verifyPdf(bytes){
  if(!bytes.subarray(0,5).equals(Buffer.from('%PDF-')) || !bytes.subarray(-65536).includes('%%EOF'))
    fail(422,'Invalid or incomplete PDF.')
}
async function budget(key){
  if(!key)fail(503,'OpenAlex is not configured.')
  const url=new URL('https://api.openalex.org/rate-limit')
  url.searchParams.set('api_key',key)
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)})
  if(!r.ok)fail(503,'OpenAlex allowance unavailable.')
  const data=await r.json(), b=data.rate_limit??data
  const remaining=Number(b.daily_remaining_usd), price=Number(b.endpoint_costs_usd?.content)
  if(!Number.isFinite(remaining)||!Number.isFinite(price)||price<=0||price>0.01)
    fail(503,'Unable to confirm free download pricing.')
  return {remaining,price,reset:b.resets_at,reserve:0.05}
}
async function review(key,id){
  if(!/^W[0-9]{1,16}$/.test(id))fail(400,'Invalid work ID.')
  const {remaining,price,reserve}=await budget(key)
  if(remaining<price+reserve)fail(429,'Daily library download allowance reached.')
  const url=new URL('https://content.openalex.org/works/'+id+'.pdf')
  url.searchParams.set('api_key',key)
  let r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(40000)})
  if([301,302,303,307,308].includes(r.status)){
    const next=new URL(r.headers.get('location')||'',url)
    if(next.protocol!=='https:' || next.hostname===url.hostname || next.href.includes(key)
        || next.username || next.password || next.port || !/\.(?:amazonaws\.com|r2\.cloudflarestorage\.com|openalex\.org)$/.test(next.hostname))
      fail(502,'Unsupported provider redirect.')
    r=await fetch(next,{redirect:'error',signal:AbortSignal.timeout(40000)})
  }
  if(!r.ok)fail([404,429].includes(r.status)?r.status:502,'Provider declined the file request.')
  if(!/^application\/pdf\b/i.test(r.headers.get('content-type')||''))fail(422,'No PDF was returned.')
  const data=await readBounded(r)
  verifyPdf(data)
  return new Response(data,{headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="'+id+'.pdf"','Content-Security-Policy':"default-src 'none'; sandbox"}})
}
async function publish(request,bucket){
  const raw=request.headers.get('x-edition')||''
  if(!raw || raw.length>12000 || !/^[A-Za-z0-9_-]+$/.test(raw))fail(400,'Edition manifest required.')
  const w=book.parse(JSON.parse(Buffer.from(raw,'base64url').toString('utf8')))
  if(onHold(w.copy.sha256))fail(409,'This edition is on hold pending rights review.')
  if(request.headers.get('x-reviewed-sha256')!==w.copy.sha256)fail(422,'Missing review digest.')
  const bytes=await readBounded(request,w.copy.bytes)
  verifyPdf(bytes)
  const hash=sha(bytes)
  if(hash!==w.copy.sha256 || w.copy.bytes!==bytes.length)fail(422,'Digest or byte count mismatch.')
  const file=folder+hash+'.pdf', index=folder+'catalog.json'
  const existing=await bucket.get(index)
  const list=existing?await existing.json():[]
  const prior=list.find(item=>item.id===w.id||item.copy.sha256===hash)
  if(prior && (prior.id!==w.id||prior.copy.sha256!==hash))fail(409,'Duplicate file or conflicting source ID.')
  if(!await bucket.head(file)){
    await bucket.put(file,bytes,{sha256:hash,onlyIf:{etagDoesNotMatch:'*'}})
  }
  await verifyStored(await bucket.get(file),w.copy)
  if(!prior){
    list.push(w)
    const result=await bucket.put(index,JSON.stringify(list),{onlyIf:existing?{etagMatches:existing.etag}:{etagDoesNotMatch:'*'}})
    if(!result)fail(409,'Concurrent catalog change. Retry this edition.')
  }
  const confirmed=await (await bucket.get(index)).json()
  if(!confirmed.some(item=>item.id===w.id && item.copy.sha256===hash))fail(503,'Index verification failed.')
  invalidateEditions()
  return reply({id:w.id,sha256:hash,bytes:bytes.length,verified:true,added:!prior,count:confirmed.length})
}
let transferring=false
export async function acquisitions(request,env){
  try{
    const u=new URL(request.url)
    if(request.method!=='POST' || request.headers.get('origin')!==u.origin || request.headers.get('x-library')!=='acquisitions')
      fail(403,'Request blocked.')
    const cookie=request.headers.get('cookie')||''
    const auth=await session(cookie.split(/;\s*/).find(v=>v.startsWith('__Host-desk='))?.slice(12)||'')
    if(!auth)fail(401,'Sign in to continue.')
    if(!auth.user.admin)fail(403,'Administrator access required.')
    await limit('acquisitions:'+auth.id,30,60000,true)
    const action=u.searchParams.get('action')
    if(action==='allowance')return reply(await budget(env.OPENALEX_API_KEY))
    if(action!=='review' && !(action==='publish' && request.headers.get('content-type')==='application/pdf'))
      fail(400,'Unknown operation.')
    if(transferring)fail(409,'Another edition is being processed. Retry after it finishes.')
    transferring=true
    try {
      if(action==='review')return await review(env.OPENALEX_API_KEY,u.searchParams.get('id')||'')
      return await publish(request,env.BOOKS)
    }finally{transferring=false}
  }catch(error){
    if(error instanceof Problem)return reply({error:error.message},error.code)
    if(error instanceof z.ZodError || error instanceof SyntaxError)return reply({error:'Invalid edition metadata.'},400)
    return reply({error:'Acquisition interrupted. No successful publishing receipt.'},503)
  }
}
