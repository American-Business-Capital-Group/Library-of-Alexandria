import type {Work} from './types.js'
import {directoryLinks} from './doab-doi-data.js'

// Search keys only. Never substitute these for the catalog DOI when matching
// files, choosing access rights, assigning bookmarks or deduplicating sources.
type Supplement = {primary:string, value:string, digest?:string}
const byHandle = new Map<string,Supplement>(directoryLinks.map(([handle,value])=>[handle,{primary:'',value}]))

// Publisher imprints read in the complete, verified editions. The directory
// records an OAPEN DOI for one and includes a final period for the other.
// Punctuation in other DOIs remains significant, even at the end.
byHandle.set('27605',{primary:'10.26530/oapen_603356',value:'10.17169/langsci.b89.100',
  digest:'6099953150884e049b8c9e1b04fcfbece7ed8017cdc1767f67bfacd2f20d7c02'})
byHandle.set('174275',{primary:'10.38107/072.',value:'10.38107/072',
  digest:'5b0902caed4a503ac050314bca49c4338aa0251b508497d0e19814f6ee806239'})

export function additionalDoi(work:Work) {
  if(work.source!=='Directory of Open Access Books' || work.kind!=='nonfiction' || !work.id.startsWith('doab:'))return
  const handle=work.id.slice(5)
  const item=byHandle.get(handle)
  if(!item || (work.doi||'').toLowerCase()!==item.primary)return
  if(work.copy && item.digest) {
    if(work.copy.sha256!==item.digest)return
  } else if(work.url!=='https://directory.doabooks.org/handle/20.500.12854/'+handle)return
  return item.value
}

// An exact value outranks a prefix, including for two IDs on the same work.
export function matchingDoi(work:Work, value:string, suggest=false) {
  const primary=work.doi?.toLowerCase()
  if(primary===value)return work.doi
  const extra=additionalDoi(work)
  if(extra===value || (suggest && extra?.startsWith(value)))return extra
  if(suggest && primary?.startsWith(value))return work.doi
}

export function directoryDoiMatches(value:string,suggest=false) {
  const matches:{handle:string,primary:string}[]=[]
  for(const [handle,item] of byHandle){
    if(suggest?item.value.startsWith(value):item.value===value)matches.push({handle,primary:item.primary})
  }
  return matches
}
