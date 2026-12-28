import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {bookIndex,type ReadObject} from '../server/book-index.js'
const version='2026-10-14'
const input={q:'',source:'OpenAlex',kind:'nonfiction' as const,page:1,key:{type:'text',value:''}}
function fixture(){
 const volumes=[{id:'0001',count:1029},{id:'0002',count:16}]
 const files=new Map<string,Buffer>()
 files.set('registry.json',Buffer.from(JSON.stringify({volumes,version,complete:false,count:1045})))
 let first=0
 for(const {id,count} of volumes){
   const rows=Array.from({length:count},()=>['W'+(++first),first===1027?'':'A title',2026,true,'en'])
   const blocks=[rows.slice(0,1024),rows.slice(1024)].filter(b=>b.length).map(b=>gzipSync(JSON.stringify(b)))
   files.set(id+'/00001.bin',Buffer.concat(blocks))
   files.set(id+'/manifest.json',Buffer.from(JSON.stringify({count,version,size:1024,
    chunks:blocks.map((bytes,i)=>['','00001.bin',i?blocks[0].length:0,bytes.length])})))
 }
 const read:ReadObject=async (key,o,l)=>files.get(key)?.subarray(o,l===undefined?undefined:o!+l)
 return {read,files}
}
test('browse every book across block and volume boundaries with no title or ID deduplication',async()=>{
 const {read}=fixture()
 const ids:string[]=[]
 for(let page=1;page<=66;page++){
   const result=await bookIndex({...input,page},read)
   assert(result)
   assert.equal(result.sourceTotal,1045)
   assert.equal(result.more,page<66)
   assert.equal(result.archive?.complete,false)
   for(const work of result.items){
     ids.push(work.id)
     if(work.id==='oa:W1027')assert.match(work.title,/Untitled/)
   }
 }
 assert.deepEqual(ids,Array.from({length:1045},(_,i)=>'oa:W'+(i+1)))
 assert.equal(await bookIndex({...input,q:'medicine'},read),undefined)
 assert.equal(await bookIndex({...input,open:true},read),undefined)
})
test('failed storage and missing blocks are distinct from an empty search',async()=>{
 const {read,files}=fixture()
 files.delete('0001/00001.bin')
 await assert.rejects(bookIndex(input,read),/Missing catalog block/)
 files.delete('registry.json')
 assert.equal(await bookIndex(input,read),undefined)
})
