export async function api<T>(action:string,data:unknown={},signal?:AbortSignal):Promise<T>{
 const r=await fetch('/api/desk',{method:'POST',headers:{'Content-Type':'application/json','X-Library':'desk'},credentials:'same-origin',cache:'no-store',body:JSON.stringify({action,data}),signal})
 const value=await r.json().catch(()=>({error:'The server is unavailable. Please try again.'}))
 if(!r.ok||value.error){
   if(r.status===401 && action!=='login') window.dispatchEvent(new Event('expired'))
   throw new Error(value.error||'Please try again.')
 }
 return value
}
