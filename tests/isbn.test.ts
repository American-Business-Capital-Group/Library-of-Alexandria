import {test} from 'node:test'
import assert from 'node:assert/strict'
import {findIsbn, isbnTerms, normalizeIsbn} from '../src/isbn.js'
import {openAlexClient} from '../src/openalex.js'
import {lookup} from '../src/query.js'
import {searchShelf} from '../src/shelf.js'
import {search} from '../server/catalog.js'
import {hostedSearch} from '../server/editions.js'
import {doab} from '../server/doab.js'

test('ISBN equivalents preserve leading zeros, X check digits and literal catalog numbers',()=>{
  for (const [ten,long] of [['080442957X','9780804429573'],['0073523399','9780073523392'],
    ['1461511658','9781461511656'],['193612646X','9781936126460']]) {
    assert.deepEqual(isbnTerms(ten),[ten,long])
    assert.deepEqual(isbnTerms(long),[long,ten])
    assert.equal(findIsbn([long,ten],ten),ten)
    assert.equal(findIsbn([ten,long],long),long)
  }
  assert.equal(normalizeIsbn('ISBN‑10: 0–8044‑2957‑x'),'080442957X')
  for (const literal of ['9791255105237','9781936126461','1936126460']) {
    assert.deepEqual(isbnTerms(literal),[literal])
    assert.equal(findIsbn([literal],literal),literal)
  }
  assert.equal(findIsbn(['9781936126460'],'1936126460'),undefined)
  assert.equal(findIsbn(['193612646X'],'9781936126461'),undefined)
  assert.deepEqual(isbnTerms('978193'),[])
  assert.deepEqual(isbnTerms('978193',true),['978193'])
})

test('actual OTL and OpenStax identifiers resolve in both formats and retain the published ISBN',async t=>{
  const network=t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected external request')})
  const otl='Open Textbook Library'
  for(const [source,q,id,expected] of [
    [otl,'ISBN-10: 1-936126-46-x','otl:18','9781936126460'],
    [otl,'9780073523392','otl:35','0073523399'],
    ['OpenStax','195169340X','openstax:553','9781951693404']
  ]){
    const {items,warnings}=await search({source,q})
    assert.deepEqual(warnings,[])
    assert.equal(items.find(w=>w.id===id)?.isbn,expected)
  }
  const collision={source:otl,q:'ISBN-10: 9781936126'}
  assert.equal((await search(collision)).sourceTotal,0)
  assert.equal((await search({...collision,suggest:true})).items.length,4)
  const partial=await search({q:'97819361'})
  assert.deepEqual(partial.items,[])
  assert.match(partial.warnings[0],/complete ISBN/)
  assert.equal(network.mock.callCount(),0)
})

test('hosted editions and private notes searches enforce the same ISBN rules',async()=>{
  const work=(await search({source:'Open Textbook Library',q:'OTL:18'})).items[0]
  const catalog=new Map([[work.id,work]])
  const shelf=[{work,status:'Reading' as const,savedAt:'2026-12-01',notes:'9781936126'}]
  for(const [q,suggest,expected] of [
    ['9781936126',false,0], ['9781936126',true,1], ['193612646X',false,1],
    ['ISBN 10: 1-936126-46-x',true,1], ['9781936126460',false,1]
  ] as const){
    assert.equal(hostedSearch({q,suggest},catalog).sourceTotal,expected)
    assert.equal(searchShelf(shelf,{q,suggest}).length,expected)
  }
})

test('linked catalogs accept equivalent ISBN metadata in one request and reject wrong editions',async t=>{
  const q='1461511658'
  const input={q,key:lookup(q,false),page:1}
  const record={id:'https://openalex.org/W91',title:'Matched',type:'book',ids:{isbn:'978-1-4615-1165-6'},
    locations:[{source:{id:'https://openalex.org/S4306400539'}}]}
  const results=[record,{...record,id:'https://openalex.org/W92',title:'Other',ids:{isbn:['9781936126460']}}]
  const payload={results,meta:{count:2}}
  const filters:string[]=[]
  const client=openAlexClient(async(_,params)=>{filters.push(params.filter);return payload},false)
  const network=t.mock.method(globalThis,'fetch',async()=>Response.json(payload))
  for(const page of [await client.openAlex(input,true),await doab(input)]){
    assert.deepEqual(page.items.map(w=>w.title),['Matched'])
    assert.equal(page.items[0].isbn,'9781461511656')
  }
  assert.equal(filters.length,1)
  assert.match(filters[0],/isbn:1461511658/)
  assert.equal(network.mock.callCount(),1)
})
