import {test} from 'node:test'
import assert from 'node:assert/strict'
import {hostedSearch} from '../server/editions.js'
import type {Work} from '../src/types.js'

const records=new Map<string,Work>()
for(let n=1;n<=17;n++){
  const id='doab:'+n
  records.set(id,{id,title:'Shared title for two distinct editions',authors:['Same author'],kind:'nonfiction',
    source:'Directory of Open Access Books',url:'https://example.org/'+n,subjects:[],open:true,year:2000+n,
    isbn:'9780000000001',identifiers:['W'+n,'9780000000002'],doi:'10.1234/App'+n})
}
test('separately hosted files remain accessible even when source ISBNs coincide',()=>{
  const first=hostedSearch({q:'',source:'Hosted books',sort:'newest'},records)
  const last=hostedSearch({q:'',source:'Hosted books',sort:'newest',page:2},records)
  assert.equal(first.sourceTotal,17)
  assert.equal(first.items.length,16)
  assert.equal(first.more,true)
  assert.equal(last.more,false)
  assert.deepEqual(last.items.map(w=>w.id),['doab:1'])
  assert.equal(new Set([...first.items,...last.items].map(w=>w.id)).size,17)
})
test('hosted editions can be found by alternate ISBN, case-insensitive DOI and either provider ID',()=>{
  const search=(q:string,suggest=false)=>hostedSearch({q,suggest,source:'Hosted books'},records)
  assert.equal(search('978-0-000-00000-2').sourceTotal,17)
  assert.equal(search('10.1234/app2').items[0]?.id,'doab:2')
  assert.equal(search('DOAB:14').items[0]?.id,'doab:14')
  assert.equal(search('W1').sourceTotal,1)
  assert.equal(search('W1',true).items.length,7)
})

test('one cross-listed PDF is available by its textbook ID and counts only once',()=>{
  const work={...records.get('doab:1')!,id:'doab:32274'}
  const catalog=new Map([[work.id,work]])
  assert.equal(hostedSearch({q:'',source:'Hosted books'},catalog).sourceTotal,1)
  const t=hostedSearch({q:'OTL:803',kind:'textbook',source:'Hosted books'},catalog)
  assert.equal(t.items[0]?.kind,'textbook')
  assert.equal(t.items[0]?.id,work.id)
})
