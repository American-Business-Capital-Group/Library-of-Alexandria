import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {search} from '../server/catalog.js'
import {extraIsbns,isbnHandles} from '../server/doab-isbns.js'
import {withEditions} from '../server/editions.js'
import {searchShelf} from '../src/shelf.js'
import type {Entry} from '../src/types.js'

test('supplemental ISBNs do not cross edition boundaries',()=>{
  assert.deepEqual(extraIsbns('188206'),['9781805119180','9781805119203'])
  assert.deepEqual(isbnHandles(['9782870193136']),['99927.4'])
  assert.deepEqual(isbnHandles(['9781787356245']),[]) // ambiguous in this export
  assert.deepEqual(isbnHandles(['97818051192']),[])
  assert.ok(isbnHandles(['97818051192'],true).includes('188206'))
  assert.ok(isbnHandles(['978'],true).length>128)
})

test('publisher ISBNs support exact search, typeahead, filters and existing bookshelves',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'alexandria-isbns-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  t.mock.method(globalThis,'fetch',()=>{throw Error('Local directory only')})
  process.env.LIBRARY_BOOKS_DB=join(dir,'catalog.sqlite')
  const db=new DatabaseSync(process.env.LIBRARY_BOOKS_DB)
  db.exec(readFileSync('extras/site/drizzle/0001.sql','utf8'))
  db.exec(`INSERT INTO doab_batches VALUES ('test',4);
    INSERT INTO doab_books(handle,title,credit,yr,isbn,codes,publisher) VALUES
    ('35798','Constructing Roma Migrants','Magazzini, Tina (ed.)',2019,NULL,'OCLC:1103257203','Springer Nature'),
    ('188206','Authors at Work','Ferrand, Nathalie (ed.)',2026,'9781805119197','9781805119227 9781805119210','Open Book Publishers'),
    ('99927.4','Dotted edition','Author',2020,NULL,NULL,'Press'),
    ('99927.40','Different edition','Author',2020,NULL,NULL,'Press');`)
  db.exec(`INSERT INTO doab_batches VALUES ('imprints',2);
    INSERT INTO doab_books(handle,title,credit,yr,isbn,codes,publisher,doi,pdf) VALUES
    ('27605','The empirical base of linguistics','Carson T. Schütze',2016,'9783946234043',
      'OCLC:945783708','Language Science Press','10.26530/oapen_603356','https://example.org/book.pdf'),
    ('32527','The Ethics of Medical Data Donation','Jenny Krutzinna',2019,'',
      'OCLC:1083307414','Springer','10.1007/978-3-030-04363-6','');`)
  db.close()
  const source='Directory of Open Access Books'
  const filter={source,q:'ISBN-10: 1-80511-920-6',author:'Ferrand',yearFrom:2026,publisher:'Open Book'}
  const {items:[book],sourceTotal,warnings}=await search(filter)
  assert.deepEqual(warnings,[])
  assert.equal(sourceTotal,1)
  assert.equal(book.id,'doab:188206')
  assert.equal(book.isbn,'9781805119203')
  assert.ok(book.identifiers?.includes('9781805119180'))
  assert.ok(book.identifiers?.includes('9781805119197'))
  assert.equal((await search({...filter,yearFrom:2027})).sourceTotal,0)
  assert.equal((await search({...filter,page:2})).items.length,0)
  const incomplete=await search({...filter,q:'978180511920'})
  assert.equal(incomplete.items.length,0)
  assert.match(incomplete.warnings[0],/complete ISBN/)
  assert.equal((await search({...filter,q:'978180511920',suggest:true})).items[0].isbn,book.isbn)
  assert.equal((await search({source,q:'Authors at Work'})).items[0].isbn,'9781805119197')
  assert.deepEqual((await search({source,q:'9782870193136'})).items.map(w=>w.id),['doab:99927.4'])
  const broad=await search({source,q:'978',suggest:true,sort:'oldest'})
  assert.deepEqual(broad.items.map(w=>w.id),['doab:27605','doab:35798','doab:32527','doab:99927.4','doab:188206'])
  const digital={source,q:'ISBN-10: 3-946234-02-X',pdf:true,yearTo:2016}
  const result=await search(digital)
  assert.equal(result.sourceTotal,1)
  const [linguistics]=result.items
  assert.equal(linguistics.id,'doab:27605')
  assert.equal(linguistics.isbn,'9783946234029')
  assert.equal(linguistics.doi,'10.26530/oapen_603356')
  assert.ok(linguistics.identifiers?.includes('9783946234043'))
  assert.equal((await search({...digital,q:'978394623402',suggest:true})).items[0]?.isbn,linguistics.isbn)
  assert.equal((await search({...digital,q:'9783946234043'})).items[0]?.isbn,'9783946234043')
  assert.equal((await search({...digital,q:'9783030043636',yearTo:2019})).sourceTotal,0)
  const [ethics]=(await search({source,q:'9783030043636'})).items
  assert.equal(ethics.id,'doab:32527')
  assert.ok(ethics.identifiers?.includes('OCLC:1083307414'))
  assert.equal(ethics.copy,undefined)
  const {items:[imprint]}=await search({source,q:'978-3-030-11373-5',language:'en'})
  assert.equal(imprint.id,'doab:35798')
  assert.equal(imprint.isbn,'9783030113735')
  assert.ok(imprint.identifiers?.includes('OCLC:1103257203'))
  assert.equal(imprint.copy,undefined)

  const work={...imprint,isbn:undefined,identifiers:['DOAB:35798','OCLC:1103257203']}
  const entry:Entry={work,notes:'Chapter 3',status:'Reading',savedAt:'2024-05-06T12:00:00Z',revision:'initial'}
  const shelf=await withEditions([entry])
  assert.equal(shelf[0].revision,entry.revision)
  assert.equal(shelf[0].notes,entry.notes)
  assert.equal(shelf[0].work.isbn,imprint.isbn)
  assert.equal(searchShelf(shelf,{q:'3030113736'}).length,1)
  assert.equal(searchShelf(shelf,{q:'OCLC:1103257203'}).length,1)
  assert.equal(searchShelf(shelf,{q:'ISBN:1103257203'}).length,0)
  assert.equal(entry.work.isbn,undefined)
  assert.deepEqual(await withEditions(shelf),shelf)
  const [other]=await withEditions([{...entry,work:{...work,url:'https://example.org/different'}}])
  assert.equal(other.work.isbn,undefined)
})
