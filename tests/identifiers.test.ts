import test from 'node:test'
import assert from 'node:assert/strict'
import {localMatch, lookup, matches, type Query} from '../src/query.js'
import {openAlexClient} from '../src/openalex.js'
import {resolveSources} from '../src/discovery.js'
import {search} from '../server/catalog.js'
import type {Work} from '../src/types.js'

const input=(q:string,suggest=false):Query=>({q,suggest,page:1,key:lookup(q,suggest)})
const article:Work={id:'oa:W200',source:'OpenAlex',title:'A journal article',kind:'paper',open:true,
  url:'https://openalex.org/W200',authors:['Rosa María Gomez','Tom Smith'],subjects:[],identifiers:['PMC1182327']}

test('pasted record links preserve identifiers and drop web-only parameters',()=>{
  for(const [q,type,value] of [
    ['https://openalex.org/works/w4247665917/?ref=library','openalex','W4247665917'],
    ['https://api.openalex.org/works/W200#metadata','openalex','W200'],
    ['https://www.ncbi.nlm.nih.gov/pmc/articles/1182327','pmcid','1182327'],
    ['https://pmc.ncbi.nlm.nih.gov/articles/PMC1182327/pdf/name.pdf#page=7','pmcid','1182327'],
    ['https://pubmed.ncbi.nlm.nih.gov/123/?format=abstract','pmid','123'],
    ['https://arxiv.org/pdf/1810.04805v2.pdf#page=7','arxiv','1810.04805'],
    ['https://arxiv.org/abs/cond-mat/0410550v3?context=physics','arxiv','cond-mat/0410550'],
    ['https://doi.org/10.1000%2FTest.pdf?ref=journal','doi','10.1000/test.pdf'],
    ['https://openlibrary.org/books/OL123M/Title','olid','OL123M'],
    ['https://directory.doabooks.org/handle/20.500.12854/188218/#title','doab','188218'],
    ['ISBN 13: 978–0–89042–555–8','isbn','9780890425558'],
  ])assert.deepEqual(lookup(q,false),{type,value},q)
  for(const q of ['https://openalex.org.example.org/W200','https://arxiv.org/abs/%ZZ','https://arxiv.org@example.org/abs/1810.04805'])
    assert.equal(lookup(q,false).type,'text')
})

test('local matches preserve ID boundaries and keep contributors separate',()=>{
  assert(localMatch(article,input('W200')))
  assert(localMatch(article,input('PMCID:PMC1182327')))
  assert(localMatch(article,input('PMC1182',true)))
  assert(!localMatch(article,input('PMC1182')))
  assert(!localMatch(article,input('PMID:1182327')))
  assert(matches(article,{...input(''),author:'Gomez, Rosa'}))
  assert(!matches(article,{...input(''),author:'Rosa Smith'}))
})

test('local suggestions distinguish an incomplete record number from an exact submission',async t=>{
  t.mock.method(globalThis,'fetch',async()=>Response.json({meta:{count:0},results:[]}))
  for(const [q,source,id] of [
    ['OTL:217','Open Textbook Library','otl:2170'],
    ['OpenStax:20','OpenStax','openstax:207'],
  ]){
    const prefix=await search({q,source,suggest:true})
    assert(prefix.items.some(work=>work.id===id))
    assert(!(await search({q,source})).items.some(work=>work.id===id))
    assert.equal(prefix.more,false)
  }
  const books=await search({q:'W42476659',source:'OpenAlex',kind:'nonfiction',suggest:true})
  assert(books.items.some(w=>w.identifiers?.includes('W4247665917')))
  const author=await search({q:'',source:'Open Textbook Library',author:'Beezer, Robert'})
  assert(author.items.some(w=>w.id==='otl:5'))
})

test('an identifier search cannot label conflicting OpenAlex records with the requested number',async()=>{
  const a={id:'https://openalex.org/W91',title:'One record',type:'book',doi:'https://doi.org/10.1234/match',
    ids:{isbn:['9780890425558','9780890425572'],pmcid:'https://www.ncbi.nlm.nih.gov/pmc/articles/1182327'}}
  const b={...a,id:'https://openalex.org/W92',doi:'10.1234/unrelated',ids:{isbn:['9780000000002'],pmcid:'PMC222'}}
  const client=openAlexClient(async()=>({meta:{count:2},results:[a,b]}),false)
  for(const q of ['W91','10.1234/match','PMC1182327','9780890425572']){
    const page=await client.openAlex(input(q),true)
    assert.deepEqual(page.items.map(w=>w.identifiers?.[0]),['W91'],q)
    assert(page.items[0].identifiers?.includes('PMC1182327'))
  }
})

test('arXiv prefix suggestions use the returned accession and keep merged DOI records',async()=>{
  const calls:string[]=[]
  const client=openAlexClient(async(_,params)=>{
    calls.push(params.filter)
    const book={id:'https://openalex.org/W17',title:'An article',ids:{arxiv:'https://arxiv.org/abs/1810.04805'},doi:'10.18653/v1/n19-1423'}
    return {meta:{count:2},results:[book,{...book,id:'https://openalex.org/W18',ids:{arxiv:'1811.07865'}}]}
  },false)
  const preview=await client.arxiv(input('arXiv:1810.04',true))
  assert.match(calls[0],/doi_starts_with:10\.48550\/arxiv\.1810\.04/)
  assert.deepEqual(preview.items.map(w=>w.url),['https://arxiv.org/abs/1810.04805'])
  const exact=await client.openAlex({...input('1810.04805'),source:'OpenAlex'})
  assert.match(calls[1],/arxiv:1810\.04805/)
  assert.deepEqual(exact.items.map(w=>w.doi),['10.18653/v1/n19-1423'])
})

test('remote raw-name and abstract matches survive abbreviated metadata on both discovery paths',async t=>{
  const request={q:'',kind:'paper' as const,source:'OpenAlex',author:'John Smith',subject:'polar oceans'}
  const filters:string[]=[]
  t.mock.method(globalThis,'fetch',async(url:URL)=>{
    filters.push(url.searchParams.get('filter')!)
    return Response.json({meta:{count:1},results:[{id:'https://openalex.org/W1256',title:'Ocean flow',
      authorships:[{author:{display_name:'J. Smith'}}],primary_topic:{display_name:'Oceanography'}}]})
  })
  const result=await search(request)
  assert.equal(result.items.length,1)
  const browser=await resolveSources(request,await search(request,true),new AbortController().signal)
  assert.equal(browser.items[0]?.title,'Ocean flow')
  for(const filter of filters){
    assert.match(filter,/raw_author_name.search:john smith/)
    assert.match(filter,/title_and_abstract.search:polar oceans/)
  }
})
