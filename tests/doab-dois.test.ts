import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {search} from '../server/catalog.js'
import {hostedSearch,matchBook} from '../server/editions.js'
import {bibTeX,citation} from '../src/credits.js'
import {lookup,suggestedIdentifier} from '../src/query.js'
import {searchShelf} from '../src/shelf.js'
import type {Entry,Work} from '../src/types.js'

const source='Directory of Open Access Books'
const publisher='10.17169/langsci.b89.100'
const book:Work={
  id:'doab:27605',source,kind:'nonfiction',title:'The empirical base of linguistics',
  authors:['Carson T. Schütze'],subjects:[],open:true,doi:'10.26530/oapen_603356',
  url:'https://directory.doabooks.org/handle/20.500.12854/27605',
}
const dated:Work={...book,id:'doab:174275',doi:'10.38107/072.',title:'Das Recht auf angemessene Wohnung',
  url:'https://directory.doabooks.org/handle/20.500.12854/174275'}
const link='10.7551/mitpress/12366.001.0001'
const linked:Work={...book,id:'doab:78594',doi:undefined,title:'Wikipedia @ 20',
  url:'https://directory.doabooks.org/handle/20.500.12854/78594'}
const entry=(work:Work):Entry=>({work,status:'Reading',notes:publisher,savedAt:'2027-01-01'})

test('reviewed book DOIs and matched directory links resolve before counts, filtering and pagination',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'alexandria-doi-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  t.mock.method(globalThis,'fetch',()=>{throw Error('Local directory only')})
  process.env.LIBRARY_BOOKS_DB=join(dir,'catalog.sqlite')
  const db=new DatabaseSync(process.env.LIBRARY_BOOKS_DB)
  db.exec(readFileSync('extras/site/drizzle/0001.sql','utf8'))
  const add=db.prepare('INSERT INTO doab_books(handle,title,credit,yr,doi,publisher,pdf) VALUES(?,?,?,?,?,?,?)')
  add.run('27605',book.title,book.authors[0],2016,book.doi!,'Language Science Press','https://example.org/book.pdf')
  add.run('27605.1','Different edition','Other',2016,book.doi!,'Another','')
  add.run('174275',dated.title,'Other',2026,dated.doi!,'Press','')
  add.run('78594',linked.title,'Author',2020,'','MIT Press','')
  add.run('70740.2','Dotted handle','Author',2018,null,'Press','')
  add.run('70740.20','Neighbor','Author',2019,null,'Press','')
  add.run('78607','Conflicting primary','Author',2020,'10.1234/elsewhere','Press','')
  add.run('992','Same prefix','Other',2019,publisher+'0','Press','')
  db.close()
  const query={source,q:'https://doi.org/'+publisher.toUpperCase()+'?ref=link'}
  const response=await search(query)
  assert.deepEqual(response.warnings,[])
  assert.equal(response.sourceTotal,1)
  assert.equal(response.items[0].id,book.id)
  assert.equal(response.items[0].doi,book.doi)
  assert.equal(response.items[0].copy,undefined)
  assert.equal((await search({...query,author:'Schütze',publisher:'Language Science',yearFrom:2016,pdf:true})).sourceTotal,1)
  assert.equal((await search({...query,yearFrom:2017})).sourceTotal,0)
  assert.equal((await search({...query,page:2})).items.length,0)
  assert.equal((await search({source,q:book.doi!})).sourceTotal,2)
  assert.equal((await search({source,q:publisher.slice(0,-1)})).sourceTotal,0)
  const suggested=await search({source,q:publisher.slice(0,-1),suggest:true,sort:'oldest'})
  assert.deepEqual(suggested.items.map(w=>w.id),[book.id,'doab:992'])
  assert.equal((await search({source,q:'10.38107/072',suggest:true})).items.length,1)
  assert.equal((await search({source,q:'10.38107/072'})).items[0]?.id,dated.id)
  assert.equal((await search({source,q:'10.38107/072..'})).sourceTotal,0)
  assert.equal((await search({source,q:link})).items[0]?.id,linked.id)
  assert.deepEqual((await search({source,q:'10.1515/9781772125559'})).items.map(w=>w.id),['doab:70740.2'])
  assert.equal((await search({source,q:'10.7551/mitpress/13474.001.0001'})).sourceTotal,0)
  assert.equal((await search({source,q:link,pdf:true})).sourceTotal,0)
})

