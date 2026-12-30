import type {Work, Results} from '../src/types.js'
import {plain, digitYear, language, norm, titleIndex, type Query} from '../src/query.js'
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

function invalid(){
  throw Error('Invalid title cursor')
}

async function manifest(read:ReadObject,{id,count}:Volume){
  if(!/^\d{4}$/.test(id) || !Number.isSafeInteger(count) || count<=0) throw Error('Bad volume')
  const bytes=await read(id+'/manifest.json')
  if(!bytes) throw Error('Missing manifest')
  const m:Manifest=JSON.parse(decoder.decode(bytes))
  if(m.version!==edition || m.size!==1024 || m.count!==count || m.chunks.length!==Math.ceil(count/m.size))
    throw Error('Invalid manifest')
  return m
}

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

// The packer sorts UTF-8 bytes. Compare scalar values rather than UTF-16
// code units so supplementary characters keep their position in the index.
function before(a:string,b:string){
  for(let n=0;n<a.length && n<b.length;){
    const x=a.codePointAt(n)!,y=b.codePointAt(n)!
    if(x!==y)return x<y
    n+=x>65535?2:1
  }
  return a.length<b.length
}
function lowerBound(n:number,key:(i:number)=>string,term:string){
  let lo=0,hi=n
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2)
    if(before(key(mid),term))lo=mid+1
    else hi=mid
  }
  return lo
}

// Each volume is independently sorted by normalized title. The preceding
// block can contain the first match, even if the next block starts on an
// exact match. Only a boundary crossing can require a second block.
async function titleRows(read:ReadObject,volume:Volume,term:string,start:number,take:number){
  const m=await manifest(read,volume)
  const at=lowerBound(m.chunks.length,j=>m.chunks[j][0],term)
  const first=Math.max(0,at-1,Math.floor(start/m.size))
  const rows:{work:Work;offset:number}[]=[]
  for(let j=first;j<m.chunks.length && j<=first+1;j++){
    const chunk=m.chunks[j]
    if(!before(chunk[0],term) && !chunk[0].startsWith(term))break
    const block=await readBlock(read,volume.id,chunk)
    const base=m.size*j
    if(block.length!==Math.min(m.count-base,m.size))throw Error('Wrong block size')
    const key=(n:number)=>norm(block[n][1]||'')
    const from=Math.max(start-base,lowerBound(block.length,key,term))
    for(let k=from;k<block.length;k++){
      if(!key(k).startsWith(term))return rows
      rows.push({work:asWork(block[k]),offset:base+k})
      if(rows.length===take)return rows
    }
  }
  return rows
}

// Each request checks at most ten volumes. The browser follows "scan"
// within a page. Only a confirmed extra hit creates a user-facing Next page.
async function prefixPage(i:Query,read:ReadObject,registry:Registry):Promise<Results>{
  const term=norm(i.q),{count,volumes,version,complete}=registry
  const archive={version,complete:complete===true}
  const items:Work[]=[]
  if(!term || term.length>512)return {archive,items,more:false,warnings:['Enter the first letters or numbers of a title.']}
  const token=i.cursors?.title
  let volume=0,offset=0,remaining=i.suggest?7:pageSize
  if(token){
    const cursor=JSON.parse(token)
    if(!Array.isArray(cursor) || cursor.length!==6 || i.suggest)invalid()
    const [size,page,prefix,v,pos,left]=cursor
    if(size!==count || page!==i.page || prefix!==term || ![v,pos,left].every(Number.isSafeInteger) ||
      v<0 || v>=volumes.length || pos<0 || pos>=volumes[v].count || left<0 || left>pageSize)invalid()
    volume=v;offset=pos;remaining=left
  }else if(i.page!==1)invalid()
  const end=Math.min(volume+(i.suggest?2:10),volumes.length)
  const page={archive,items,more:false,warnings:[]}
  while(volume<end){
    // Try one volume first for common prefixes, then up to three at a time.
    const width=volume===0 || offset>0?1:3
    const group=volumes.slice(volume,Math.min(end,volume+width))
    const blocks=await Promise.all(group.map((v,j)=>titleRows(read,v,term,j===0?offset:0,remaining+1)))
    for(const block of blocks){
      for(const row of block){
        if(remaining===0){
          const title=JSON.stringify([count,i.page+1,term,volume,row.offset,pageSize])
          return {...page,more:true,next:{title}}
        }
        items.push(row.work)
        remaining--
        if(i.suggest && !remaining)return page
      }
      volume++
      offset=0
    }
  }
  if(!i.suggest && volume<volumes.length)
    return {...page,scan:JSON.stringify([count,i.page,term,volume,0,remaining])}
  return page
}

// Publishing the registry is the last operation of each verified upload.
// Page through the entire edition using at most two range reads per page.
// Do not collapse editions, identically titled works, or untitled entries.
export async function bookIndex(i:Query,read:ReadObject=catalogObject):Promise<Results|undefined>{
  const titles=i.source===titleIndex
  const filtered=i.open || i.pdf || i.language || i.yearFrom || i.yearTo || i.publisher ||
    i.subject || i.author || (i.sort && i.sort!=='relevance')
  if(titles){
    if(filtered || (i.kind && i.kind!=='nonfiction'))
      return {items:[],more:false,warnings:['Choose OpenAlex for live searches with filters.']}
  }else if(i.source!=='OpenAlex' || i.kind!=='nonfiction' || i.suggest || i.q || filtered)return
  const raw=await read('registry.json')
  if(!raw) {
    if(titles)throw Error('No installed edition')
    return
  }
  const registry:Registry=JSON.parse(decoder.decode(raw))
  const {volumes,count,version}=registry
  if(version!==edition || !Array.isArray(volumes) || !Number.isSafeInteger(count) || count<=0 ||
      volumes.reduce((n,v)=>n+v.count,0)!==count) throw Error('Incomplete index')
  if(titles && (i.q || i.suggest))return prefixPage(i,read,registry)
  const start=(i.page-1)*pageSize,end=Math.min(count,start+pageSize)
  const items:Work[]=[]
  let base=0
  for(const {id,count:total} of volumes) {
    if(base>=end) break
    if(start<base+total){
      const m=await manifest(read,{id,count:total})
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
