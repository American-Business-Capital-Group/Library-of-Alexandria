import {test} from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {bookIndex, type ReadObject} from '../server/book-index.js'
import {lookup, norm, type Query} from '../src/query.js'
import type {Work} from '../src/types.js'

const version='2026-10-14'
const query=(q:string,suggest=false):Query=>({
  q,source:'OpenAlex title index',page:1,key:lookup(q,suggest),suggest
})
const copies=(count:number,title:string)=>Array<string>(count).fill(title)
type Edition=readonly [title:string,year:number|null,open:boolean,language:string|null]

// Each volume is independently sorted by normalized UTF-8 bytes, then work ID.
// Concatenating the compressed blocks makes a wrong offset or length observable.
function fixture(titles:(string|Edition)[][],complete=true){
  const files=new Map<string,Buffer>()
  const reads:string[]=[]
  let count=0
  const volumes=titles.map((list,index)=>{
    const id=String(index+1).padStart(4,'0')
    const rows=list.map(value=>{
      const book:Edition=typeof value==='string'?[value,2026,true,'en']:value
      return {key:Buffer.from(norm(book[0])),row:['W'+(100000+(++count)),...book] as const}
    }).sort((a,b)=>Buffer.compare(a.key,b.key)||a.row[0].localeCompare(b.row[0]))
    const bytes:Buffer[]=[]
    const chunks:Array<[string,string,number,number]>=[]
    let offset=0
    for(let n=0;n<rows.length;n+=1024){
      const block=gzipSync(JSON.stringify(rows.slice(n,n+1024).map(entry=>entry.row)))
      chunks.push([rows[n].key.toString(),'00001.bin',offset,block.length])
      bytes.push(block)
      offset+=block.length
    }
    files.set(id+'/00001.bin',Buffer.concat(bytes))
    files.set(id+'/manifest.json',Buffer.from(JSON.stringify({count:list.length,version,size:1024,chunks})))
    return {id,count:list.length}
  })
  files.set('registry.json',Buffer.from(JSON.stringify({volumes,version,complete,count})))
  const read:ReadObject=async (path,offset,length)=>{
    reads.push(path)
    if(path.endsWith('.bin')){
      assert.ok(offset!==undefined && length!==undefined && length>0,'expected a bounded block read')
      return files.get(path)?.subarray(offset,offset+length)
    }
    return files.get(path)
  }
  return {read,files,reads,volumeCount:volumes.length}
}

async function page(i:Query,f:ReturnType<typeof fixture>){
  const items:Work[]=[]
  const scans=new Set<string>()
  let cursors=i.cursors
  let checked=0
  while(true){
    const before=f.reads.length
    const result=await bookIndex({...i,cursors},f.read)
    assert.ok(result)
    assert.ok(f.reads.length-before<=(i.suggest?7:31),'exceeded the object read budget')
    items.push(...result.items)
    assert.ok(items.length<=(i.suggest?7:16),'overflowed a page across continuations')
    if(!result.scan)return {...result,items,scans:scans.size}
    assert.ok(!i.suggest,'suggestions must finish in one call')
    assert.equal(result.progress?.total,f.volumeCount)
    assert.ok(result.progress.checked>=checked && result.progress.checked<f.volumeCount)
    checked=result.progress.checked
    assert.ok(!scans.has(result.scan) && scans.size<100,'scan did not progress')
    scans.add(result.scan)
    cursors={title:result.scan}
  }
}

test('an accented prefix crosses blocks and volumes without collapsing editions',async()=>{
  const f=fixture([
    [...copies(1022,'Atlas'),...copies(12,'Économie politique'),'Zoology'],
    ['Aide en économie',...copies(11,'Economie politique'),'Écosystèmes']
  ],false)
  const i={...query('ÉCONO'),kind:'nonfiction' as const}
  const first=await page(i,f)
  assert.deepEqual(first.archive,{version,complete:false})
  assert.equal(first.items.length,16)
  assert.equal(first.more,true)
  assert.ok(first.next?.title)
  const second=await page({...i,page:2,cursors:first.next},f)
  assert.equal(second.items.length,7)
  assert.equal(second.more,false)
  const all=[...first.items,...second.items]
  assert.equal(new Set(all.map(w=>w.id)).size,23)
  assert.equal(all.filter(w=>w.title==='Économie politique').length,12)
  assert.equal(all.filter(w=>w.title==='Economie politique').length,11)
  await assert.rejects(bookIndex({...query('Atlas'),page:2,cursors:first.next},f.read))
  await assert.rejects(bookIndex({...i,page:3,cursors:first.next},f.read))
})

