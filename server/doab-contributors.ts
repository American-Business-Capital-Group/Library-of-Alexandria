// Only the server imports this supplementary index. The existing directory
// table retains its KBART primary credit. Names never enter a schema migration.
import {contributorData} from './doab-contributor-data.js'
import {norm} from '../src/query.js'

const offsets=new Map<string,number>()
let folded:string|undefined

// Store offsets, not thousands of expanded arrays. Unpack only the handful
// of records on the current page. Dotted edition IDs remain literal strings.
function additional(handle:string) {
  if(!offsets.size){
    for(let start=0;start<contributorData.length;){
      const tab=contributorData.indexOf('\t',start)
      const end=contributorData.indexOf('\n',start)
      if(tab<=start || end<=tab)throw Error('Invalid DOAB contributor index')
      offsets.set(contributorData.slice(start,tab),tab+1)
      start=end+1
    }
  }
  const offset=offsets.get(handle)
  if(offset===undefined)return
  return contributorData.slice(offset,contributorData.indexOf('\n',offset)).split('\t')
}

export function directoryContributors(handle:string,primary:string){
  const extra=additional(handle)
  if(!extra)return {}
  const authors=extra[0].split(';').filter(Boolean)
  const editors=extra[1].split(';').filter(Boolean)
  const editor=primary.endsWith(' (ed.)')
  const name=(editor?primary.slice(0,-6):primary).trim()
  if(name)(editor?editors:authors).unshift(name)
  return {contributors:{authors:[...new Set(authors)],editors:[...new Set(editors)]}}
}

function searchText(){
  // Keep delimiters between names and retain the exact handle in front.
  // Every searchable word has a leading space, including a name's first word.
  const lines:string[]=[]
  for(const line of contributorData.trimEnd().split('\n')){
    const tab=line.indexOf('\t')
    const names=line.slice(tab+1).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
      .replace(/[^\p{L}\p{N};\t]+/gu,' ').replace(/[;\t]/g,'; ')
    lines.push(line.slice(0,tab)+'; '+names+';')
  }
  return lines.join('\n')
}

export function contributorHandles(value:string):string[]{
  const terms=norm(value).split(' ').filter(Boolean).sort((a,b)=>b.length-a.length)
  if(!terms.length)return []
  const data=folded??=searchText()
  const first=' '+terms[0]
  const others=terms.slice(1).map(t=>' '+t)
  const out:string[]=[]
  // Prefixes follow the FTS convention. All parts of the supplied name
  // must match the same person. A row contributes at most once.
  for(let from=0;;){
    const hit=data.indexOf(first,from)
    if(hit===-1)break
    if(others.length){
      const end=data.indexOf(';',hit)
      const name=data.slice(data.lastIndexOf(';',hit),end)
      if(!others.every(part=>name.includes(part))){from=end+1;continue}
    }
    const start=data.lastIndexOf('\n',hit)+1
    out.push(data.slice(start,data.indexOf(';',start)))
    const end=data.indexOf('\n',hit)
    if(end===-1)break
    from=end+1
  }
  return out
}
