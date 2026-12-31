import test from 'node:test'
import assert from 'node:assert/strict'
import {matchesLive, openAlexClient} from '../src/openalex.js'
import {lookup, type Query} from '../src/query.js'

const input=(q:string,publisher?:string):Query=>({q,page:1,key:lookup(q,false),publisher})
const venue='Journal of Applied Mechanics', host='Cambridge University Press'
const record={
  id:'https://openalex.org/W91',title:'Mechanics',type:'book',doi:'10.1234/record',
  ids:{isbn:['9780890425558']},primary_location:{source:{display_name:venue,host_organization_name:host}},
}

test('source lookup accepts separated journal terms and ignores partial matches',async()=>{
  const calls:string[]=[]
  const client=openAlexClient(async(base,params)=>{
    if(base.endsWith('/autocomplete/sources'))return {results:[
      {id:'https://openalex.org/S10',display_name:venue},
      {id:'https://openalex.org/S11',display_name:'Journal of Biology'},
    ]}
    calls.push(params.filter)
    return {meta:{count:1},results:[{...record,type:'article'}]}
  },false)
  const query=input('Mechanics','mechanics journal')
  const page=await client.openAlex(query)
  assert.equal(calls.length,1)
  assert.match(calls[0],/primary_location\.source\.id:S10(?:,|$)/)
  assert.deepEqual(page.items.filter(w=>matchesLive(w,query)).map(w=>w.publisher),[venue])
})

test('identifier searches match a complete publisher filter within the host or venue alone',async()=>{
  const client=openAlexClient(async(base)=>{
    assert.equal(base,'https://api.openalex.org/works')
    return {meta:{count:1},results:[record]}
  },false)
  for(const q of ['W91','10.1234/record','9780890425558']){
    for(const [term,expected] of [['Press, Cámbridge',host],['applied journal',venue],['journal press',undefined],[undefined,venue]]){
      const query=input(q,term)
      const page=await client.openAlex(query,true)
      assert.deepEqual(page.items.filter(w=>matchesLive(w,query)).map(w=>w.publisher),expected?[expected]:[],q+' '+term)
    }
  }
})

test('merged arXiv papers retain a matching publication name or the repository default',async()=>{
  const paper={...record,type:'article',ids:{arxiv:'1810.04805'}}
  const client=openAlexClient(async()=>({meta:{count:1},results:[paper]}),false)
  for(const fetch of [client.arxiv,client.openAlex]){
    for(const [term,expected] of [['Cambridge Press',host],['Journal Mechanics',venue],['Cambridge Mechanics',undefined],['arXiv','arXiv'],[undefined,'arXiv']]){
      const query={...input('arXiv:1810.04805',term),source:'arXiv'}
      const page=await fetch(query)
      assert.deepEqual(page.items.filter(w=>matchesLive(w,query)).map(w=>w.publisher),expected?[expected]:[],term)
    }
  }
})
