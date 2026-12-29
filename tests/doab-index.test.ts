import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {search} from '../server/catalog.js'

test('DOAB indexes the entire export past page 500 and distinguishes chapter links', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'alexandria-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  t.mock.method(globalThis,'fetch',()=>{throw Error('Do not leave the local index')})
  process.env.LIBRARY_BOOKS_DB=join(dir,'catalog.sqlite')
  const db=new DatabaseSync(process.env.LIBRARY_BOOKS_DB)
  db.exec(readFileSync('extras/site/drizzle/0001.sql','utf8'))
  db.exec(`INSERT INTO doab_batches VALUES ('test',10001);
    WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<10000)
    INSERT INTO doab_books(rowid,handle,title) SELECT n,cast(n AS TEXT),'Example '||n FROM ids;
    UPDATE doab_books SET handle='98693.3' WHERE rowid=200;
    UPDATE doab_books SET isbn='9781936126460', credit='Walker',yr=2010 WHERE rowid BETWEEN 1 AND 21;
    UPDATE doab_books SET codes='9780374275631 193612646X', credit='Walker',yr=1999 WHERE rowid=22;
    UPDATE doab_books SET isbn='9781936126460',credit='Smith' WHERE rowid=23;
    UPDATE doab_books SET publisher='Cambridge University Press',title='Early childhood education '||rowid WHERE rowid<=23;
    UPDATE doab_books SET codes='9780374275631 OCLC:889521691' WHERE rowid IN (1,2);
    UPDATE doab_books SET codes='OCLC:8895216910 9780374275631' WHERE rowid=3;
    UPDATE doab_books SET codes='OCLC:123456789 889521691' WHERE rowid=4;
    UPDATE doab_books SET doi='10.1007/978-3-031-1'||rowid WHERE rowid<=7;
    UPDATE doab_books SET doi='10.1007/978-031-3-1'||rowid WHERE rowid BETWEEN 8 AND 20;
    INSERT INTO doab_books(rowid,handle,title,credit,yr,isbn,codes,doi)
    VALUES (10001,'188218','Économie et marchés','Patel',2005,'9780123456789','0123456789','10.9876/example');`)
  db.close()
  const query={q:'',source:'Directory of Open Access Books'}
  // Two letters use the local catalog. Longer text on All must include
  // directory results even when the live sources cannot respond.
  const short=await search({q:'Ec',suggest:true})
  assert.ok(short.items.some(w=>w.id==='doab:188218'))
  assert.ok(short.items.length<=7)
  assert.deepEqual(short.warnings,[])
  assert.equal((await search({...query,q:'Ec',suggest:true})).items[0]?.id,'doab:188218')
  const longer=await search({q:'Economie et mar',suggest:true,author:'Patel',yearTo:2005,pdf:false})
  assert.ok(longer.items.some(w=>w.id==='doab:188218'))
  assert.equal(longer.more,false)
  assert.equal((await search({q:'Ec',suggest:true,open:true})).items.some(w=>w.id==='doab:188218'),false)
  assert.equal((await search({q:'Ec',suggest:true,kind:'paper'})).items.some(w=>w.id==='doab:188218'),false)
  const linked=await search({...query,q:'https://directory.doabooks.org/handle/20.500.12854/98693.3'})
  assert.equal(linked.items[0]?.id,'doab:98693.3')
  assert.equal((await search({...query,q:'DOAB:98693'})).items.length,0)
  const last=await search({...query,page:501})
  assert.equal(last.sourceTotal,10001)
  assert.equal(last.more,false)
  assert.equal(last.items.length,1)
  assert.equal(last.items[0].open,false)
  for(const q of ['DOAB:188218','https://directory.doabooks.org/handle/20.500.12854/188218','Economie','10.9876/example','0123456789']){
    const found=await search({...query,q})
    assert.equal(found.items[0]?.id,'doab:188218',q)
  }
  assert.equal((await search({...query,q:'patel',open:true})).items.length,0)
  assert.equal((await search({...query,author:'Patel',yearFrom:1990})).items.length,1)
  assert.equal((await search({...query,q:'DOAB:18821',suggest:true})).items[0]?.id,'doab:188218')
  assert.equal((await search({...query,q:'DOAB:18821'})).items.length,0)
  const exact={...query,q:'ISBN-10: 1-936126-46-X',author:'Walker',sort:'oldest' as const}
  const first=await search(exact)
  const second=await search({...exact,page:2})
  assert.equal(first.sourceTotal,22)
  assert.equal(first.items[0].isbn,'193612646X')
  assert.equal(first.more,true)
  assert.equal(second.items.length,2)
  assert.equal(second.more,false)
  assert.equal(new Set([...first.items,...second.items].map(w=>w.id)).size,22)
  const long=await search({...exact,q:'9781936126460'})
  assert.equal(long.sourceTotal,22)
  assert.equal(long.items[0].id,'doab:22')
  assert.equal((await search({...exact,yearFrom:2000})).sourceTotal,21)
  assert.equal((await search({...query,q:'9781936126'})).sourceTotal,0)
  assert.equal((await search({...query,q:'9781936126',suggest:true})).items.length,7)
  const control=await search({...query,q:'OCLC:889521691'})
  assert.equal(control.sourceTotal,2)
  assert.deepEqual(control.items.map(w=>w.id).sort(),['doab:1','doab:2'])
  assert.equal((await search({...query,q:'OCLC:88952'})).sourceTotal,0)
  assert.equal((await search({...query,q:'OCLC:88952',suggest:true})).items.length,3)
  assert.equal((await search({...query,q:'https://search.worldcat.org/title/889521691'})).sourceTotal,2)
  const doi=await search({...query,q:'10.1007/978-3-031-1',suggest:true})
  assert.equal(doi.items.length,7)
  assert.ok(doi.items.every(w=>w.doi?.startsWith('10.1007/978-3-031-1')))
  const filtered={...query,publisher:'Cambridge Press',subject:'early education'}
  const page1=await search(filtered)
  const page2=await search({...filtered,page:2})
  assert.equal(page1.sourceTotal,23)
  assert.equal(page1.items.length,20)
  assert.equal(page2.items.length,3)
  assert.equal(new Set([...page1.items,...page2.items].map(w=>w.id)).size,23)
  assert.equal((await search({...filtered,publisher:'Cambridge Health'})).sourceTotal,0)
})