test('equal first keys in consecutive blocks do not hide the end of an earlier block',async()=>{
  const f=fixture([[...copies(1022,'Art'),...copies(1030,'Étude'),'Zulu']])
  const i=query('etude')
  const ids:string[]=[]
  let cursors:Query['cursors']
  for(let n=1;n<=65;n++){
    const result=await page({...i,page:n,cursors},f)
    assert.equal(result.items.length,n===65?6:16)
    assert.equal(result.more,n<65)
    if(result.more)assert.ok(result.next?.title)
    cursors=result.next
    ids.push(...result.items.map(w=>w.id))
  }
  assert.deepEqual(ids,Array.from({length:1030},(_,n)=>'oa:W'+(101023+n)))
})

test('numbers remain literal title prefixes, including ISBN-shaped input and suggestions',async()=>{
  const f=fixture([['A 1984 history','9780306406157 annotations',...copies(16,'1984 archives')]])
  const isbn=query('9780306406157')
  assert.equal(isbn.key.type,'isbn')
  assert.deepEqual((await page(isbn,f)).items.map(w=>w.title),['9780306406157 annotations'])
  const preview=query('1984',true)
  assert.equal(preview.key.type,'isbn')
  assert.equal((await page(preview,f)).items.length,7)
  const full=await page(query('1984'),f)
  assert.equal(full.items.length,16)
  assert.equal(full.more,false)
  assert.deepEqual(full.archive,{version,complete:true})
  const empty=await page(query('archives'),f)
  assert.equal(empty.items.length,0)
  assert.equal(empty.more,false)
})

test('manifest lookup follows UTF-8 order and reads at most two blocks of a large volume',async()=>{
  // U+10428 sorts after the CJK keys as UTF-8 but before them as JS UTF-16.
  const f=fixture([[
    ...Array.from({length:24},(_,n)=>copies(1024,'漢字 '+(100+n))).flat(),
    '𐐨 language'
  ]])
  const result=await page(query('𐐨'),f)
  assert.deepEqual(result.items.map(w=>w.title),['𐐨 language'])
  assert.ok(f.reads.filter(k=>k.endsWith('.bin')).length<=2)
})

test('sparse matches use bounded scans without losing a page boundary',async()=>{
  const f=fixture(Array.from({length:35},(_,n)=>n%2?['Atlas','Zoo']:['Atlas','Maps','Zoo']))
  const i=query('map')
  const first=await page(i,f)
  assert.ok(first.scans>0)
  assert.equal(first.items.length,16)
  assert.ok(first.more && first.next?.title)
  const last=await page({...i,page:2,cursors:first.next},f)
  assert.equal(last.more,false)
  assert.equal(last.items.length,2)
  assert.equal(new Set([...first.items,...last.items].map(w=>w.id)).size,18)
  f.reads.length=0
  await page(query('missing',true),f)
  assert.ok(f.reads.filter(k=>k.endsWith('/manifest.json')).length<=2)
})

test('a full page at a scan boundary needs a confirmed extra edition before offering Next',async()=>{
  // The first ten volumes yield exactly 16 matches, each in a second block.
  const start=Array.from({length:10},(_,n)=>[...copies(1024,'Art'),...copies(n===0?7:1,'Maps')])
  const i=query('map')
  for(const extra of [false,true]){
    const f=fixture([...start,['Atlas',extra?'Maps':'Music']])
    const first=await page(i,f)
    assert.ok(first.scans>0)
    assert.equal(first.items.length,16)
    assert.equal(first.more,extra)
    assert.equal(!!first.next?.title,extra)
    if(extra){
      const last=await page({...i,page:2,cursors:first.next},f)
      assert.equal(last.items.length,1)
      assert.equal(last.more,false)
      assert.ok(!first.items.some(w=>w.id===last.items[0].id))
    }
  }
})

test('a missing candidate block rejects instead of returning a misleading empty page',async()=>{
  const f=fixture([['Atlas','Library science','Zoo']])
  f.files.delete('0001/00001.bin')
  await assert.rejects(bookIndex(query('lib'),f.read),/Missing catalog block/)
})

const filters={language:'fr',yearFrom:1990,yearTo:2000,open:true}
const atlas:Edition=['Atlas',1990,true,'fr']

