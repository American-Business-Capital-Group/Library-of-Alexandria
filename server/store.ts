import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto'
import {get,put,list,BlobPreconditionFailedError} from '@vercel/blob'
import type {DatabaseSync} from 'node:sqlite'

type Row={body:string;version:string}
export class Conflict extends Error {}
let database:Promise<DatabaseSync> | undefined
const cloud=!!process.env.VERCEL || !!process.env.BLOB_READ_WRITE_TOKEN
function db(){
 return database??=import('node:sqlite').then(({DatabaseSync})=>{
   const db=new DatabaseSync(process.env.LIBRARY_DB||'.private/desk.sqlite')
   db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, body TEXT NOT NULL, version TEXT NOT NULL)')
   return db
 })
}
function key(context:string){
 const k=process.env.LIBRARY_KEY
 if(!k||k.length<40)throw new Error('Missing encryption key')
 return createHmac('sha256',k).update(context).digest()
}
export const opaque=(value:string)=>createHmac('sha256',key('ids-v1')).update(value).digest('hex')
function encrypt(path:string, data:unknown){
 const iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key('records-v1'),iv)
 cipher.setAAD(Buffer.from(path))
 const dataBytes=Buffer.concat([cipher.update(JSON.stringify(data)),cipher.final()])
 return Buffer.concat([iv,cipher.getAuthTag(),dataBytes]).toString('base64')
}
function decrypt<T>(path:string,body:string):T{
 const b=Buffer.from(body,'base64'),decipher=createDecipheriv('aes-256-gcm',key('records-v1'),b.subarray(0,12))
 decipher.setAAD(Buffer.from(path));decipher.setAuthTag(b.subarray(12,28))
 return JSON.parse(Buffer.concat([decipher.update(b.subarray(28)),decipher.final()]).toString())
}
export async function read<T>(path:string):Promise<{value:T;version:string}|undefined>{
 let record:Row|undefined
 if(cloud){
   const result=await get(path,{access:'private',useCache:false})
   if(result?.statusCode===200)record={body:await new Response(result.stream).text(),version:result.blob.etag}
 }else record=(await db()).prepare('SELECT body,version FROM records WHERE id=?').get(path) as Row|undefined
 return record&&{value:decrypt<T>(path,record.body),version:record.version}
}
export async function write(path:string,value:unknown,version?:string,ttlDays?:number){
 const body=encrypt(path,value)
 if(cloud){
  try{
   await put(path,body,{access:'private',addRandomSuffix:false,contentType:'application/octet-stream',...(version?{ifMatch:version}:{}),...(ttlDays?{ttlDays}:{})})
  }catch(e){
   if(e instanceof BlobPreconditionFailedError || (e instanceof Error && /already exists/i.test(e.message)))throw new Conflict()
   throw e
  }
 }else{
   const d=await db(),v=randomBytes(12).toString('hex')
   const r=version?d.prepare('UPDATE records SET body=?, version=? WHERE id=? AND version=?').run(body,v,path,version):
    d.prepare('INSERT OR IGNORE INTO records VALUES(?,?,?)').run(path,body,v)
   if(!r.changes)throw new Conflict()
 }
}
export async function quoteKeys(cursor?:string){
 if(cloud){
   const page=await list({prefix:'quotes/',limit:25,cursor})
   return {paths:page.blobs.map(b=>b.pathname),cursor:page.cursor}
 }
 const rows=(await db()).prepare("SELECT id FROM records WHERE id LIKE 'quotes/%' AND id>? ORDER BY id LIMIT 26").all(cursor||'')
 const paths=rows.slice(0,25).map(r=>String(r.id))
 return {paths,cursor:rows.length>25?paths.at(-1):undefined}
}
