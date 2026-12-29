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
    INSERT INTO doab_books(rowid,handle,title,credit,yr,isbn,codes,doi)
    VALUES (10001,'188218','Économie et marchés','Patel',2005,'9780123456789','0123456789','10.9876/example');`)
  db.close()
  const query={q:'',source:'Directory of Open Access Books'}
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
})