test('older bookshelf records and suggestions use the additional DOI without changing their source',()=>{
  const shelf=[book,dated,linked].map(entry)
  const unchanged=structuredClone(shelf)
  for(const [work,code] of [[book,publisher],[dated,'10.38107/072'],[linked,link]] as const){
    for(const q of [code,'DOI:'+code.toUpperCase(),'https://doi.org/'+code]){
      assert.deepEqual(searchShelf(shelf,{q}),[work])
    }
    const prefix=code.slice(0,-1)
    assert.deepEqual(searchShelf(shelf,{q:prefix,suggest:true}),[work])
    assert.deepEqual(searchShelf(shelf,{q:prefix}),[])
    assert.equal(suggestedIdentifier(work,lookup(code,true)),code)
    assert.equal(suggestedIdentifier(work,lookup(prefix,true)),code)
    if(work.doi)assert.deepEqual(searchShelf(shelf,{q:work.doi}),[work])
  }
  assert.equal(suggestedIdentifier(dated,lookup(dated.doi!,true)),dated.doi)
  assert.ok(citation(dated).endsWith('https://doi.org/10.38107/072'))
  assert.ok(bibTeX([book]).includes('doi = {'+publisher+'}'))
  assert.deepEqual(shelf,unchanged)
})

test('no DOI expansion from a work title, note, figure credit, other edition or changed file',()=>{
  const decoys:Work[]=[
    {...book,source:'OpenAlex'}, {...book,kind:'paper'}, {...book,doi:'10.1234/other'},
    {...book,url:'https://example.org/other'}, {...book,id:'doab:27605.1'},
    {...book,id:'doab:123',title:publisher,identifiers:['DOI:'+publisher]},
    {...linked,doi:'10.1234/existing'},
  ]
  for(const q of [publisher,link,'10.20730/200003074','10.18419/opus-11028']){
    assert.deepEqual(searchShelf(decoys.map(entry),{q}),[])
    assert.deepEqual(decoys.map(w=>suggestedIdentifier(w,lookup(q,true))).filter(Boolean),[])
  }
})

test('hosted publisher DOI requires the verified bytes and cannot grant cross-catalog file access',()=>{
  const copy={sha256:'6099953150884e049b8c9e1b04fcfbece7ed8017cdc1767f67bfacd2f20d7c02',
    pages:100,bytes:1000,license:'CC BY',credit:'Publisher',licenseUrl:'https://creativecommons.org/licenses/by/4.0/'}
  const hosted={...book,copy,url:'https://doi.org/'+book.doi,identifiers:['W4233580076']}
  const records=new Map([[book.id,hosted]])
  const found=hostedSearch({q:publisher,pdf:true},records)
  assert.equal(found.sourceTotal,1)
  assert.equal(found.items[0].doi,book.doi)
  assert.equal(found.items[0].copy?.sha256,copy.sha256)
  assert.equal(searchShelf([entry(hosted)],{q:publisher,source:'Hosted books'}).length,1)
  const keys={openalex:'W4233580076',title:book.title,doi:publisher}
  assert.equal(matchBook(keys,records),undefined)
  assert.equal(matchBook({...keys,doi:book.doi},records),copy)
  const changed={...hosted,copy:{...copy,sha256:'f'.repeat(64)}}
  assert.equal(hostedSearch({q:publisher},new Map([[book.id,changed]])).sourceTotal,0)
  assert.equal(hostedSearch({q:book.doi!},new Map([[book.id,changed]])).sourceTotal,1)
})