test('year, language and open access apply together to suggestions and full title results',async()=>{
  const f=fixture([[
    ['Atlas',1989,true,'fr'],['Atlas',2001,true,'fr'],['Atlas',null,true,'fr'],
    ['Atlas',1990,true,null],['Atlas',1990,false,'fr'],['Atlas',1990,true,'en'],atlas
  ],[['Atlas',2000,true,'fr'],['The Atlas',1999,true,'fr']],[atlas]])
  const preview=await page({...query('atl',true),...filters},f)
  assert.deepEqual(preview.items.map(w=>w.year),[1990,2000])
  assert.equal(preview.more,false)
  assert.ok(!f.reads.some(k=>k.startsWith('0003/')))
  const full=await page({...query('atl'),...filters},f)
  assert.deepEqual(full.items.map(w=>w.id),['oa:W100007','oa:W100008','oa:W100010'])
  assert.equal(full.more,false)
  const exact=await page({...query('atl'),...filters,yearFrom:2000},f)
  assert.deepEqual(exact.items.map(w=>w.year),[2000])
  const none=await page({...query('atl'),...filters,language:'es'},f)
  assert.deepEqual(none.items,[])
  assert.deepEqual(none.warnings,[])
  assert.ok(!none.more && !none.next)
})

test('unselected metadata does not exclude books and an active year bound requires a date',async()=>{
  const f=fixture([[['Atlas',null,true,null],['Atlas',1985,false,null],['Atlas',2010,true,'fr']]])
  const i=query('atlas')
  assert.deepEqual((await page({...i,open:true},f)).items.map(w=>w.year),[undefined,2010])
  assert.deepEqual((await page({...i,yearTo:1985},f)).items.map(w=>w.year),[1985])
  assert.deepEqual((await page({...i,yearFrom:2010},f)).items.map(w=>w.year),[2010])
  assert.deepEqual((await page({...i,language:'fr'},f)).items.map(w=>w.year),[2010])
})

test('filtered scans resume inside a dense prefix and confirm Next across volumes',async()=>{
  // Repeated titles force a scan past the 31-read budget in just one volume.
  const offsets=[0,1023,1024,2048,7100,18000,31000,32767,32768,35000,37000,38000,39000,40000,40959,40960]
  const dense:(string|Edition)[]=copies(40961,'Atlas')
  for(const n of offsets)dense[n]=atlas
  const f=fixture([dense,['Atlas',atlas,'Atlas',atlas]])
  const i={...query('atlas'),...filters}
  const preview=await page({...i,suggest:true,language:'es'},f)
  assert.deepEqual(preview.items,[])
  assert.deepEqual(preview.warnings,[])
  const first=await page(i,f)
  assert.ok(first.scans>0)
  assert.deepEqual(first.items.map(w=>w.id),offsets.map(n=>'oa:W'+(100001+n)))
  assert.ok(first.more && first.next?.title)
  const second=await page({...i,page:2,cursors:first.next},f)
  assert.deepEqual(second.items.map(w=>w.id),['oa:W140963','oa:W140965'])
  assert.ok(!second.more && !second.next)

  // Even when the unfiltered prefix has more editions, the filtered page can be final.
  const only=await page(i,fixture([dense,['Atlas','Atlas']]))
  assert.equal(only.items.length,16)
  assert.ok(!only.more && !only.next)
})

test('a change in any title filter invalidates both scan and next-page cursors',async()=>{
  const f=fixture([...Array.from({length:17},()=>['Atlas']),Array<Edition>(17).fill(atlas)])
  const i={...query('atl'),...filters}
  const partial=await bookIndex(i,f.read)
  assert.ok(partial?.scan)
  const first=await page(i,f)
  assert.ok(first.next?.title)
  await assert.rejects(bookIndex({...query('atl'),page:2,cursors:first.next},f.read))
  for(const change of [{language:'en'},{yearFrom:1989},{yearTo:2001},{open:false}]){
    await assert.rejects(bookIndex({...i,...change,cursors:{title:partial.scan}},f.read))
    await assert.rejects(bookIndex({...i,...change,page:2,cursors:first.next},f.read))
  }
})

test('private searches reject missing prefixes, reversed years and unavailable metadata filters',async()=>{
  const f=fixture([['Atlas']])
  for(const i of [
    {...query(''),open:true},{...query('?!'),language:'en'},{...query('atl'),yearFrom:2026,yearTo:2025},
    {...query('atl'),pdf:true},{...query('atl'),author:'Lee'},{...query('atl'),publisher:'Press'},
    {...query('atl'),subject:'Geography'},{...query('atl'),language:'French'}
  ]){
    const result=await page(i,f)
    assert.ok(result.warnings.length)
    assert.deepEqual(result.items,[])
    assert.ok(!result.more && !result.next)
  }
})
