import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { pmc } from '../server/pmc.js'
import { search, type Query } from '../server/catalog.js'

const browse: Query = { q:'', source:'PubMed Central', page:1, key:{type:'text',value:''} }
let time = Date.now()
function mockPMC(t: TestContext) {
  t.mock.method(Date, 'now', () => time+=500)
  const urls: URL[] = []
  t.mock.method(globalThis,'fetch', async (input: URL) => {
    urls.push(input)
    assert.equal(input.origin,'https://eutils.ncbi.nlm.nih.gov')
    assert.equal(input.searchParams.get('db'),'pmc')
    if (input.pathname.endsWith('/esearch.fcgi')) {
      return Response.json({esearchresult:{count:'33',idlist:['1182327','111','bad-id']}})
    }
    assert.ok(input.pathname.endsWith('/esummary.fcgi'))
    assert.equal(input.searchParams.get('id'),'1182327,111')
    return Response.json({result:{
      uids:['1182327','111'],
      '111':{title:'Wrong accession',articleids:[{idtype:'pmcid',value:'PMC222'}]},
      '1182327':{
        title:'Why most published research findings are <i>false</i>.',
        authors:[{name:'Ioannidis JP'}],fulljournalname:'PLoS medicine', pubdate:'2005 Aug',
        articleids:[{idtype:'pmcid',value:'PMC1182327'},{idtype:'pmid',value:'16060722'},
          {idtype:'doi',value:'10.1371/journal.pmed.0020124'}],
      },
    }})
  })
  return urls
}

test('PMC pages real offsets and only links records with a matching PMCID', async t => {
  const urls = mockPMC(t)
  const page = await pmc({...browse, page:2})
  assert.equal(page.total,33)
  assert.equal(page.more,true)
  assert.equal(page.items.length,1)
  const [article] = page.items
  assert.equal(article.title,'Why most published research findings are false.')
  assert.equal(article.source,'PubMed Central')
  assert.equal(article.url,'https://pmc.ncbi.nlm.nih.gov/articles/PMC1182327/')
  assert.equal(article.pdf,article.url+'pdf/')
  assert.equal(article.open,true)
  assert.deepEqual(article.identifiers,['PMC1182327','PMID:16060722'])
  const first = urls[0].searchParams
  assert.equal(first.get('retstart'),'16')
  assert.equal(first.get('retmax'),'16')
  assert.match(first.get('term')!,/\[pmcrdat\].*"open access"\[filter\].*"has pdf"\[filter\]/)
  assert.equal((await pmc({...browse, source:undefined, page:5})).more,false)
  assert.equal(urls[2].searchParams.get('retstart'),'32')
  assert.equal(urls[2].searchParams.get('retmax'),'8')
})

test('PMC distinguishes PMCID, PMID and DOI, rejecting mismatched metadata', async t => {
  const urls = mockPMC(t)
  for (const [type,value,clause] of [
    ['pmcid','1182327','1182327[UID]'], ['pmid','16060722','16060722[PMID]'],
    ['doi','10.1371/journal.pmed.0020124','"10.1371/journal.pmed.0020124"[PID]'],
  ]) {
    const page = await pmc({...browse,q:value,key:{type,value}})
    assert.equal(page.items[0].id,'doi:10.1371/journal.pmed.0020124')
    assert.equal(page.items[0].pdf,undefined)
    assert.ok(urls.at(-2)?.searchParams.get('term')?.includes(clause))
  }
  const mismatch = await pmc({...browse,q:'PMID:777',key:{type:'pmid',value:'777'}})
  assert.equal(mismatch.items.length,0)
})

test('PMC sends title, author, subject, journal, dates, language and access filters', async t => {
  const urls = mockPMC(t)
  const q = 'Why most published research findings are false'
  const page = await pmc({...browse, q, key:{type:'text',value:q}, author:'Ioannidis',
    subject:'research', publisher:'PLoS medicine', yearFrom:2004, yearTo:2006,
    language:'en', open:true, pdf:true})
  const term = urls[0].searchParams.get('term')!
  for (const clause of ['"'+q.toLowerCase()+'"[Title]', '"ioannidis*"[Author]', '"research"[Title]',
    '"plos medicine"[Journal]', '2004:2006[PDAT]', '"English"[lang]', '"open access"[filter]', '"has pdf"[filter]']) {
    assert.ok(term.includes(clause),clause)
  }
  assert.equal(page.items[0].year,2005)
  assert.equal(page.items[0].language,'en')
  const attack = 'abc"][uid] OR "open access"[filter]'
  await pmc({...browse,q:attack,key:{type:'text',value:attack}})
  assert.doesNotMatch(urls[2].searchParams.get('term')!,/\[uid\]|\[filter\]/)
})

test('the catalog accepts a PMC article URL with source and access filters', async t => {
  const urls = mockPMC(t)
  const q = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC1182327/'
  const result = await search({q,kind:'paper',source:'PubMed Central',open:true,pdf:true})
  assert.match(urls[0].searchParams.get('term')!,/1182327\[UID\]/)
  assert.equal(result.sourceTotal,33)
  assert.equal(result.items[0].url,q)
  assert.equal(result.items[0].pdf,q+'pdf/')
  assert.deepEqual(result.warnings,[])
})
