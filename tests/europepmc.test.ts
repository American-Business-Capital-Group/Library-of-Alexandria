import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { Query } from '../server/catalog.js'
import { pmc } from '../server/pmc.js'

const browse: Query = {q:'', page:1, source:'PubMed Central', key:{type:'text',value:''}}
const article = {
  inPMC:'Y', pmcid:'PMC1182327', pmid:'16060722', doi:'10.1371/journal.pmed.0020124',
  title:'Why most published research findings are false.', pubYear:'2005', language:'eng',
  isOpenAccess:'Y', hasPDF:'Y', authorList:{author:[{fullName:'Ioannidis JP'}]},
  journalInfo:{journal:{title:'PLoS medicine'}}, meshHeadingList:{meshHeading:[{descriptorName:'Research Design'}]},
  fullTextUrlList:{fullTextUrl:[{url:'https://example.org/fake.pdf'}]},
}
let now = Date.now()
function mock(t:TestContext, europe:(params:URLSearchParams)=>Response) {
  t.mock.method(Date,'now',()=>now+=500)
  const calls:URL[]=[]
  t.mock.method(globalThis,'fetch',async (url:URL)=>{
    calls.push(url)
    if (url.hostname==='eutils.ncbi.nlm.nih.gov') return new Response(null,{status:429})
    assert.equal(url.origin+url.pathname,'https://www.ebi.ac.uk/europepmc/webservices/rest/search')
    assert.equal(url.searchParams.get('format'),'json')
    assert.ok(url.searchParams.get('query')?.startsWith('IN_PMC:Y AND '))
    return europe(url.searchParams)
  })
  return calls
}

test('a rate-limited PMC search falls back to actual PMC articles and carries its European cursor',async t=>{
  const calls = mock(t,p=>{
    assert.equal(p.get('resultType'),'core')
    assert.equal(p.get('pageSize'),'16')
    assert.match(p.get('query')!,/OPEN_ACCESS:Y AND HAS_PDF:Y/)
    if (p.get('cursorMark')==='*') return Response.json({
      hitCount:17,nextCursorMark:'AoIIP4im2ig1NzE3NDIzMQ==',resultList:{result:[
        article, {...article, inPMC:'N'}, {...article, inPMC:undefined, inEPMC:'Y'},
        {...article, pmcid:'PMC1/../../bad'}, {...article, hasPDF:'N'},
        {...article, isOpenAccess:'N'}, {...article,hasBook:'Y'},
      ]},
    })
    assert.equal(p.get('cursorMark'),'AoIIP4im2ig1NzE3NDIzMQ==')
    return Response.json({hitCount:17,resultList:{result:[{...article,pmcid:'PMC123',doi:null}]}})
  })
  const one = await pmc(browse)
  assert.equal(one.total,17)
  assert.equal(one.more,true)
  assert.equal(one.items.length,1)
  assert.equal(one.items[0].source,'PubMed Central')
  assert.equal(one.items[0].url,'https://pmc.ncbi.nlm.nih.gov/articles/PMC1182327/')
  assert.equal(one.items[0].pdf,one.items[0].url+'pdf/')
  const two = await pmc({...browse, page:2,cursors:{pmc:one.nextCursor}})
  assert.equal(two.items[0].id,'pmc:123')
  assert.equal(two.more,false)
  assert.deepEqual(calls.map(v=>v.hostname),['eutils.ncbi.nlm.nih.gov','www.ebi.ac.uk','www.ebi.ac.uk'])
})

test('switching providers after a snapshot seeks once via idlist, never replays page one', async t=>{
  const calls = mock(t,p=>{
    if (p.get('resultType')==='idlist') {
      assert.equal(p.get('pageSize'),'32')
      assert.equal(p.get('cursorMark'),'*')
      return Response.json({hitCount:1000,nextCursorMark:'old+cursor/ok=='})
    }
    assert.equal(p.get('pageSize'),'8')
    assert.equal(p.get('cursorMark'),'old+cursor/ok==')
    return Response.json({hitCount:1000,nextCursorMark:'next',resultList:{result:[article]}})
  })
  const next = await pmc({...browse,source:undefined,page:5})
  assert.equal(next.nextCursor,'next')
  assert.equal(calls.length,3)
  await assert.rejects(pmc({...browse,page:4000}),/429/)
  assert.equal(calls.length,4)
})

test('Europe PMC checks identifiers and metadata filters, retaining the source DOI and author',async t=>{
  const calls = mock(t,()=>Response.json({hitCount:1,resultList:{result:[article]}}))
  for (const [type,value,condition] of [
    ['pmcid','1182327','PMCID:PMC1182327'],['pmid','16060722','SRC:MED AND EXT_ID:16060722'],
    ['doi',article.doi,'DOI:"'+article.doi+'"'],
  ]) {
    const page = await pmc({...browse, q:value,key:{type,value}})
    assert.ok(calls.at(-1)?.searchParams.get('query')?.includes(condition))
    assert.equal(page.items[0].doi,article.doi)
    assert.deepEqual(page.items[0].authors,['Ioannidis JP'])
  }
  const mismatch = await pmc({...browse,q:'PMID:1',key:{type:'pmid',value:'1'}})
  assert.equal(mismatch.items.length,0)
  const result = await pmc({...browse,q:'published',key:{type:'text',value:'published'},subject:'research',
    yearFrom:2004,yearTo:2006,language:'en',publisher:'PLoS medicine',author:'Ioannidis',open:true,pdf:true})
  assert.equal(result.items.length,1)
  const query = calls.at(-1)!.searchParams.get('query')!
  for (const part of ['TITLE:"published"','AUTH:"ioannidis"','JOURNAL:"plos medicine"',
    'LANG:eng','PUB_YEAR:[2004 TO 2006]','TITLE:"research"']) assert.ok(query.includes(part),part)
})

test('malformed and failed Europe PMC responses preserve the NCBI error and cannot widen the query',async t=>{
  const calls = mock(t,()=>Response.json({error:'invalid'}))
  const q = 'test" OR IN_PMC:N OR TITLE:"'
  await assert.rejects(pmc({...browse,q,key:{type:'text',value:q}}),/429/)
  assert.doesNotMatch(calls.at(-1)!.searchParams.get('query')!,/IN_PMC:N/)
})
