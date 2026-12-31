import {isbnData} from './doab-isbn-data.js'

// This is an edition index. Keep the handle as text, including any suffix.
// Nothing here assigns a full-text copy or replaces a publisher's book ID.
let byHandle:Map<string,string[]>|undefined
function index(){
  if(byHandle)return byHandle
  const table=new Map<string,string[]>()
  for(const row of isbnData.trim().split('\n')){
    const [handle,numbers]=row.split('\t')
    table.set(handle,numbers.split(' '))
  }
  return byHandle=table
}

export function extraIsbns(handle:string):readonly string[]{
  return index().get(handle)??[]
}

export function isbnHandles(terms:readonly string[],suggest=false){
  const handles:string[]=[]
  if(!terms.length)return handles
  for(const [handle,numbers] of index()){
    for(const code of numbers){
      if(terms.includes(code) || (suggest && code.startsWith(terms[0]))){
        handles.push(handle)
        break
      }
    }
  }
  return handles
}
