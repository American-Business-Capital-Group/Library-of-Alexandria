import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { arxiv } from '../server/arxiv.js'
import type { Query } from '../server/catalog.js'

const browse: Query = { q:'', page:1, key:{type:'text',value:''} }
const source = {id:'https://openalex.org/S4306400194'}
const merged = {
  id:'https://openalex.org/W2963341956', title:'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding',
  ids:{arxiv:'https://arxiv.org/abs/1810.04805'}, doi:'https://doi.org/10.18653/v1/N19-1423',
  authorships:[{author:{display_name:'Jacob Devlin'}}], publication_year:2019, language:'en',
}
const legacy = {
  id:'https://openalex.org/W2058122340', title:'Electric Field Effect in Atomically Thin Carbon Films',
  doi:'https://doi.org/10.1126/science.1102896', ids:{pmid:'https://pubmed.ncbi.nlm.nih.gov/15499015'},
  locations:[{source,id:'pmh:oai:arXiv.org:cond-mat/0410550'}],
}

function mockWorks(t:TestContext, results:object[]) {
  const requests: URLSearchParams[] = []
  t.mock.method(globalThis,'fetch',async (url:URL)=>{
    assert.equal(url.origin,'https://api.openalex.org')
    assert.equal(url.pathname,'/works')
    requests.push(url.searchParams)
    return Response.json({meta:{count:3316644,next_cursor:'Y3Vyc29y'},results})
  })
  return requests
}

test('arXiv browses repository copies across the full corpus, including journal DOIs and missing DOIs',async t=>{
  const requests = mockWorks(t,[merged,legacy,
    {id:'https://openalex.org/W2151128232',title:'No DOI',locations:[{source,landing_page_url:'https://arxiv.org/pdf/0707.0704v2.pdf'}]},
    {id:'https://openalex.org/W4',title:'Old location',locations:[{source,landing_page_url:'http://arxiv.org/abs/1306.2557?context=stat'}]},
    {id:'https://openalex.org/W5',title:'Unsafe',ids:{arxiv:'https://arxiv.org.example.net/abs/1306.2557'}},
    {id:'https://openalex.org/W6',title:'Bad path',locations:[{source,pdf_url:'https://arxiv.org/pdf/../admin'}]},
    {id:'https://openalex.org/W7',title:'Not in repository',locations:[{source:{id:'other'},pdf_url:'https://arxiv.org/pdf/0707.0704.pdf'}]},
  ])
  const result = await arxiv(browse)
  assert.equal(requests[0].get('corpus'),'all')
  assert.equal(requests[0].get('filter'),'locations.source.id:S4306400194')
  assert.equal(requests[0].get('per_page'),'16')
  assert.ok(requests[0].get('select')?.split(',').includes('locations'))
  assert.equal(result.total,3316644)
  assert.equal(result.more,true)
  assert.deepEqual(result.items.map(r=>r.url),['1810.04805','cond-mat/0410550','0707.0704','1306.2557'].map(id=>'https://arxiv.org/abs/'+id))
  assert.equal(result.items[0].doi,'10.18653/v1/n19-1423')
  assert.equal(result.items[1].pdf,'https://arxiv.org/pdf/cond-mat/0410550')
  assert.equal(result.items[2].id,'oa:W2151128232')
  assert.ok(result.items.every(r=>r.open && r.source==='arXiv'))
})

test('exact modern and legacy arXiv identifiers retain merged records and reject mismatches',async t=>{
  const requests = mockWorks(t,[legacy,merged])
  for (const [type,value,expected] of [
    ['arxiv','1810.04805','1810.04805'],
    ['arxiv','cond-mat/0410550v3','cond-mat/0410550'],
    ['doi','10.48550/arxiv.1810.04805','1810.04805'],
  ]) {
    const result = await arxiv({...browse,source:'arXiv',q:value,key:{type,value}})
    assert.equal(requests.at(-1)?.get('filter'),'locations.source.id:S4306400194,arxiv:'+expected)
    assert.equal(result.items.length,1)
    assert.ok(result.items[0].identifiers?.includes('arXiv:'+expected))
    assert.equal(result.items[0].pdf,'https://arxiv.org/pdf/'+expected)
  }
})

test('arXiv applies keyword and author filters, preserving the suggestion limit',async t=>{
  const requests = mockWorks(t,[merged])
  const q = 'Transformers'
  const result = await arxiv({...browse,source:'arXiv',q,key:{type:'text',value:q},
    author:'Devlin',yearFrom:2018,yearTo:2020,language:'en',subject:'Language',suggest:true})
  const filter = requests[0].get('filter')!
  for (const part of ['title.search:transformers','raw_author_name.search:devlin',
    'publication_year:2018-2020','language:en','title_and_abstract.search:language']) assert.ok(filter.includes(part))
  assert.equal(requests[0].get('per_page'),'7')
  assert.equal(result.more,false)
  assert.equal(result.nextCursor,undefined)
})
