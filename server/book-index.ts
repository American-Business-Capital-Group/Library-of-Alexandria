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
function boundary(n:number,skip:(i:number)=>boolean){
  let lo=0,hi=n
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2)
    if(skip(mid))lo=mid+1
    else hi=mid
  }
  return lo
}

// The same two boundaries work on manifest keys and on titles within a block.
function span(n:number,key:(index:number)=>string,term:string){
  const first=boundary(n,j=>before(key(j),term))
  const end=first+boundary(n-first,j=>key(first+j).startsWith(term))
  return {first,end}
}
type Candidate={volume:number;id:string;m:Manifest;index:number;start:number}
function eligible(book:Book,i:Query){
  if(i.open && book[3]!==true)return false
  if(i.language && language(book[4])!==i.language)return false
  if(i.yearFrom || i.yearTo){
    const year=digitYear(book[2])
    if(!year || (i.yearFrom && year<i.yearFrom) || (i.yearTo && year>i.yearTo))return false
  }
  return true
}

async function titleRows(read:ReadObject,c:Candidate,term:string,i:Query,take:number){
  const {id,m,index,start}=c,base=index*m.size
  const block=await readBlock(read,id,m.chunks[index])
  if(block.length!==Math.min(m.count-base,m.size))throw Error('Wrong block size')
  // Only boundary searches need to normalize strings. Discard rows that fail
  // metadata filters before constructing their display records.
  const {first,end}=span(block.length,n=>norm(block[n][1]||''),term)
  const rows:{work:Work;offset:number}[]=[]
  for(let k=Math.max(start-base,first);k<end;k++){
    if(!eligible(block[k],i))continue
    rows.push({work:asWork(block[k]),offset:base+k})
    if(rows.length===take)break
  }
  return rows
}

// Cap each request at one registry, ten manifests and twenty blocks. A
// filtered prefix can span many blocks of one volume. Resume at the first
// unexamined row, even if we've filled a page and need only one extra match.
async function prefixPage(i:Query,read:ReadObject,registry:Registry):Promise<Results>{
  const term=norm(i.q),{count,volumes,version,complete}=registry
  const archive={version,complete:complete===true}
  const items:Work[]=[]
  const page={archive,items,more:false,warnings:[]}
  if(!term || term.length>512)return {...page,warnings:['Enter the first letters or numbers of a title.']}
  const filtered=!!(i.open || i.language || i.yearFrom || i.yearTo)
  // Keep existing unfiltered bookmarks valid. Normalized titles can never
  // contain a pipe, so a filtered cursor cannot alias an unfiltered one.
  const signature=filtered?[term,i.language,i.yearFrom,i.yearTo,i.open?1:0].join('|'):term
  const token=i.cursors?.title
  let volume=0,offset=0,remaining=i.suggest?7:pageSize
  if(token){
    const cursor=JSON.parse(token)
    if(!Array.isArray(cursor) || cursor.length!==6 || i.suggest)invalid()
    const [size,number,prefix,v,pos,left]=cursor
    if(size!==count || number!==i.page || prefix!==signature || ![v,pos,left].every(Number.isSafeInteger) ||
      v<0 || v>=volumes.length || pos<0 || pos>=volumes[v].count || left<0 || left>pageSize)invalid()
    volume=v;offset=pos;remaining=left
  }else if(i.page!==1)invalid()
  const resume=(v:number,start:number)=>({...page,progress:{checked:v,total:volumes.length},
    scan:JSON.stringify([count,i.page,signature,v,start,remaining])})
  const limit=Math.min(volume+(i.suggest?2:10),volumes.length)
  let budget=i.suggest?4:20
  while(volume<limit && budget){
    // A common title usually needs just one read. Use bounded parallel
    // reads after that, preserving the original volume and row order.
    const width=volume===0 || offset>0?1:5
    const group=volumes.slice(volume,Math.min(limit,volume+width))
    const manifests=await Promise.all(group.map(v=>manifest(read,v)))
    const candidates:Candidate[]=[]
    for(const [j,m] of manifests.entries()){
      const start=j===0?offset:0
      const {first,end}=span(m.chunks.length,k=>m.chunks[k][0],term)
      // An exact first key may have duplicates in the preceding block.
      const from=Math.max(0,first-1,Math.floor(start/m.size))
      const until=filtered && !i.suggest?end:Math.min(end,from+2)
      for(let k=from;k<until && candidates.length<=budget;k++){
        candidates.push({volume:volume+j,id:group[j].id,m,index:k,start:Math.max(start,k*m.size)})
      }
      if(candidates.length>budget)break
    }
    let at=0
    while(at<candidates.length){
      if(!budget)return resume(candidates[at].volume,candidates[at].start)
      const size=width===1 && at===0?1:5
      const batch=candidates.slice(at,at+Math.min(size,budget))
      const blocks=await Promise.all(batch.map(c=>titleRows(read,c,term,i,remaining+1)))
      budget-=batch.length
      for(const [j,block] of blocks.entries()){
        for(const row of block){
          if(remaining===0){
            const title=JSON.stringify([count,i.page+1,signature,batch[j].volume,row.offset,pageSize])
            return {...page,more:true,next:{title}}
          }
          items.push(row.work)
          remaining--
          if(i.suggest && !remaining)return page
        }
      }
      at+=batch.length
    }
    volume+=group.length
    offset=0
  }
  return !i.suggest && volume<volumes.length?resume(volume,0):page
}

// Publishing the registry is the last operation of each verified upload.
// Page through the entire edition using at most two range reads per page.
// Do not collapse editions, identically titled works, or untitled entries.
export async function bookIndex(i:Query,read:ReadObject=catalogObject):Promise<Results|undefined>{
  const titles=i.source===titleIndex
  const filtered=i.open || i.pdf || i.language || i.yearFrom || i.yearTo || i.publisher ||
    i.subject || i.author || (i.sort && i.sort!=='relevance')
  if(titles){
    if(i.yearFrom && i.yearTo && i.yearFrom>i.yearTo)
      return {items:[],more:false,warnings:['The first year must be earlier than or equal to the last year.']}
    if(i.pdf || i.author || i.publisher || i.subject || (i.language && !/^[a-z]{2}$/.test(i.language)) ||
      (i.sort && i.sort!=='relevance') || (i.kind && i.kind!=='nonfiction'))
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
  if(titles && (i.q || i.suggest || filtered))return prefixPage(i,read,registry)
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
