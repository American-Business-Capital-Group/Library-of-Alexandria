import {z} from 'zod'
import {randomUUID} from 'node:crypto'
import {authenticate,session,limit,denied,Problem,text,email,phone} from './auth.js'
import {read,write,quoteKeys,Conflict} from './store.js'
import {coverage} from './coverage.js'
import {catalogForReader,editions,matchBook,withEditions} from './editions.js'
import {search} from './catalog.js'
import {pmcArticle} from '../src/paper.js'
import {titleIndex} from '../src/query.js'
import {textbookLink,textbookQuery,unknownTextbook} from '../src/textbook-links.js'
import {models,collections,type Quote,type Entry} from '../src/types.js'

const kind=z.enum(['nonfiction','textbook','paper'])
// Browser-enriched OpenAlex records need one local lookup per results page.
// Accept only bibliographic metadata, never a file reference or URL.
const matchKeys=z.array(z.object({
  openalex:z.string().regex(/^W\d{1,16}$/),title:text(1000),language:z.string().regex(/^[a-z]{2}$/).optional(),
  doi:z.string().max(350).optional(),isbn:z.string().regex(/^(?:97[89]\d{10}|\d{9}[\dX])$/).optional()
}).strict()).min(1).max(16)
const opt=z.string().trim().max(80).optional()
const year=z.number().int().min(1).max(9999).optional()
const cursor=z.string().min(1).max(2048).optional()
const query=z.object({cursors:z.object({books:cursor,papers:cursor,arxiv:cursor,pmc:cursor,title:cursor}).optional(),q:z.string().trim().max(4096).default(''),direct:z.boolean().optional(),kind:kind.optional(),source:opt,language:opt,author:opt,publisher:opt,subject:opt,yearFrom:year,yearTo:year,open:z.boolean().optional(),pdf:z.boolean().optional(),page:z.number().int().min(1).max(4000000).optional(),suggest:z.boolean().optional(),sort:z.enum(['newest','oldest','title','relevance']).optional()})
  .refine(i=>i.q.length<=160 || (i.source!==titleIndex && !!textbookLink(i.q)))
