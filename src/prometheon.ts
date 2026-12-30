// No hosted AI, automatic downloads, or background connections.
import type {Excerpt} from './model'
import {requestSignal} from './requestSignal.js'
export type Family = 'proof' | 'core'
export const proofCard = 'https://huggingface.co/Prometheon-SI/prometheon-proof-001'
const releases = {
  proof:{name:'prometheon-proof-001', port:11436},
  core:{name:'prometheon-3b', port:11437},
}
const published = new Set([
 '284ed2b5070e6b985940334755f8930a854e70a18505f6ea6172c79ae51e6adf',
 '5400177dab8cd33c0bbd7dedd371cb1946bcb5213589fcac264c3b17acf7be32',
])
export type Release = {
  digest:string
  parameters:number
  context:number
  trained_tokens:number
  version:string
  name:string
}
async function call(family:Family, signal?:AbortSignal, payload?:object) {
  const timeout=AbortSignal.timeout(payload ? 300000 : 5000)
  const url='http://127.0.0.1:'+releases[family].port+'/api/'+(payload?'generate':'tags')
  const response=await fetch(url,{
    method:payload?'POST':'GET', credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
    signal:requestSignal(signal,timeout),cache:'no-store',
    headers:payload?{'Content-Type':'application/json'}:undefined,
    body:payload?JSON.stringify(payload):undefined,
  }).catch(()=>{
    signal?.throwIfAborted()
    throw new Error(timeout.aborted?'Local model timed out. Try a shorter passage.':'Start the selected local server and allow the browser to connect to it.')
  })
  if(response.status===413) throw new Error('Shorten the passage or remove a source to fit the context window.')
  if(!response.ok) throw new Error('Local service unavailable. Check the running model.')
  return response.json().catch(()=>{throw new Error('Invalid response from the local service.')})
}

export async function identify(family:Family,signal?:AbortSignal):Promise<Release>{
  const data=await call(family,signal)
  const item=Array.isArray(data?.models)&&data.models.length===1?data.models[0]:null
  if(!item || item.name!==releases[family].name || item.remote_host || item.remote_model ||
     typeof item.digest!=='string'||!/^[a-f0-9]{64}$/.test(item.digest)||
     ![item.parameters,item.context,item.trained_tokens].every(v=>Number.isSafeInteger(v)&&v>0) ||
     (family==='proof'?(!published.has(item.digest)||item.parameters!==336128000||item.context!==1024||item.trained_tokens!==1199996928):
      (item.parameters<2500000000||item.parameters>=3500000000||item.context<256||item.context>1048576||
       typeof item.version!=='string'||!item.version.trim()||item.version.length>100))){
    throw new Error('The local service did not report a matching Prometheon release.')
  }
  return {name:item.name,digest:item.digest,version:family==='proof'?'Proof 001':item.version,
          parameters:item.parameters,context:item.context,trained_tokens:item.trained_tokens}
}

export function compose(prompt:string, passages:Excerpt[]) {
  const clean=(value:string)=>value.trim().replaceAll('<|','‹|').replaceAll('|>','|›')
  if(!prompt.trim())throw new Error('Enter a text prompt.')
  if(!passages.length)return clean(prompt)
  const body=passages.map(({title,text},i)=>'['+(i+1)+'] '+clean(title)+'\n'+clean(text)).join('\n\n')
  return body+'\n\n'+clean(prompt)
}

export async function complete(family:Family,release:Release,prompt:string,signal:AbortSignal){
  if(!prompt.trim()||new TextEncoder().encode(prompt).length>24000)throw new Error('Use a shorter, nonempty prompt.')
  const current=await identify(family,signal)
  if(current.digest!==release.digest || current.name!==release.name || current.version!==release.version)
    throw new Error('The local model changed. Check the connection again before continuing.')
  const answer=await call(family,signal,{model:current.name,prompt,max_tokens:128,
    digest:current.digest})
  if(answer?.model!==current.name || answer.digest!==current.digest ||
    typeof answer.response!=='string'||!answer.response.trim()||answer.error) throw new Error('No usable completion was returned.')
  return answer.response
}
