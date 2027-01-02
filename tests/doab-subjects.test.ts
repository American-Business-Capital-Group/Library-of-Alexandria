import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {search} from '../server/catalog.js'
import {catalogForReader,invalidateEditions,withEditions} from '../server/editions.js'
import {searchShelf} from '../src/shelf.js'
import {directoryUrl} from '../src/doab-access.js'
import {directorySubjects} from '../server/doab-subjects.js'
import type {Entry,SearchInput,Work} from '../src/types.js'

const source='Directory of Open Access Books'
const title='The Ethics of Medical Data Donation'
const topic='Political economy'
const identifier='doab:32527'
const work:Work={id:identifier,kind:'nonfiction',source,open:true,title,subjects:[],
  url:directoryUrl('32527'),authors:['Floridi, Luciano (ed.)'],doi:'10.1007/978-3-030-04363-6'}

test('subject metadata keeps complete labels, exact edition suffixes and independent results',()=>{
  assert.ok(directorySubjects('111573').includes('Western "classical" music'))
  assert.ok(directorySubjects('188271').includes('Business and the environment; ‘green’ approaches to business'))
  assert.equal(directorySubjects('186415').length,64)
  assert.deepEqual(directorySubjects('98693.3'),['History and Archaeology','History'])
  assert.deepEqual(directorySubjects('98693.30'),[])
  const first=directorySubjects('32527')
  first.pop()
  assert.equal(directorySubjects('32527').length,8)
  assert.equal(directorySubjects('32527',[topic]).length,8)
})

test('directory subjects combine with titles, identifiers and other filters before pages and totals',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'alexandria-topics-'))
  t.after(()=>{rmSync(dir,{recursive:true,force:true})})
  t.mock.method(globalThis,'fetch',()=>{throw Error('Local catalog only')})
  process.env.LIBRARY_BOOKS_DB=join(dir,'catalog.sqlite')
  const db=new DatabaseSync(process.env.LIBRARY_BOOKS_DB)
  db.exec(readFileSync('extras/site/drizzle/0001.sql','utf8'))
  db.exec(`INSERT INTO doab_batches VALUES ('test',25);
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<20)
    INSERT INTO doab_books(handle,title,yr) SELECT cast(n AS TEXT),'Political economy '||n,2018 FROM ids;
    INSERT INTO doab_books(handle,title,credit,yr,publisher,doi) VALUES
    ('32527','The Ethics of Medical Data Donation','Floridi, Luciano (ed.)',2019,'Springer Nature','10.1007/978-3-030-04363-6'),
    ('28002','Political economy and renewables','Occhiali, Giovanni',2019,'Springer Nature',''),
    ('98693.3','On Liberal Education','Jirsa, Jakub',2023,'Karolinum Press',''),
    ('98693.30','Different record','Jirsa, Jakub',2023,'Karolinum Press',''),
    ('27605','The empirical base of linguistics','Schütze, Carson',2016,'Language Science Press','');`)
  db.close()
  const query=(other:Partial<SearchInput>={})=>search({q:'',source,subject:topic,sort:'oldest',...other})
  const a=await query(),b=await query({page:2})
  assert.deepEqual(a.warnings,[])
  assert.equal(a.sourceTotal,22)
  assert.equal(a.more,true)
  assert.equal(b.more,false)
  assert.deepEqual(b.items.map(w=>w.id),[identifier,'doab:28002'])
  assert.equal(new Set([...a.items,...b.items].map(w=>w.id)).size,22)
  assert.equal((await query({subject:'political economies'})).sourceTotal,0)
  assert.equal((await query({publisher:'Springer',yearFrom:2019,language:'en',author:'Floridi'})).sourceTotal,1)
  assert.equal((await query({q:'DOAB:32527',subject:'medical health syst'})).sourceTotal,1)
  assert.equal((await query({q:'ethics',subject:'health philoso'})).sourceTotal,1)
  assert.equal((await query({q:'Floridi',subject:'health',sort:'relevance'})).sourceTotal,1)
  assert.equal((await query({q:'9783030043636',subject:'health'})).sourceTotal,1)
  assert.equal((await query({q:'DOAB:32527',subject:'engineering'})).sourceTotal,0)
  assert.equal((await query({q:'doab:325',suggest:true})).items[0].id,identifier)
  assert.equal((await query({q:'DOAB:32527',pdf:true})).sourceTotal,0)
  assert.equal((await query({subject:'history'})).items[0].id,'doab:98693.3')
  assert.equal((await query({subject:'history'})).sourceTotal,1)
  assert.deepEqual((await query({subject:'linguistics'})).items[0].subjects,[])
  const record=b.items[0]
  assert.ok(record.subjects.includes(topic))
  assert.equal(record.copy,undefined)
})

test('verified PDFs and previously saved directory records gain subjects without modifying notes or access',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'alexandria-topic-copies-'))
  const prior=process.env.OPENALEX_DIRECTORY
  t.after(()=>{
    invalidateEditions()
    if(prior===undefined)delete process.env.OPENALEX_DIRECTORY
    else process.env.OPENALEX_DIRECTORY=prior
    rmSync(dir,{recursive:true,force:true})
  })
  process.env.OPENALEX_DIRECTORY=dir
  mkdirSync(join(dir,'fulltext'))
  const copy={sha256:'a'.repeat(64),pages:199,bytes:827921,credit:'Test credit',
    license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/'}
  const edition={...work,url:'https://doi.org/'+work.doi,copy,subjects:['Existing topic']}
  const manifest=join(dir,'fulltext','catalog.json')
  writeFileSync(manifest,JSON.stringify([edition]))
  invalidateEditions()
  const hosted=await catalogForReader({q:'',source:'Hosted books',subject:topic,pdf:true},false,search)
  assert.deepEqual(hosted.items.map(w=>w.id),[identifier])
  assert.ok(hosted.items[0].subjects.includes('Existing topic'))
  const saved:Entry={work,notes:'Field notes',revision:'initial',status:'Reading',savedAt:'2026-12-27'}
  const original=structuredClone(saved)
  const shelf=await withEditions([saved])
  assert.equal(searchShelf(shelf,{q:'',subject:topic,pdf:true})[0]?.copy?.sha256,copy.sha256)
  assert.deepEqual(await withEditions(shelf),shelf)
  assert.deepEqual(saved,original)
  assert.deepEqual({...shelf[0],work},original)
  writeFileSync(manifest,'[]')
  invalidateEditions()
  const retired=await withEditions([saved])
  assert.equal(retired[0].work.copy,undefined)
  assert.ok(retired[0].work.subjects.includes(topic))
  const [other]=await withEditions([{...saved,work:{...work,url:'https://example.org/other'}}])
  assert.deepEqual(other.work.subjects,[])
})
