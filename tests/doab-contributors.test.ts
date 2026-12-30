import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {search} from '../server/catalog.js'
import {withEditions} from '../server/editions.js'
import {contributorHandles,directoryContributors} from '../server/doab-contributors.js'
import {searchShelf} from '../src/shelf.js'
import {bibTeX} from '../src/credits.js'
import type {Entry} from '../src/types.js'

test('Supplemental credits preserve all roles, long lists and previously empty primary credits',()=>{
  const large=directoryContributors('80543','Kraft, Jiří').contributors!
  assert.equal(large.authors.length,145)
  assert.deepEqual(large.editors,['Klímová, Viktorie','Žítek, Vladimír'])
  assert.equal(directoryContributors('71244','').contributors?.editors.length,4)
  assert.deepEqual(directoryContributors('116985','Example'),{})
  assert.deepEqual(directoryContributors('41989.2','Example'),{})
  assert.ok(contributorHandles('Zitek Vlad').includes('80543'))
  assert.ok(contributorHandles('Claire Bendix').includes('100442'))
  assert.ok(!contributorHandles('Baug Kirsi').includes('188372'))
  assert.ok(!contributorHandles('Irene Åslaug').includes('188372'))
  assert.deepEqual(contributorHandles('  ---  '),[])
})

test('DOAB primary and supplementary matches share counts, facets, ordering and paging',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'alexandria-credits-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  t.mock.method(globalThis,'fetch',()=>{throw Error('Local test only')})
  process.env.LIBRARY_BOOKS_DB=join(dir,'catalog.sqlite')
  const db=new DatabaseSync(process.env.LIBRARY_BOOKS_DB)
  db.exec(readFileSync('extras/site/drizzle/0001.sql','utf8'))
  db.exec(`INSERT INTO doab_batches VALUES ('test',25);
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<20)
    INSERT INTO doab_books(handle,title,credit,yr) SELECT '99999'||n,'Example '||n,'Baug, Another',2020 FROM ids;
    INSERT INTO doab_books(handle,title,credit,yr,publisher) VALUES
      ('188372','Crown, Church, and Convent','Ommundsen, Åslaug (ed.)',2026,'Brepols'),
      ('186866.3','Dotted edition','Green, Sarah (ed.)',2022,'Publisher'),
      ('186866.31','Unrelated edition','Green, Sarah (ed.)',2023,'Publisher'),
      ('188371','Dentistry and Gupta','Gohilot, Avinash',2025,'Publisher'),
      ('71244','Uncredited','',2025,'Publisher');`)
  db.close()
  const directory={source:'Directory of Open Access Books',q:''}
  for(const request of [{q:'Baug'},{author:'Baug'},{q:'Baug',author:'Baug'},{q:'Baug',sort:'title' as const}]){
    const first=await search({...directory,...request})
    const next=await search({...directory,...request,page:2})
    assert.equal(first.sourceTotal,21)
    assert.equal(first.more,true)
    assert.equal(next.more,false)
    assert.equal(next.items.length,1)
    assert.equal(new Set([...first.items,...next.items].map(w=>w.id)).size,21)
  }
  const filter={...directory,q:'Crown',author:'Irene Bau',publisher:'Brepols',yearFrom:2026,language:'en'}
  const single=await search(filter)
  assert.equal(single.sourceTotal,1)
  assert.equal(single.items[0].id,'doab:188372')
  assert.equal((await search({...filter,yearFrom:2027})).sourceTotal,0)
  assert.equal((await search({...filter,language:'fr'})).sourceTotal,0)
  assert.equal((await search({...filter,author:'Kirsi Baug'})).sourceTotal,0)
  assert.equal((await search({...directory,q:'DOAB:188372',author:'Irene Baug'})).sourceTotal,1)
  assert.equal((await search({...directory,q:'Irene Bau',suggest:true})).items[0].id,'doab:188372')
  assert.equal((await search({...directory,q:'Irene Baug',author:'Åslaug',publisher:'Brepols'})).sourceTotal,1)
  assert.equal((await search({...directory,q:'Ilana Gershon',author:'Sarah Green'})).items[0].id,'doab:186866.3')
  assert.equal((await search({...directory,q:'Gupta'})).sourceTotal,1)
  assert.equal((await search({...directory,q:'Maier Carina'})).items[0].id,'doab:71244')
  // Recreate a shelf saved before contributors were available. No rewrite.
  const work={...single.items[0],contributors:undefined}
  const entry:Entry={work,notes:'Private shelf note',status:'Reading',savedAt:'2024-05-06T12:00:00Z',revision:'initial'}
  const shelf=await withEditions([entry])
  assert.equal(shelf[0].notes,entry.notes)
  assert.equal(shelf[0].revision,entry.revision)
  assert.equal(work.contributors,undefined)
  assert.deepEqual(shelf[0].work.contributors,single.items[0].contributors)
  assert.equal(searchShelf(shelf,{q:'irene',author:'salonen'}).length,1)
  assert.equal(searchShelf(shelf,{q:'note',author:'Irene Salonen'}).length,0)
  assert.match(bibTeX([shelf[0].work]),/editor = \{Ommundsen, Åslaug and Baug, Irene and Salonen, Kirsi\}/)
  const manual=await withEditions([{...entry,work:{...work,url:'https://example.org/edition'}}])
  assert.equal(manual[0].work.contributors,undefined)
})
