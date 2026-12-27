import {randomBytes, scrypt, timingSafeEqual} from 'node:crypto'
import {z} from 'zod'
import {opaque,read,write,Conflict} from './store.js'
import type {User} from '../src/types.js'

export const text=(max=100)=>z.string().trim().min(1).max(max)
export const email=z.string().trim().toLowerCase().email().max(254)
export const phone=text(32).regex(/^\+?[\d .()-]+$/).refine(v=>{const n=v.replace(/\D/g,'').length;return n>=7&&n<=15})
export const identity=z.object({firstName:text(),lastName:text(),email,phone,city:text(),state:z.string().trim().max(100).default(''),country:text()})
const password=z.string().min(12).max(128)
export const profile=identity.extend({password}).strict()
export const login=z.object({email,password}).strict()
export class Problem extends Error {constructor(public code:number,message:string){super(message)}}
export const denied=()=>new Problem(401,'Sign in to continue.')
export type Account={user:User;hash:string;sessions:{digest:string;expires:number}[]}
const secret=()=>randomBytes(32).toString('hex')
const derive=(p:string,s:string)=>new Promise<Buffer>((ok,fail)=>scrypt(p,s,64,{N:131072,r:8,p:1,maxmem:160*1024*1024},(e,v)=>e?fail(e):ok(v)))
export async function hash(p:string){
 const salt=secret()
 return salt+'.'+(await derive(p,salt)).toString('hex')
}
export async function verify(p:string,h:string){
 const [salt,k]=h.split('.')
 const computed=await derive(p,salt||secret())
 return !!k&&k.length===128&&timingSafeEqual(Buffer.from(k,'hex'),computed)
}
export function owner(){
 const seed=process.env.LIBRARY_ADMIN
 if(!seed){
   if(process.env.VERCEL)throw new Error('Owner not provisioned')
   return
 }
 const {hash,...fields}=identity.extend({hash:z.string().regex(/^[a-f0-9]{64}\.[a-f0-9]{128}$/)}).parse(JSON.parse(seed))
 return {user:{...fields,admin:true},hash,sessions:[]} as Account
}
export async function authenticate(action:string,data:unknown){
 const creds=login.parse(action==='register'?login.strip().parse(data):data)
 const id=opaque('account:'+creds.email), path='accounts/'+id,admin=owner()
 const existing=await read<Account>(path)
 let account:Account
 if(action==='register'){
   const {password,...details}=profile.parse(data)
   if(existing||admin?.user.email===details.email)throw new Problem(409,'This email cannot be registered. Try signing in.')
   account={user:{...details,admin:false},hash:await hash(password),sessions:[]}
 }else{
   const found=existing?.value??(admin?.user.email===creds.email?admin:undefined)
   if(!await verify(creds.password,found?.hash??'')||!found)throw new Problem(401,'The email or password is incorrect.')
   account=found
 }
 const raw=secret()
 account.sessions=[...account.sessions.filter(s=>s.expires>Date.now()).slice(-4),{digest:opaque(raw),expires:Date.now()+43200000}]
 await write(path,account,existing?.version)
 return {token:id+'.'+raw,user:account.user,id}
}
export async function session(token:string){
 if(!/^[a-f0-9]{64}\.[a-f0-9]{64}$/.test(token))return
 const [id,raw]=token.split('.'),path='accounts/'+id
 const row=await read<Account>(path),digest=opaque(raw)
 if(!row||!row.value.sessions.some(s=>s.expires>Date.now()&&s.digest===digest))return
 return {id,user:row.value.user,async revoke(){
   row.value.sessions=row.value.sessions.filter(s=>s.digest!==digest)
   await write(path,row.value,row.version)
 },async change(data:unknown){
   const fields=z.object({current:password,next:password}).parse(data)
   if(!await verify(fields.current,row.value.hash))throw new Problem(400,'Check your current password.')
   if(fields.current===fields.next)throw new Problem(400,'Choose a different password.')
   row.value.hash=await hash(fields.next)
   row.value.sessions=row.value.sessions.filter(s=>s.digest===digest)
   await write(path,row.value,row.version)
 }}
}
const counts=new Map<string,number>()
export async function limit(resource:string,max:number,period:number,durable=false){
 const key=opaque(resource+':'+Math.floor(Date.now()/period))
 if(counts.size>10000)counts.clear()
 const n=(counts.get(key)||0)+1
 counts.set(key,n)
 const throttle=()=>new Problem(429,'Too many requests. Wait a few minutes and try again.')
 if(n>max)throw throttle()
 if(durable){
   const path='limits/'+key
   const current=await read<number>(path)
   if((current?.value||0)>=max)throw throttle()
   try{await write(path,(current?.value||0)+1,current?.version,1)}catch(e){if(e instanceof Conflict)throw throttle();throw e}
 }
}
