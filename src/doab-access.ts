import type {Work} from './types.js'
import {lookup, plain, type Row} from './query.js'
import {chapterOnly} from '../server/doab-chapters.js'

export const chapterNotice='This directory record links to individual chapters. Open the source to browse them.'
export const directoryUrl=(handle:string)=>'https://directory.doabooks.org/handle/20.500.12854/'+handle

function linkedHandle(url:unknown) {
  if(typeof url!=='string' || !/^https?:\/\/directory\.doabooks\.org\//i.test(url))return
  const key=lookup(url,false)
  if(key.type==='doab')return key.value
}

// Some legacy repository IDs are unrelated to the current directory handle.
// Accept an exact OAI identifier or a directory link, never a numeric suffix.
export function locationHandle(location:Row) {
  return plain(location.id).match(/^pmh:oai:(?:directory\.)?doabooks\.org:20\.500\.12854\/(\d+(?:\.\d+)*)$/)?.[1]
    ?? linkedHandle(location.landing_page_url)
}

// Limit this rule to the directory record selected by the reader. Another
// publisher may offer a complete edition under the very same DOI.
export function directoryAccess(work:Work, selected?:string):Work {
  if(work.kind!=='nonfiction' || !['Directory of Open Access Books','OpenAlex'].includes(work.source))return work
  const handle=selected ?? linkedHandle(work.url)
  if(!handle)return work
  // Older saved directory records have DOI-based keys. Keep their keys and
  // other identifiers while making the directory number searchable too.
  const code='DOAB:'+handle
  const ids=work.identifiers ?? []
  if(work.source==='Directory of Open Access Books' && !work.id.startsWith('doab:') && ids.length<40 && !ids.includes(code)){
    work={...work,identifiers:[...ids,code]}
  }
  if(!chapterOnly.has(handle))return work
  return {...work,url:directoryUrl(handle),open:false,pdf:undefined,description:chapterNotice}
}
