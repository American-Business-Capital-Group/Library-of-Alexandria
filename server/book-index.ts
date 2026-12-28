import type {Work, Results} from '../src/types.js'
import {plain, digitYear, language, type Query} from '../src/query.js'
import {catalogObject} from './catalog-db.js'

export type ReadObject=typeof catalogObject
type Volume={id:string;count:number}
type Registry={count:number;volumes:Volume[];version:string;complete:boolean}
type Block=[string,string,number,number]
type Manifest={version:string;count:number;size:number;chunks:Block[]}
type Book=[string,string,number|null,boolean,string|null]
const decoder=new TextDecoder()
const edition='2026-10-14'
const pageSize=16

async function readBlock(read:ReadObject,id:string,block:Block):Promise<Book[]> {
  const [,file,offset,length]=block
  if(!/^\d{5}\.bin$/.test(file) || !Number.isSafeInteger(offset) || offset<0 ||
      !Number.isSafeInteger(length) || length<1 || length>2000000) throw Error('Invalid catalog block')
  const bytes=await read(id+'/'+file,offset,length)
  if(!bytes || bytes.byteLength!==length) throw Error('Missing catalog block')
  const decompressed=new Response(new Uint8Array(bytes)).body!.pipeThrough(new DecompressionStream('gzip'))
  return await new Response(decompressed).json() as Book[]
}

function asWork([id,title,year,open,lang]:Book):Work {
  if(!/^W\d+$/.test(id)) throw Error('Invalid catalog identifier')
  return {id:'oa:'+id,title:plain(title,1000)||'Untitled record · '+id,year:digitYear(year),
    source:'OpenAlex',kind:'nonfiction',authors:[],subjects:[],identifiers:[id],language:language(lang),
    open:open===true,url:'https://openalex.org/'+id}
}

// Publishing the registry is the last operation of each verified upload.
// Page through the entire edition using at most two range reads per page.
// Do not collapse editions, identically titled works, or untitled entries.
export async function bookIndex(i:Query,read:ReadObject=catalogObject):Promise<Results|undefined>{
  if(i.source!=='OpenAlex' || i.kind!=='nonfiction' || i.suggest || i.q || i.open || i.pdf ||
      i.language || i.yearFrom || i.yearTo || i.publisher || i.subject || i.author ||
      (i.sort && i.sort!=='relevance')) return
  const raw=await read('registry.json')
  if(!raw) return
  const registry:Registry=JSON.parse(decoder.decode(raw))
  const {volumes,count,version}=registry
  if(version!==edition || !Array.isArray(volumes) || !Number.isSafeInteger(count) || count<=0 ||
      volumes.reduce((n,v)=>n+v.count,0)!==count) throw Error('Incomplete index')
  const start=(i.page-1)*pageSize,end=Math.min(count,start+pageSize)
  const items:Work[]=[]
  let base=0
  for(const {id,count:total} of volumes) {
    if(base>=end) break
    if(start<base+total){
      if(!/^[0-9]{4}$/.test(id) || !Number.isSafeInteger(total) || total<=0) throw Error('Bad volume')
      const bytes=await read(id+'/manifest.json')
      if(!bytes) throw Error('Missing manifest')
      const m:Manifest=JSON.parse(decoder.decode(bytes))
      if(m.version!==edition || m.size!==1024 || m.count!==total || m.chunks.length!==Math.ceil(total/m.size))
        throw Error('Invalid manifest')
      const from=Math.max(0,start-base),to=Math.min(total,end-base)
      for(let n=Math.floor(from/m.size);n*m.size<to;n++){
        const block=await readBlock(read,id,m.chunks[n])
        if(block.length!==Math.min(total-n*m.size,m.size)) throw Error('Wrong block size')
        items.push(...block.slice(Math.max(0,from-n*m.size),to-n*m.size).map(asWork))
      }
    }
    base+=total
  }
  return {items,sourceTotal:count,more:end<count,warnings:[],
    archive:{version,complete:registry.complete===true}}
}

export async function indexSummary() {
  const bytes=await catalogObject('registry.json')
  if(!bytes)return
  const index:Registry=JSON.parse(decoder.decode(bytes))
  if(index.version===edition && Number.isSafeInteger(index.count))
    return {count:index.count,complete:index.complete,version:index.version}
}