const link=z.string().max(4096).url().regex(/^https:\/\//i)
const book=z.object({id:text(256),title:text(1000),kind,authors:z.array(text(450)).max(60),source:text(),url:link,open:z.boolean(),pdf:link.optional(),pmcUrl:link.optional(),cover:link.optional(),year:z.number().int().optional(),language:opt,subjects:z.array(text(400)).max(80),publisher:z.string().max(1000).optional(),isbn:opt,doi:z.string().max(350).optional(),identifiers:z.array(text(500)).max(40).optional(),description:z.string().max(6000).optional()})
  .refine(w=>!w.pmcUrl || pmcArticle(w)===w.pmcUrl)
const entry=z.object({work:book,notes:z.string().max(10000),status:z.enum(['Reading','Want to read','Finished']),savedAt:z.string().datetime()})
const shelfEdit=z.object({member:email.optional(),revision:z.union([z.literal('initial'),z.uuid()]).optional()})
// Existing shelves need no migration. Only a successful write creates a new
// revision. The absence of a revision in a request means "add if absent".
const revisionOf=(item?:Entry)=>item ? item.revision??'initial' : undefined
const shelfView=(items:Entry[])=>withEditions(items.map(item=>({...item,revision:revisionOf(item)})))
const quote=z.object({firstName:text(),lastName:text(),phone,email,company:text(200),address:text(500),website:link.or(z.literal('')),ein:z.string().regex(/^\d{2}-?\d{7}$/),model:z.enum(models),works:z.enum(collections),tokens:z.string().regex(/^[1-9]\d{0,20}$/),notes:z.string().max(4000)})
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}
export async function desk(req:Request,ip:string){
 let cookie=''
 const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{...headers,...(cookie?{'Set-Cookie':cookie}:{})}})
 try{
  const url=new URL(req.url),secure=url.protocol==='https:'
  if(req.method!=='POST'||req.headers.get('x-library')!=='desk'||req.headers.get('content-type')?.split(';')[0]!=='application/json'||req.headers.get('origin')!==url.origin)throw new Problem(403,'Request blocked.')
  const name=secure?'__Host-desk':'desk'
  const set=(token:string)=>{cookie=name+'='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+(token?'43200':'0')+(secure?'; Secure':'')}
  const raw=await req.text()
  if(raw.length>80000)throw new Problem(413,'Please shorten your submission.')
  const {action,data}=z.object({action:text(32),data:z.unknown()}).parse(JSON.parse(raw))
  const shelf=async(id:string)=>shelfView((await read<Entry[]>('shelves/'+id))?.value||[])
  if(action==='register'||action==='login'){
   await limit('auth:'+ip,20,600000,true)
   if(action==='register')await limit('register:'+ip,5,3600000,true)
   const auth=await authenticate(action,data)
   set(auth.token)
   return json({user:auth.user,entries:await shelf(auth.id)})
  }
  const token=req.headers.get('cookie')?.split(/;\s*/).find(v=>v.startsWith(name+'='))?.slice(name.length+1)||''
  const auth=await session(token)
  if(action==='session')return json(auth?{user:auth.user,entries:await shelf(auth.id)}:{user:null,entries:[]})
  if(action==='logout'){await auth?.revoke();set('');return json({ok:true})}
  if(!auth)throw denied()
  const {id,user}=auth
  await limit('reader:'+id,120,60000)
  if(action==='coverage')return json(await coverage())
  if(action==='matchBooks'){
   const keys=matchKeys.parse(data)
   const records=await editions()
   return json(keys.map(key=>matchBook(key,records)??null))
  }
  if(action==='search'){
    const {direct,...params}=query.parse(data)
    const request=params.source===titleIndex ? params : textbookQuery(params)
    if(!request)return json({items:[],more:false,warnings:[unknownTextbook]})
    return json(await catalogForReader(request,direct,search))
  }
  if(action==='change'){
    await limit('change:'+id,5,600000,true)
    await auth.change(data)
    return json({ok:true})
  }
  if(action==='save'||action==='remove'){
   const {member,revision}=shelfEdit.parse(data)
   if(!member)throw new Problem(428,'Copy any unsaved notes, then reload this tab to update your bookshelf.')
   // Another tab may have switched the browser cookie to a different reader.
   // Never return that account's shelf to the stale page.
   if(member!==user.email)throw new Problem(409,'The signed-in account changed. Copy any unsaved notes, then sign in to your original account.')
   const next=action==='save'?entry.parse(data):undefined
   const target=next?.work.id??z.object({id:text(256)}).parse(data).id
   const path='shelves/'+id
   for(let attempt=0;attempt<2;attempt++){
    const row=await read<Entry[]>(path), current=row?.value||[]
    const saved=current.find(e=>e.work.id===target)
    if(revision!==revisionOf(saved)||(!next&&!saved)){
     return json({error:'This work changed elsewhere. Your bookshelf now shows the latest version.',entries:await shelfView(current)},409)
    }
    const items=current.filter(e=>e.work.id!==target)
    if(next)items.unshift({...next,revision:randomUUID()})
    if(Buffer.byteLength(JSON.stringify(items))>3000000)throw new Problem(413,'Your bookshelf is full. Export and remove older titles first.')
    // Resolve the proposed addition and this member's shelf from one active
    // manifest. Repeat on a concurrent write. Never retarget an edit or delete.
    const view=next && !saved && current.length ? await shelfView(items) : undefined
    if(view?.[0].work.copy){
     const digest=view[0].work.copy.sha256
     const entries=view.slice(1)
     const matchingIds=entries.filter(e=>e.work.copy?.sha256===digest).map(e=>e.work.id)
     if(matchingIds.length)return json({
      error:'This PDF is already on your bookshelf. Open the saved record to review your notes.',
      entries,matchingIds
     },409)
    }
    try{await write(path,items,row?.version)}
    catch(e){
     // A simultaneous edit to a different title can be safely merged once
     // we have read the shelf again and rechecked the original revision.
     if(e instanceof Conflict&&!attempt)continue
     throw e
    }
    return json({entries:view??await shelfView(items)})
   }
  }
  if(action==='quote'){
   const details=quote.parse(data)
   await limit('quote:'+id,5,3600000,true)
   const ticket={...details,id:String(9999999999999-Date.now())+'-'+randomUUID(),created:new Date().toISOString(),status:'New'}
   await write('quotes/'+ticket.id,{...ticket,submittedBy:user.email})
   return json({id:ticket.id})
  }
  if(!user.admin)throw new Problem(403,'Administrator access required.')
  if(action==='inbox'){
   const {paths,cursor}=await quoteKeys(z.object({cursor:z.string().max(4096).optional()}).parse(data).cursor)
   const quotes=await Promise.all(paths.map(async path=>(await read<Quote>(path))?.value))
   return json({quotes:quotes.filter(Boolean),cursor})
  }
  if(action==='status'){
   const {id,status}=z.object({id:z.string().regex(/^\d{13}-[a-f0-9-]{36}$/),status:z.enum(['New','Reviewing','Closed'])}).parse(data)
   const path='quotes/'+id, row=await read<Quote>(path)
   if(!row)throw new Problem(404,'Request unavailable.')
   await write(path,{...row.value,status},row.version)
   return json({ok:true})
  }
  throw new Problem(404,'Unknown operation.')
 }catch(e){
  if(e instanceof Problem)return json({error:e.message},e.code)
  if(e instanceof Conflict)return json({error:'That record just changed. Refresh and try again.'},409)
  if(e instanceof z.ZodError)return json({error:'Check the '+(e.issues[0]?.path.join(' ')||'submitted')+' field.'},400)
  if(e instanceof SyntaxError)return json({error:'Invalid request.'},400)
  console.error('Desk operation failed',e instanceof Error?e.name:'unknown')
  return json({error:'The library service is unavailable. Please try again.'},503)
 }
}
