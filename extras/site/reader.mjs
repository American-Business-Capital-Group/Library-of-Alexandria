import {byteRange,pdfByteLimit} from '../../server/pdf-limit.ts'
import {session} from '../../server/auth.ts'
import {editions} from '../../server/editions.ts'
import {bindings} from './store.mjs'

const headers={
  'Cache-Control':'private, no-store',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; object-src 'none'",
  'Cross-Origin-Resource-Policy':'same-origin',
  'Referrer-Policy':'no-referrer'
}
const fail=status=>new Response(null,{status,headers})
export async function reader(request,hash){
  if(!['GET','HEAD'].includes(request.method)) return fail(405)
  const cookie=request.headers.get('cookie')||''
  const token=cookie.split(/;\s*/).find(v=>v.startsWith('__Host-desk='))?.slice(12)||''
  if(!await session(token))return fail(401)
  const records=await editions()
  const work=Array.from(records.values()).find(w=>w.copy.sha256===hash)
  if(!work)return fail(404)
  const size=work.copy.bytes,etag='"'+hash+'"'
  if(size>pdfByteLimit)return fail(503)
  const common={...headers,'Content-Type':'application/pdf','Accept-Ranges':'bytes',
    'Content-Disposition':'inline; filename="Alexandria-'+hash.slice(0,16)+'.pdf"',
    'Content-Length':String(size),ETag:etag}
  if(request.method==='HEAD')return new Response(null,{headers:common})
  const range=request.headers.get('range')
  const validator=request.headers.get('if-range')
  let options={}
  if(range!==null && (!validator||validator===etag)){
    const part=byteRange(range,size)
    if(!part)return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+size}})
    const {start:offset,end}=part
    options={range:{offset,length:end-offset+1}}
    common['Content-Range']='bytes '+offset+'-'+end+'/'+size
    common['Content-Length']=String(end-offset+1)
  }
  const file=await bindings().BOOKS.get('openalex/2026-10-14/fulltext/'+hash+'.pdf',options)
  if(!file || file.size!==size)return fail(503)
  return new Response(file.body,{headers:common,status:options.range?206:200})
}
