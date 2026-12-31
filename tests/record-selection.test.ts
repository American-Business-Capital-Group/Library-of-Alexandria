import assert from 'node:assert/strict'
import {test} from 'node:test'
import {lookup,suggestedIdentifier,type Query} from '../src/query.js'
import {searchShelf} from '../src/shelf.js'
import {openAlexClient} from '../src/openalex.js'
import {search} from '../server/catalog.js'
import type {Work} from '../src/types.js'

const item:Work={id:'doi:10.1234/review',doi:'10.1234/review',source:'OpenAlex',kind:'paper',title:'Methods',
  authors:[],subjects:[],url:'https://example.org/paper',open:true,identifiers:[
    'W123','PMID:26918975','PMC1182327','arXiv:1810.04805','arXiv:cond-mat/0410550v3']}
const book:Work={...item,id:'ol:OL789W',kind:'nonfiction',source:'Open Library',identifiers:['OL789W','OL456M','LCCN:2011027143']}
const preview=(w:Work,q:string)=>suggestedIdentifier(w,lookup(q,true))
const find=(w:Work,q:string,suggest=false)=>searchShelf([{work:w,notes:'Private annotation',status:'Finished',savedAt:'2026-10-01'}],{q,suggest})

test('paper, work and edition suggestions resolve back to the same saved record',()=>{
  for(const [work,q,id] of [
    [item,'PMID:26918','PMID:26918975'],[item,'pmcid:PMC1182','PMC1182327'],
    [item,'https://pubmed.ncbi.nlm.nih.gov/26918975/','PMID:26918975'],
    [item,'https://pmc.ncbi.nlm.nih.gov/articles/PMC1182327/','PMC1182327'],
    [item,'arXiv:1810.0480','arXiv:1810.04805'],[item,'arXiv:COND-MAT/041','arXiv:cond-mat/0410550'],
    [book,'OL78','OL789W'],[book,'olid:ol45','OL456M'],[book,'LCCN:201102','LCCN:2011027143'],
    [book,'https://openlibrary.org/books/OL456M/Methods','OL456M'],
    [book,'https://lccn.loc.gov/2011027143','LCCN:2011027143']
  ] as const){
    assert.deepEqual(find(work,q,true),[work],q)
    assert.equal(preview(work,q),id,q)
    assert.deepEqual(find(work,id),[work],id)
  }
  assert.equal(preview({...item,id:'pmc:10901',identifiers:[]},'PMC109'),'PMC10901')
  assert.equal(preview({...item,identifiers:['PMCID:PMC10902']},'PMC109'),'PMC10902')
  assert.equal(preview({...item,identifiers:['PMID:12345','PMID:123']},'PMID:123'),'PMID:123')
  assert.equal(preview({...book,identifiers:['LCCN:12345','LCCN:123']},'LCCN:123'),'LCCN:123')
  assert.equal(preview(book,'OL789W'),'OL789W')
  assert.deepEqual(find(book,'OL45'),[])
  assert.deepEqual(find(item,'arXiv:1810.0480'),[])
})

test('malformed identifiers never turn into a clickable identifier match',()=>{
  const bad={...item,identifiers:['PMID:268x','PMCxxxx','PMCID:PMC130/4','arXiv:1810.04junk','OL123W?q','LCCN:2019?']}
  for(const q of ['PMID:26','PMC130','arXiv:1810.04','OL123','LCCN:2019','PMC26918','PMID:11823']){
    assert.equal(preview(bad,q),undefined,q)
    assert.deepEqual(find(bad,q,true),[],q)
  }
  assert.equal(preview(item,'PMC26918'),undefined)
  assert.equal(preview(item,'PMID:11823'),undefined)
  assert.equal(preview(book,'OCLC:201102'),undefined)
  assert.equal(preview(book,'Methods'),undefined)
  assert.equal(lookup('https://lccn.loc.gov.example.net/2011027143',true).type,'text')
})

test('modern arXiv previews keep the fourth fractional digit searchable while older numbers stay exact',async()=>{
  let filter=''
  const client=openAlexClient(async(_,p)=>{
    filter=p.filter
    const record=(id:number,accession:string)=>({id:'https://openalex.org/W'+id,title:'Methods',ids:{arxiv:accession}})
    return {meta:{count:3},results:[record(1,'1810.04805'),record(2,'1810.04815'),record(3,'1412.1234')]}
  },false)
  for(const method of [client.openAlex,client.arxiv]){
    const run=(q:string,suggest:boolean)=>{
      const i:Query={q,suggest,key:lookup(q,suggest),page:1,source:method===client.arxiv?'arXiv':'OpenAlex'}
      return method(i)
    }
    const previewPage=await run('1810.0480',true)
    assert.match(filter,/doi_starts_with:10\.48550\/arxiv\.1810\.0480/)
    assert.deepEqual(previewPage.items.map(w=>w.id),['oa:W1'])
    assert.deepEqual((await run('1810.0480',false)).items,[])
    assert.deepEqual((await run('1810.04805',false)).items.map(w=>w.id),['oa:W1'])
    assert.match(filter,/arxiv:1810\.04805/)
    assert.deepEqual((await run('1412.1234',true)).items.map(w=>w.id),['oa:W3'])
    assert.match(filter,/arxiv:1412\.1234/)
  }
})

test('Open Library previews match verified work and edition prefixes separately',async t=>{
  const source='Open Library'
  let query=''
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    query=url.searchParams.get('q')!
    const doc={key:'/works/OL88801W',edition_key:['OL987M','OL88803M'],subject:['Science'],title:'Field research'}
    return Response.json({numFound:3,docs:[doc,{...doc,key:'/works/OL112W',edition_key:['OL88802M']},
      {...doc,key:'/works/OL127W',edition_key:['OL88803broken']}]})
  })
  const page=await search({q:'OL888',suggest:true,source})
  assert.match(query,/key:\/works\/OL888\* OR edition_key:OL888\*/)
  assert.deepEqual(page.items.map(w=>preview(w,'OL888')),['OL88801W','OL88802M'])
  const incomplete=await search({q:'OL888',source})
  assert.deepEqual(incomplete.items,[])
  assert.match(incomplete.warnings[0],/Open Library/)
})
