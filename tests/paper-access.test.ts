import assert from 'node:assert/strict'
import {test, type TestContext} from 'node:test'
import {search} from '../server/catalog.js'
import {resolveSources} from '../src/discovery.js'
import {searchShelf} from '../src/shelf.js'
import type {Results, SearchInput, Work} from '../src/types.js'
import {mergePaper,pmcArticle} from '../src/paper.js'
import {lookup,rank} from '../src/query.js'
import {opening} from '../server/browse-data.js'

const doi = '10.1234/alpha', pmcid = 'PMC444456789', pmid = '111222333', alex = 'W900'
const title = 'Patterns in astronomical observations'
const url = 'https://pmc.ncbi.nlm.nih.gov/articles/'+pmcid+'/'
const input: SearchInput = {q:pmcid, kind:'paper'}
let now = Date.now()

function catalogs(t: TestContext) {
  // Simulate an unkeyed installation and advance past the NCBI pacing interval.
  delete process.env.OPENALEX_API_KEY
  t.mock.method(Date,'now',()=>now+=500)
  const hosts = new Set<string>()
  t.mock.method(globalThis,'fetch',async (request:URL) => {
    hosts.add(request.hostname)
    if (request.hostname==='api.openalex.org') {
      return Response.json({meta:{count:1},results:[{
        id:'https://openalex.org/'+alex, type:'article', title, doi, ids:{pmcid},
      }]})
    }
    assert.equal(request.hostname,'eutils.ncbi.nlm.nih.gov')
    const uid = pmcid.slice(3)
    if (request.pathname.endsWith('/esearch.fcgi'))
      return Response.json({esearchresult:{count:'1',idlist:[uid]}})
    assert.ok(request.pathname.endsWith('/esummary.fcgi'))
    return Response.json({result:{uids:[uid],[uid]:{title,articleids:[
      {idtype:'pmcid',value:pmcid},{idtype:'pmid',value:pmid},{idtype:'doi',value:doi},
    ]}}})
  })
  return hosts
}

function readable(result: Results) {
  assert.deepEqual(result.warnings,[])
  assert.deepEqual(result.items.map(w=>w.id),['doi:'+doi])
  const [work] = result.items
  assert.equal(pmcArticle(work),url)
  assert.equal(work.open,false,'An NCBI reading link does not by itself have an open license')
  assert.equal(work.pdf,undefined)
  const saved = {work,status:'Reading' as const,notes:'Review',savedAt:'2027-01-01'}
  for (const q of [doi,pmcid,'PMID:'+pmid,alex]) assert.deepEqual(searchShelf([saved],{q}),[work],q)
}

test('mixed paper search retains the live PMC article and all identifiers when OpenAlex comes first',async t=>{
  catalogs(t)
  readable(await search(input))
})

test('browser fallback preserves the OpenAlex identifier when the server delivers PMC first',async t=>{
  catalogs(t)
  const query = {...input,q:doi}
  const plan = await search(query,true)
  assert.deepEqual(plan.items.map(w=>w.url),[url])
  assert.equal(plan.direct?.[0].feed,'papers')
  readable(await resolveSources(query,plan,new AbortController().signal))
})

test('explicit paper sources stay separate after a combined search',async t=>{
  const hosts = catalogs(t)
  await search(input)
  hosts.clear()
  const oa = await search({...input,source:'OpenAlex'})
  assert.deepEqual([...hosts],['api.openalex.org'])
  assert.equal(oa.items[0].url,'https://doi.org/'+doi)
  assert.deepEqual(oa.items[0].identifiers,[alex,pmcid])
  hosts.clear()
  const pmc = await search({...input,source:'PubMed Central'})
  assert.deepEqual([...hosts],['eutils.ncbi.nlm.nih.gov'])
  assert.equal(pmc.items[0].url,url)
  assert.deepEqual(pmc.items[0].identifiers,[pmcid,'PMID:'+pmid])
})

const catalog:Work = {id:'doi:'+doi,doi,title,kind:'paper',source:'OpenAlex',open:true,
  identifiers:[alex,pmcid],authors:['A. Scholar'],year:2026,subjects:[],
  url:'https://doi.org/'+doi,pdf:'https://publisher.example.org/paper.pdf'}
const central:Work = {...catalog,source:'PubMed Central',identifiers:[pmcid,'PMID:'+pmid],url,pdf:undefined,open:false}
const query = {q:pmcid,page:1,key:lookup(pmcid,false)}

test('a PMC reading link supplements the publisher PDF without modifying cached rows',()=>{
  const before=structuredClone([catalog,central])
  assert.equal(pmcArticle(catalog),undefined)
  for(const rows of [[catalog,central],[central,catalog]]){
    const results=rank(rows,query)
    assert.equal(results.length,1)
    const [work]=results
    assert.equal(work.url,rows[0].url)
    assert.equal(work.source,rows[0].source)
    assert.equal(work.pdf,catalog.pdf)
    assert.equal(pmcArticle(work),url)
    assert.deepEqual(rank([work,...rows],query),results)
    assert.deepEqual(rank(rows,query,true),rows)
  }
  assert.deepEqual([catalog,central],before)
})

test('unrelated versions and conflicting identifiers never add links to another paper',()=>{
  const version={...central,doi:'10.1234/beta',id:'doi:10.1234/beta'}
  assert.deepEqual(rank([catalog,version],query),[catalog,version])
  for(const other of [
    {...central,kind:'nonfiction' as const},{...central,doi:version.doi},
    {...central,url:url+'?next=other'},{...central,url:url.replace(pmcid,'PMC77')},
    {...central,identifiers:[pmcid,'W99']},{...central,identifiers:['PMC77'],url:url.replace(pmcid,'PMC77')},
    {...central,identifiers:[pmcid,'PMID:12','PMID:13']},
  ]){
    assert.equal(mergePaper(catalog,other),catalog)
    assert.equal(mergePaper(other,catalog),other)
  }
  assert.equal(mergePaper({...catalog,language:'en'},{...central,language:'it'}).pmcUrl,undefined)
  assert.equal(mergePaper({...catalog,identifiers:['arXiv:1810.04805']},
    {...central,identifiers:[pmcid,'arXiv:1810.04806']}).pmcUrl,undefined)
})

test('mixed offline fallback retains the arXiv PDF and ID even when the source pages differ',async t=>{
  delete process.env.OPENALEX_API_KEY
  t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')})
  const original=structuredClone(opening)
  const q='W2963341956', kind='paper'
  for(const direct of [true,false]){
    const input={q,kind,pdf:true} as const
    const plan=await search(input,direct)
    const {items}=await resolveSources(input,plan,new AbortController().signal)
    assert.deepEqual(items.map(w=>w.pdf),['https://arxiv.org/pdf/1810.04805'])
    assert.ok(items[0].identifiers?.includes('arXiv:1810.04805'))
  }
  const explicit=(await search({q,kind,source:'OpenAlex'})).items[0]
  assert.equal(explicit.pdf,undefined)
  assert.deepEqual(explicit.identifiers,[q])
  const journal=(await search({q:'W1951724000',kind})).items[0]
  assert.match(journal.pdf!,/^https:\/\/www\.jstatsoft\.org\//)
  assert.ok(journal.identifiers?.includes('arXiv:1406.5823'))
  assert.deepEqual(opening,original)
})
