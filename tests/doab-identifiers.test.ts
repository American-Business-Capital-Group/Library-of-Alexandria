import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {search} from '../server/catalog.js'

test('directory ISBN queries distinguish tagged control numbers before paging',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'alexandria-identifiers-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  t.mock.method(globalThis,'fetch',()=>{throw Error('Local directory only')})
  process.env.LIBRARY_BOOKS_DB=join(dir,'catalog.sqlite')
  const db=new DatabaseSync(process.env.LIBRARY_BOOKS_DB)
  db.exec(readFileSync('extras/site/drizzle/0001.sql','utf8'))
  // 1491950358 is both a valid ISBN-10 and, on a different row, an OCLC
  // number. FTS alone sees the same numeric token in both positions.
  db.exec(`INSERT INTO doab_batches VALUES ('test',26);
    INSERT INTO doab_books(handle,title,credit,yr,isbn,codes) VALUES
      ('900001','Maritime histories','Lane',2000,NULL,'OCLC:1103257203'),
      ('900002','Harbor atlas','Lane',2001,'9781936126460','OCLC:1491950358 9780374275631'),
      ('900003','Primary identifier','Lane',1999,'9781491950357',NULL),
      ('900004','Alternate identifier','Lane',1999,'9780374275631','OCLC:123456789 1491950358'),
      ('900005','Standalone alternate','Lane',1999,NULL,'1491950358 OCLC:987654321');
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<21)
    INSERT INTO doab_books(handle,title,credit,yr,isbn)
      SELECT cast(900100+n AS TEXT),'Navigation '||n,'Lane',2001+n,'9781491950357' FROM ids;`)
  db.close()
  const source='Directory of Open Access Books'

  await t.test('an OCLC token alone is neither an exact ISBN nor an ISBN suggestion',async()=>{
    const exact=await search({source,q:'ISBN:1103257203'})
    assert.equal(exact.sourceTotal,0)
    assert.deepEqual(exact.items,[])
    const prefix=await search({source,q:'ISBN:110325',suggest:true})
    assert.deepEqual(prefix.warnings,[])
    assert.deepEqual(prefix.items,[])
  })

  await t.test('suggestions show matching secondary ISBNs and exclude OCLC collisions',async()=>{
    const results=await search({source,q:'149195',suggest:true,sort:'title'})
    assert.deepEqual(results.items.map(w=>w.id),['doab:900004','doab:900005'])
    assert.ok(results.items.every(w=>w.isbn==='1491950358'))
    assert.ok(results.items[0].identifiers?.includes('9780374275631'))
  })

  await t.test('both equivalent forms count and paginate only the matching filtered editions',async()=>{
    for(const q of ['ISBN-10: 1-491-95035-8','9781491950357']){
      const input={source,q,author:'Lane',yearFrom:2001,sort:'oldest' as const}
      const first=await search(input)
      const last=await search({...input,page:2})
      assert.equal(first.sourceTotal,21)
      assert.equal(last.sourceTotal,21)
      assert.equal(first.items.length,20)
      assert.equal(first.more,true)
      assert.equal(last.more,false)
      const books=[...first.items,...last.items]
      assert.deepEqual(books.map(w=>w.id),Array.from({length:21},(_,i)=>'doab:'+(900101+i)))
      assert.ok(books.every(w=>w.isbn==='9781491950357'))
      const older=await search({source,q,yearTo:1999,sort:'title'})
      assert.equal(older.sourceTotal,3)
      assert.deepEqual(older.items.map(w=>w.isbn),['1491950358','9781491950357','1491950358'])
    }
  })

  await t.test('OCLC and title searches still find the corresponding tagged records',async()=>{
    for(const [q,suggest] of [['OCLC:1491950358',false],['OCLC:149195',true]] as const){
      const found=await search({source,q,suggest})
      assert.deepEqual(found.items.map(w=>w.id),['doab:900002'])
      assert.ok(found.items[0].identifiers?.includes('OCLC:1491950358'))
    }
    const byTitle=await search({source,q:'Maritime histories'})
    assert.deepEqual(byTitle.items.map(w=>w.id),['doab:900001'])
    assert.equal(byTitle.items[0].isbn,undefined)
    assert.ok(byTitle.items[0].identifiers?.includes('OCLC:1103257203'))
  })
})
