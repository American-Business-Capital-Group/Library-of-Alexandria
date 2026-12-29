import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {catalogForReader,invalidateEditions,matchBook,withEditions} from '../server/editions.js'
import {heldDigests} from '../server/publication-holds.js'
import {catalogSearch} from '../src/discovery.js'
import {lookup,suggestedIdentifier} from '../src/query.js'
import type {Work,Results} from '../src/types.js'

const copy={sha256:'a'.repeat(64),bytes:1200,pages:6,license:'CC BY 4.0',credit:'Author',
  licenseUrl:'https://creativecommons.org/licenses/by/4.0/'}
const record:Work={
  id:'doab:133.2',kind:'nonfiction',title:'Economía y educación',authors:['A Scholar'],subjects:[],
  source:'Directory of Open Access Books',doi:'10.1234/EDU',isbn:'9783320010214',identifiers:['9783320010215'],
  url:'https://directory.doabooks.org/handle/20.500.12854/133.2',open:true,copy,
}
const keys={openalex:'W221',title:'Economia y educacion',doi:'https://doi.org/10.1234/edu'}
const map=(...rows:Work[])=>new Map(rows.map(w=>[w.id,w]))

test('DOI matches require corresponding titles and compatible edition identifiers',()=>{
  const rows=map(record)
  assert.equal(matchBook(keys,rows),copy)
  assert.equal(matchBook({...keys,isbn:'9783320010215'},rows),copy)
  assert.equal(matchBook({...keys,doi:undefined},rows),undefined)
  assert.equal(matchBook({...keys,title:'Economics and Education'},rows),undefined)
  assert.equal(matchBook({...keys,language:'de'},map({...record,language:'es'})),undefined)
  assert.equal(matchBook({...keys,isbn:'9783320010217'},rows),undefined)
  const legacy=map({...record,isbn:'1-936126-46-X'})
  assert.equal(matchBook({...keys,isbn:'9781936126460'},legacy),copy)
  assert.equal(matchBook({...keys,isbn:'9781936126461'},legacy),undefined)
  assert.equal(matchBook({...keys,isbn:'9781936126460',title:'Different'},legacy),undefined)
  assert.equal(matchBook({...keys,doi:keys.doi+'.2'},rows),undefined)
  assert.equal(matchBook(keys,map({...record,identifiers:['W222']})),undefined)
  const other={...record,id:'doab:133.3',copy:{...copy,sha256:'b'.repeat(64)}}
  assert.equal(matchBook(keys,map(record,other)),undefined)
  assert.equal(matchBook(keys,map({...record,kind:'paper'})),undefined)
  for(const sha256 of heldDigests())assert.equal(matchBook(keys,map({...record,copy:{...copy,sha256}})),undefined)
})

test('a verified OpenAlex ID survives missing metadata, never a conflicting DOI or ambiguous ID',()=>{
  const book={...record,identifiers:['W221']}
  assert.equal(matchBook({openalex:'W221',title:'Unknown'},map(book)),copy)
  assert.equal(matchBook({...keys,doi:'10.3210/x'},map(book)),undefined)
  assert.equal(matchBook(keys,map(book,{...book,id:'doab:152'})),undefined)
})

test('selecting a partial catalog ID keeps the exact edition even for common titles',()=>{
  const hint=(work:Work,q:string)=>suggestedIdentifier(work,lookup(q,true))
  assert.equal(hint(record,'DOAB:13'),'DOAB:133.2')
  assert.equal(hint(record,'DOAB:134'),undefined)
  assert.equal(hint({...record,id:'oa:W221'},'W22'),'W221')
  assert.equal(hint({...record,identifiers:['W431','W243']},'W24'),'W243')
  assert.equal(hint({...record,id:'otl:803'},'OTL:80'),'OTL:803')
  assert.equal(hint({...record,identifiers:['OpenStax:123']},'openstax:12'),'OPENSTAX:123')
  assert.equal(hint({...record,id:'doab:133.2a'},'DOAB:13'),undefined)
})

test('All suggestions and exact lookups surface verified copies without bypassing filters or holds',async t=>{
  const root=mkdtempSync(join(tmpdir(),'edition-fallback-'))
  const original=process.env.OPENALEX_DIRECTORY
  t.after(()=>{
    invalidateEditions()
    if(original===undefined)delete process.env.OPENALEX_DIRECTORY
    else process.env.OPENALEX_DIRECTORY=original
    rmSync(root,{recursive:true,force:true})
  })
  process.env.OPENALEX_DIRECTORY=root
  mkdirSync(join(root,'fulltext'))
  const available={...record,identifiers:['W501'],language:'es'}
  const held={...available,id:'doab:999',identifiers:['W999'],copy:{...copy,sha256:heldDigests()[0]}}
  writeFileSync(join(root,'fulltext','catalog.json'),JSON.stringify([available,held]))
  invalidateEditions()
  const offline=async()=>({items:[],more:false,warnings:['Provider offline']})
  for(const q of ['W501','DOAB:133.2','10.1234/edu','9783320010214','Economía y educación']){
    const result=await catalogForReader({q},true,offline)
    assert.deepEqual(result.items.map(w=>w.copy?.sha256),[copy.sha256],q)
    assert.deepEqual(result.warnings,['Provider offline'])
  }
  for(const q of ['W5','Econ','DOAB:13','10.1234/e']){
    const hits=await catalogForReader({q,suggest:true,language:'es',pdf:true},true,offline)
    assert.deepEqual(hits.items.map(w=>w.id),[record.id],q)
  }
  for(const input of [{q:'W999'},{q:'W50'},{q:'W501',page:2},{q:'W501',source:'Open Library'},
    {q:'W5',suggest:true,language:'en'},{q:'W5',suggest:true,kind:'paper' as const},{q:'978332'}]){
    assert.deepEqual((await catalogForReader(input,true,offline)).items,[])
  }
  const alias={...available,id:'oa:W501',source:'OpenAlex',copy:undefined}
  const mixed=await catalogForReader({q:'W501'},true,async()=>({...await offline(),items:[alias]}))
  assert.equal(mixed.items.length,1)
  assert.equal(mixed.items[0].id,alias.id)
  assert.deepEqual(mixed.items[0].copy,copy)
})

