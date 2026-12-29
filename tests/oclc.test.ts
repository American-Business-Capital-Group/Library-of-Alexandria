import {test} from 'node:test'
import assert from 'node:assert/strict'
import {lookup,suggestedIdentifier} from '../src/query.js'
import {hostedSearch} from '../server/editions.js'
import {searchShelf} from '../src/shelf.js'
import {search} from '../server/catalog.js'
import type {Work} from '../src/types.js'

const work:Work={id:'doab:27280.2',kind:'nonfiction',source:'Directory of Open Access Books',
  title:'Waterborne',authors:[],subjects:[],open:true,url:'https://directory.doabooks.org/handle/20.500.12854/27280.2',
  identifiers:['DOAB:27280.2','OCLC:1258396827'],isbn:'9780374275631',doi:'10.1234/water.12'}

test('WorldCat permalinks and library number formats stay in the right namespace',()=>{
  for(const q of ['OCLC:1258396827','OCLC #1258396827','(OCoLC)1258396827','on1258396827',
    'https://www.worldcat.org/oclc/1258396827/?ref=abc',
    'https://search.worldcat.org/title/1258396827#tab',
    'https://worldcat.org/title/waterborne/oclc/1258396827']){
    assert.deepEqual(lookup(q,false),{type:'oclc',value:'1258396827'},q)
  }
  assert.deepEqual(lookup('(OCoLC)ocm00012345',false),{type:'oclc',value:'12345'})
  assert.deepEqual(lookup('ocn889521691',false),{type:'oclc',value:'889521691'})
  assert.equal(lookup('1258396827',false).type,'isbn')
  for(const q of ['On 1258396827','OCLC:PMC1258396827','https://worldcat.org.example.org/oclc/123',
    'https://example.org@worldcat.org/oclc/123','https://worldcat.org/oclc/123/other']){
    assert.equal(lookup(q,false).type,'text')
  }
})

test('hosted and saved editions distinguish OCLC numbers from other numbers and private notes',()=>{
  const other={...work,id:'doab:21',identifiers:['OCLC:12583968270','1258396827','LCCN:1258396827']}
  const books=new Map([[work.id,work],[other.id,other]])
  const entries=[work,other].map(w=>({work:w,notes:'OCLC:1258396827',status:'Reading' as const,savedAt:'2026-12-01'}))
  for(const [q,suggest,total] of [['OCLC:1258',true,2],['OCLC:1258',false,0],
    ['https://search.worldcat.org/title/1258396827',false,1],['OCLC:1258396827',false,1]] as const){
    assert.equal(hostedSearch({q,suggest},books).sourceTotal,total)
    assert.equal(searchShelf(entries,{q,suggest}).length,total)
  }
  assert.equal(suggestedIdentifier(work,lookup('OCLC:12583',true)),'OCLC:1258396827')
  assert.equal(suggestedIdentifier(work,lookup('10.1234/water',true)),work.doi)
  assert.equal(suggestedIdentifier(work,lookup('9780374',true)),work.isbn)
  assert.equal(suggestedIdentifier(work,lookup('Water',true)),undefined)
})

test('Open Library keeps the requested control number even beyond the first two IDs',async t=>{
  const queries:string[]=[]
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    assert.equal(url.hostname,'openlibrary.org')
    queries.push(url.searchParams.get('q')!)
    const book={key:'/works/OL1W',title:'Waterborne',subject:['Science'],oclc:['100','200',1258396827]}
    return Response.json({numFound:2,docs:[book,{...book,key:'/works/OL2W',oclc:['12583968270']}]})
  })
  const source='Open Library'
  const exact=await search({source,q:'https://search.worldcat.org/title/1258396827'})
  assert.deepEqual(exact.items.map(w=>w.id),['ol:OL1W'])
  assert.ok(exact.items[0].identifiers?.includes('OCLC:1258396827'))
  const suggestions=await search({source,suggest:true,q:'OCLC:12583'})
  assert.ok(suggestions.items.some(item=>item.id==='ol:OL2W'))
  assert.deepEqual(queries,['oclc:1258396827','oclc:12583*'])
})
