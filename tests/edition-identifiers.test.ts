import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {catalogForReader,invalidateEditions,matchBook,withEditions} from '../server/editions.js'
import {heldDigests} from '../server/publication-holds.js'
import {lookup,suggestedIdentifier} from '../src/query.js'
import {searchShelf} from '../src/shelf.js'
import {search} from '../server/catalog.js'
import {otlRows} from '../server/otl-data.js'
import type {Entry,Work} from '../src/types.js'

const book:Work={
  id:'doab:99001.2',title:'The Soil Atlas',source:'Directory of Open Access Books',kind:'nonfiction',
  authors:['Directory author'],subjects:['Soil'],url:'https://directory.doabooks.org/handle/20.500.12854/99001.2',
  identifiers:['DOAB:99001.2','OCLC:1057725396'],doi:'10.1234/atlas',open:true,
}
const copy={sha256:'a'.repeat(64),pages:51,bytes:123456,credit:'Original PDF credit',
  license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/'}
const edition:Work={...book,copy,language:'en',authors:['Edition author'],subjects:[],
  isbn:'9789811312144',identifiers:['W2897877587','9780890425558','OCLC:1057725396']}
const entry=(work:Work):Entry=>({work,notes:'My private note',status:'Reading',savedAt:'2026-01-01',revision:'initial'})
function manifest(t:TestContext) {
  const root=mkdtempSync(join(tmpdir(),'alexandria-ids-'))
  const prior=process.env.OPENALEX_DIRECTORY
  t.after(()=>{
    invalidateEditions()
    if(prior===undefined)delete process.env.OPENALEX_DIRECTORY
    else process.env.OPENALEX_DIRECTORY=prior
    rmSync(root,{recursive:true,force:true})
  })
  process.env.OPENALEX_DIRECTORY=root
  mkdirSync(join(root,'fulltext'))
  return (...books:Work[])=>{
    writeFileSync(join(root,'fulltext','catalog.json'),JSON.stringify(books))
    invalidateEditions()
  }
}

test('directory results and older notes retain the source record and gain verified edition identifiers',async t=>{
  manifest(t)(edition)
  const original=structuredClone(book)
  const result=await catalogForReader({source:book.source,q:'DOAB:99001.2'},false,
    async()=>({items:[book],more:false,warnings:[]}))
  const shelf=await withEditions([entry(book)])
  const work=shelf[0].work
  assert.deepEqual(work,result.items[0])
  assert.deepEqual({...work,identifiers:book.identifiers},{...book,copy,language:'en'})
  assert.deepEqual({...shelf[0],work:book},entry(book))
  assert.deepEqual(book,original)
  assert.equal(new Set(work.identifiers).size,work.identifiers?.length)
  for(const [prefix,number] of [['W28978','W2897877587'],['97898113','9789811312144'],['97808904','9780890425558']]){
    const filter={source:'Hosted books',language:'en',pdf:true,subject:'soil'}
    const [hint]=searchShelf(shelf,{...filter,q:prefix,suggest:true})
    assert.equal(hint?.id,book.id)
    assert.equal(suggestedIdentifier(hint,lookup(prefix,true)),number)
    assert.deepEqual(searchShelf(shelf,{...filter,q:number}),[work])
    assert.deepEqual(searchShelf(shelf,{...filter,q:number,language:'fr'}),[])
    assert.deepEqual(searchShelf(shelf,{...filter,q:prefix}),[])
  }
})

test('OpenAlex and cross-listed textbooks keep their original keys and can find the directory number',async t=>{
  const install=manifest(t)
  const external:Work={...book,id:'oa:W2897877587',source:'OpenAlex',identifiers:['W2897877587'],isbn:'9780890425558'}
  install(edition)
  const shelf=await withEditions([entry(external)])
  for(const q of ['DOAB:99001.2','OCLC:1057725396','9789811312144']){
    const [hit]=searchShelf(shelf,{q})
    assert.equal(hit?.id,external.id)
    assert.equal(hit.isbn,external.isbn)
    assert.equal(hit.source,'OpenAlex')
  }
  const shared={...edition,id:'doab:32274'}
  const textbook:Work={...book,id:'otl:803',kind:'textbook',source:'Open Textbook Library',identifiers:['OTL:803']}
  install(shared)
  assert.equal(searchShelf(await withEditions([entry(textbook)]),{q:'DOAB:32274'})[0]?.id,'otl:803')
  assert.equal(searchShelf(await withEditions([entry({...book,id:shared.id,url:'https://example.org/',identifiers:[]})]),{q:'OTL:803'})[0]?.id,shared.id)
})

test('ambiguous identifiers, conflicting DOIs and withdrawn files cannot grant cross-catalog matches',async t=>{
  const install=manifest(t)
  const other={...edition,id:'doab:99002',doi:'10.1234/other',identifiers:['W1234','W2897877587','0890425558'],
    copy:{...copy,sha256:'b'.repeat(64)}}
  install(edition,other)
  const ambiguous=await withEditions([entry(book)])
  assert.equal(ambiguous[0].work.copy?.sha256,copy.sha256)
  for(const q of ['W2897877587','9789811312144','9780890425558'])assert.deepEqual(searchShelf(ambiguous,{q}),[])
  assert.equal(matchBook({openalex:'W2897877587',title:book.title},new Map([[edition.id,edition],[other.id,other]])),undefined)
  const external={...book,id:'oa:W2897877587',source:'OpenAlex',identifiers:['W2897877587']}
  assert.equal((await withEditions([entry(external)]))[0].work.copy,undefined)
  install(edition)
  for(const item of [{...external,id:'oa:W1234'},{...external,identifiers:['W2897877587','W1234']}]){
    assert.equal((await withEditions([entry(item)]))[0].work.copy,undefined)
  }
  for(const item of [book,external]){
    const [stale]=await withEditions([entry({...item,doi:'10.1234/other',copy})])
    assert.equal(stale.work.copy,undefined)
    assert.deepEqual(stale.work.identifiers,item.identifiers)
  }
  for(const rows of [[],[{...edition,copy:{...copy,sha256:heldDigests()[0]}}]]){
    install(...rows)
    const [removed]=await withEditions([entry({...book,copy})])
    assert.equal(removed.work.copy,undefined)
    assert.deepEqual(removed.work.identifiers,book.identifiers)
  }
})

test('identifier enrichment respects the shelf limit and keeps existing numbers first',async t=>{
  manifest(t)(edition)
  const identifiers=Array.from({length:39},(_,n)=>'old:'+n)
  const [saved]=await withEditions([entry({...book,identifiers})])
  assert.equal(saved.work.identifiers?.length,40)
  assert.deepEqual(saved.work.identifiers?.slice(0,39),identifiers)
  assert.deepEqual((await withEditions([saved]))[0].work.identifiers,saved.work.identifiers)
})

test('textbook PDF pages include verified copies and update when the manifest changes',async t=>{
  const install=manifest(t)
  const source='Open Textbook Library'
  const run=(q='',page=1,suggest=false,language?:string)=>catalogForReader({source,q,page,suggest,language,pdf:true},true,search)
  const count=otlRows.filter(row=>row[9]).length
  const textbook:Work={...edition,id:'otl:154',kind:'textbook',source}
  const crossListed={...edition,id:'doab:32274',copy:{...copy,sha256:'b'.repeat(64)}}
  const held={...textbook,id:'otl:144',copy:{...copy,sha256:heldDigests()[0]}}
  install(held)
  assert.equal((await run()).sourceTotal,count)
  assert.equal((await run('OTL:154')).sourceTotal,0)
  install(textbook,crossListed,held)
  const expected=otlRows.filter(row=>row[9] || [154,803].includes(row[0])).map(row=>'otl:'+row[0])
  assert.equal(expected.length,count+2)
  const all:string[]=[]
  for(let page=1;all.length<expected.length;page++){
    const result=await run('',page)
    assert.equal(result.sourceTotal,expected.length)
    assert.ok(result.items.length && result.items.every(w=>w.pdf || w.copy))
    all.push(...result.items.map(w=>w.id))
    assert.equal(result.more,all.length<expected.length)
  }
  assert.deepEqual(all,expected)
  for(const [q,digest] of [['OTL:154',copy.sha256],['OTL:803',crossListed.copy.sha256]]){
    const work=(await run(q)).items[0]
    assert.equal(work.copy?.sha256,digest)
    assert.equal(work.pdf,undefined)
    assert.equal(work.source,source)
    assert.equal((await run(q,1,true)).items[0]?.copy?.sha256,digest)
    assert.equal((await run(q,1,false,'zz')).sourceTotal,0)
  }
  assert.equal((await run('OTL:144')).sourceTotal,0)
  install(held)
  assert.equal((await run()).sourceTotal,count)
  assert.equal((await run('OTL:803')).sourceTotal,0)
  assert.ok(!(await run('OTL:154',1,true)).items.some(w=>w.id==='otl:154'))
})