test('catalog results, fallback links and shelves use the same active manifest',async t=>{
  const root=mkdtempSync(join(tmpdir(),'edition-links-'))
  const original=process.env.OPENALEX_DIRECTORY
  t.after(()=>{
    invalidateEditions()
    if(original===undefined)delete process.env.OPENALEX_DIRECTORY
    else process.env.OPENALEX_DIRECTORY=original
    rmSync(root,{recursive:true,force:true})
  })
  process.env.OPENALEX_DIRECTORY=root
  mkdirSync(join(root,'fulltext'))
  const slovak={...record,id:'doab:142867',doi:'10.1000/other',copy:{...copy,sha256:'b'.repeat(64)}}
  writeFileSync(join(root,'fulltext','catalog.json'),JSON.stringify([record,slovak]))
  invalidateEditions()
  const hosted=await catalogForReader({q:'',source:'Hosted books',language:'sk'},false,async()=>{
    throw Error('Local language filters must stay local')
  })
  assert.deepEqual(hosted.items.map(w=>w.id),[slovak.id])
  assert.equal(hosted.sourceTotal,1)
  assert.equal(hosted.items[0].language,'sk')
  const external:Work={...record,source:'OpenAlex',id:'oa:W221',identifiers:['W221'],copy:undefined}
  const alias={...record,id:'doi:10.1234/edu',copy:undefined,title:'Longer subtitle'}
  const books=[external,alias,{...alias,url:alias.url+'1'},{...external,kind:'paper' as const}]
  const result=await catalogForReader({q:'edu'},true,async()=>({
    items:books,more:false,warnings:[],direct:[{feed:'books',fallback:[external],hasMore:false}]
  }))
  assert.deepEqual(result.items.map(w=>!!w.copy),[true,true,false,false])
  assert.deepEqual(result.direct?.[0].fallback[0].copy,copy)
  const shelf=await withEditions([{work:external,notes:'Private note',savedAt:'',status:'Reading'}])
  assert.deepEqual(shelf[0].work.copy,copy)
  assert.equal(shelf[0].work.id,external.id)
  assert.equal(external.copy,undefined)
})

test('direct and archive enrichment check one page of identifiers with the library and preserve order',async t=>{
  const input={q:'',source:'OpenAlex',kind:'nonfiction' as const}
  const plan:Results={direct:[{feed:'books',fallback:[],hasMore:false}],items:[],warnings:[],more:false}
  const requests:string[]=[]
  let status=200
  t.mock.method(globalThis,'fetch',async(url:URL|string,init:RequestInit)=>{
    if(url==='/api/desk'){
      const {action,data}=JSON.parse(String(init.body))
      requests.push(action)
      if(action==='search')return Response.json(plan)
      assert.equal(action,'matchBooks')
      assert.deepEqual(data,[{openalex:'W221',title:record.title,doi:'10.1234/edu'},
        {openalex:'W222',title:'Other title',doi:'10.1234/other'}])
      return Response.json([copy,null],{status})
    }
    assert.equal(new URL(url).origin,'https://api.openalex.org')
    return Response.json({meta:{count:2},results:[record.title,'Other title'].map((title,n)=>({
      id:'https://openalex.org/W'+(221+n),title,type:'book',doi:n?'10.1234/other':record.doi
    }))})
  })
  const first=await catalogSearch(input,new AbortController().signal)
  assert.deepEqual(requests,['search','matchBooks'])
  assert.deepEqual(first.items.map(w=>w.id),['oa:W221','oa:W222'])
  assert.deepEqual(first.items.map(w=>w.copy),[copy,undefined])
  delete plan.direct
  plan.archive={version:'test',complete:true}
  plan.items=first.items.map(w=>({...w,doi:undefined,copy:undefined}))
  const second=await catalogSearch(input,new AbortController().signal)
  assert.deepEqual(second.items.map(w=>w.copy),[copy,undefined])
  status=503
  const unavailable=await catalogSearch(input,new AbortController().signal)
  assert.equal(unavailable.items.length,2)
  assert.match(unavailable.warnings[0],/availability/)
  assert.equal(unavailable.items[0].copy,undefined)
})
