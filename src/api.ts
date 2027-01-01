import type {Entry} from './types'

export class ShelfConflict extends Error {
 constructor(message:string,readonly entries:Entry[],readonly matchingIds?:string[]){super(message)}
}

export async function api<T>(action:string,data:unknown={},signal?:AbortSignal):Promise<T>{
 const r=await fetch('/api/desk',{method:'POST',headers:{'Content-Type':'application/json','X-Library':'desk'},credentials:'same-origin',cache:'no-store',body:JSON.stringify({action,data}),signal})
 const value=await r.json().catch(()=>({error:'The server is unavailable. Please try again.'}))
 if(!r.ok||value.error){
   if(r.status===401 && action!=='login') window.dispatchEvent(new Event('expired'))
   if(r.status===409 && (action==='save'||action==='remove') && Array.isArray(value.entries)){
     throw new ShelfConflict(value.error,value.entries,Array.isArray(value.matchingIds)?value.matchingIds:undefined)
   }
   throw new Error(value.error||'Please try again.')
 }
 return value
}
