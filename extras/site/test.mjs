// All data in this check is synthetic. Miniflare uses an ephemeral D1 database.
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { hash } from './password.mjs'
import { read, write, withBindings, Conflict } from './store.mjs'

const { Miniflare } = createRequire(new URL('./.check/package.json',import.meta.url))('miniflare')
const checkApi = process.argv.includes('--api-only')
const script = checkApi
  ? Buffer.from(await (await import('./build.mjs')).bundleWorker({ '/index.html':['text/html','T0s='] })).toString()
  : await readFile(new URL('./.check/dist/server/index.js',import.meta.url), 'utf8')
const schema = (await Promise.all(['0000','0001'].map(id=>readFile(new URL('./drizzle/'+id+'.sql',import.meta.url),'utf8')))).join('--> statement-breakpoint')
const random = () => randomBytes(24).toString('hex')
const password = random()
const profile = { firstName:'Test', lastName:'Reader', phone:'5550100000', email:'reader@example.org', country:'US', city:'Test' }
const admin = { ...profile, email:'admin@example.org', hash:await hash(password) }
const bindings = { LIBRARY_KEY:random(), LIBRARY_ADMIN: JSON.stringify(admin) }
const mf = new Miniflare({
  workers:[{ name:'catalog', modules:true, script, bindings,
    compatibilityDate:'2026-05-15', compatibilityFlags:['nodejs_compat'], d1Databases:['DB'], r2Buckets:['BOOKS'] }],
  cf: false,
})
const origin = 'https://library.example.org'
let cookie = ''
async function post(action, data={}, status=200) {
  const response = await mf.dispatchFetch(origin + '/api/desk', {
    method:'POST',
    headers:{'Content-Type':'application/json','X-Library':'desk',origin,cookie},
    body:JSON.stringify({action,data}),
  })
  assert.equal(response.status, status, action + ' returned ' + response.status)
  if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0]
  return response.json()
}
try {
  const DB = await mf.getD1Database('DB')
  for (const query of schema.split('--> statement-breakpoint')) await DB.prepare(query.trim()).run()
  const response = await mf.dispatchFetch(origin)
  assert.equal(response.status, 200)
  if (!checkApi) {
    const html = await response.text()
    assert.match(html, /The Library of Alexandria/)
    const files = [...html.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map(m => m[1])
    assert(files.some(path=>path.endsWith('.js')))
    for (const path of files) {
      const asset = await mf.dispatchFetch(origin + path)
      assert.equal(asset.status, 200, path)
      assert((await asset.arrayBuffer()).byteLength > 0)
    }
    for (const platform of ['Mac', 'Windows']) {
      const name = 'The-Library-of-Alexandria-' + platform + '.zip'
      const bytes = await readFile(new URL('../../public/downloads/' + name, import.meta.url))
      const url = origin + '/downloads/' + name
      const response = await mf.dispatchFetch(url)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('Content-Type'), 'application/zip')
      assert.equal(response.headers.get('Content-Disposition'), 'attachment; filename="' + name + '"')
      assert.equal(response.headers.get('Content-Length'), String(bytes.length))
      assert.ok(Buffer.from(await response.arrayBuffer()).equals(bytes), platform)
      const tail = await mf.dispatchFetch(url, {headers:{Range:'bytes=-22'}})
      assert.equal(tail.status, 206)
      assert.ok(Buffer.from(await tail.arrayBuffer()).equals(bytes.subarray(-22)), platform)
    }
    console.log('Passed Worker exact desktop packages, ZIP attachment headers and resumed bytes.')
  }
  assert.equal((await mf.dispatchFetch(origin + '/server/desk.ts')).status, 404)
  assert.equal((await post('session')).user, null)
  await post('search', {}, 401)
  const lookup={title:'The test document',openalex:'W44122',doi:'10.1000/Example'}
  await post('matchBooks',[lookup],401)
  const bucket=await mf.getR2Bucket('BOOKS')
  const body=Buffer.from('%PDF-1.7 test-only payload')
  const sha256=createHash('sha256').update(body).digest('hex')
  const title={id:'doab:111',title:'The test document',doi:'10.1000/example',source:'Directory of Open Access Books',authors:['A Test'],
    subjects:[],open:true,kind:'nonfiction',url:'https://example.org/title',identifiers:['DOAB:111'],
    copy:{sha256,pages:2,bytes:body.length,credit:'A Test',license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/'}}
  const held={...title,id:'doab:33076',copy:{...title.copy,sha256:'c509151e62d5a7a3f4fd0a291943eb504b80ff3662cdde88bd99c365b554f73e'}}
  await bucket.put('openalex/2026-10-14/fulltext/catalog.json',JSON.stringify([title,held]))
  await bucket.put('openalex/2026-10-14/fulltext/'+held.copy.sha256+'.pdf',body)
  await bucket.put('openalex/2026-10-14/fulltext/'+sha256+'.pdf',body)
  const incoming=Buffer.from('%PDF-1.7 test only\n%%EOF')
  const digest=createHash('sha256').update(incoming).digest('hex')
  const addition={...title,id:'doab:112.2',publisher:'A press',identifiers:['DOAB:112.2'],pdf:'https://example.org/2.pdf',
    copy:{...title.copy,bytes:incoming.length,sha256:digest,original:'https://example.org/2.pdf'}}
  const admit=(w=addition,originHeader=origin,data=incoming)=>mf.dispatchFetch(origin+'/api/acquisitions?action=publish',{
    method:'POST',headers:{cookie,origin:originHeader,'content-type':'application/pdf','x-library':'acquisitions',
      'x-edition':Buffer.from(JSON.stringify(w)).toString('base64url'),'x-reviewed-sha256':w.copy.sha256},body:data})
  assert.equal((await admit()).status,401)
  const readBook=(hash=sha256,range)=>mf.dispatchFetch(origin+'/library/files/'+hash+'.pdf',{headers:range?{cookie,range}:{cookie}})
  assert.equal((await readBook()).status,401)
  const userPassword = random()
  assert.equal((await post('register',{ ...profile, password:userPassword })).user.admin, false)
  assert.equal((await post('session')).user.email, profile.email)
  assert.deepEqual(await post('matchBooks',[lookup,{...lookup,title:'An unrelated translation'}]),[title.copy,null])
  await post('matchBooks',[{...lookup,copy:title.copy}],400)
  await post('matchBooks',Array(17).fill(lookup),400)
  await post('matchBooks',[{...lookup,openalex:'W3|W4'}],400)
  const hit=await post('search',{q:'document',source:'Hosted books'})
  assert.equal(hit.items[0].copy.sha256,sha256)
  const hostedHint=await post('search',{q:'DOAB:11',suggest:true})
  assert.equal(hostedHint.items[0].copy.sha256,sha256)
  const original={member:profile.email,work:hit.items[0],notes:'First source',status:'Reading',savedAt:new Date().toISOString()}
  const {entries:[savedPdf]}=await post('save',original)
  const openAlex={...title,id:'oa:'+lookup.openalex,source:'OpenAlex',identifiers:[lookup.openalex],copy:undefined}
  const duplicate=await post('save',{...original,work:openAlex,notes:'New draft'},409)
  assert.deepEqual(duplicate.matchingIds,[title.id])
  assert.deepEqual(duplicate.entries,[savedPdf])
  assert.deepEqual((await post('session')).entries,[savedPdf])
  assert.deepEqual((await post('remove',{member:profile.email,id:title.id,revision:savedPdf.revision})).entries,[])
  console.log('Passed Worker cross-catalog PDF duplicate protection and note preservation.')
  const link='https://open.umn.edu/opentextbooks/textbooks/financial-accounting?ref='+'a'.repeat(175)
  const exact=await post('search',{q:link,direct:true,suggest:true})
  assert.deepEqual(exact.items.map(w=>w.id),['otl:4'])
  assert.equal(exact.direct,undefined)
  const pageUrl='https://openstax.org/books/calculus-volume-1/pages/2-1-a-preview-of-calculus#exercise'
  assert.deepEqual((await post('search',{q:pageUrl})).items.map(w=>w.id),['openstax:74'])
  assert.deepEqual((await post('search',{q:pageUrl,kind:'paper'})).items,[])
  await post('search',{q:link,source:'OpenAlex title index'},400)
  await post('search',{q:'x'.repeat(161)},400)
  console.log('Passed Worker exact textbook links, long URLs, source isolation and query limits.')
  const article={id:'doi:10.1000/sample',kind:'paper',source:'OpenAlex',authors:['A Reader'],title:'Sample article',
    doi:'10.1000/sample',url:'https://doi.org/10.1000/sample',subjects:[],open:false,identifiers:['W999','PMC123','PMID:999'],
    pmcUrl:'https://pmc.ncbi.nlm.nih.gov/articles/PMC123/'}
  for(const change of [{kind:'textbook'},{identifiers:['PMC124']},{identifiers:['PMC123','PMC124']},{pmcUrl:article.pmcUrl+'pdf/'},
    {pmcUrl:'https://pmc.ncbi.nlm.nih.gov.example.org/articles/PMC123/'}]){
    await post('save',{...original,work:{...article,...change}},400)
  }
  const savedPaper=(await post('save',{...original,work:article})).entries[0]
  assert.deepEqual(savedPaper.work,article)
  assert.deepEqual((await post('session')).entries,[savedPaper])
  assert.deepEqual((await post('remove',{member:profile.email,id:article.id,revision:savedPaper.revision})).entries,[])
  console.log('Passed Worker PMC link validation and paper shelf round trip.')
  // Test real language bindings (including the largest set) on synthetic
  // catalog data in the isolated database. Keep dotted handles separate.
  await DB.prepare("INSERT INTO doab_books(handle,title,isbn) VALUES ('98693.3','Test A','9788024654751'),('188231','Test B','9781805832744'),('71541.2','Test C','9791280325013')").run()
  const directory={source:'Directory of Open Access Books',q:'',language:'en'}
  const allHint=await post('search',{q:'Te',suggest:true,language:'fr'})
  assert.deepEqual(allHint.items.map(w=>w.id),['doab:188231'])
  assert.deepEqual(allHint.warnings,[])
  const mixedHint=await post('search',{q:'Test B',suggest:true,language:'fr',direct:true,open:true,pdf:true})
  assert.ok(!mixedHint.items.some(w=>w.id==='doab:188231'))
  const english=await post('search',directory)
  assert.deepEqual(english.warnings,[])
  assert.equal(english.sourceTotal,2)
  const alias=await post('search',{...directory,q:'ISBN-10: 802465475X'})
  assert.deepEqual(alias.items.map(w=>w.id),['doab:98693.3'])
  assert.equal(alias.items[0].isbn,'9788024654751')
  assert.equal((await post('search',{...directory,q:'9788024654'})).sourceTotal,0)
  const french=await post('search',{...directory,language:'fr'})
  assert.deepEqual(french.items.map(w=>w.id),['doab:188231'])
  assert.deepEqual(french.items[0].otherLanguages,['fr'])
  assert.equal((await post('search',{...directory,language:'it',q:'DOAB:71541.2'})).items[0]?.id,'doab:71541.2')
  await DB.prepare("UPDATE doab_books SET publisher='Example University Press', codes='9781461511656 OCLC:1258396827',doi='10.1007/978-3-031-12' WHERE handle='98693.3'").run()
  await DB.prepare("UPDATE doab_books SET codes='OCLC:12583968270',doi='10.1007/978-031-3-12' WHERE handle='188231'").run()
  const control=await post('search',{...directory,q:'https://search.worldcat.org/title/1258396827'})
  assert.deepEqual(control.items.map(w=>w.id),['doab:98693.3'])
  assert.equal(control.sourceTotal,1)
  assert.equal((await post('search',{...directory,q:'OCLC:12583',suggest:true})).items.length,2)
  assert.equal((await post('search',{...directory,q:'10.1007/978-3-031-1',suggest:true})).items.length,1)
  assert.equal((await post('search',{...directory,publisher:'Example Press'})).items.length,1)
  console.log('Passed Worker OCLC, DOI prefix and publisher searches.')
  console.log('Passed Worker ISBN equivalence, exact matching and multilingual directory filters.')
  await DB.prepare("INSERT INTO doab_books(handle,title,credit,yr,publisher) VALUES ('188372','Crown, Church, and Convent','Ommundsen, Åslaug (ed.)',2026,'Brepols')").run()
  const {items:[crown],sourceTotal}=await post('search',{...directory,q:'Irene Baug'})
  assert.equal(sourceTotal,1)
  assert.equal(crown.id,'doab:188372')
  assert.deepEqual(crown.contributors,{authors:[],editors:['Ommundsen, Åslaug','Baug, Irene','Salonen, Kirsi']})
  assert.equal((await post('search',{...directory,q:'Crown',author:'Baug',publisher:'Brepols',yearFrom:2026})).sourceTotal,1)
  assert.equal((await post('search',{...directory,author:'Baug Kirsi'})).sourceTotal,0)
  const {entries:[restored]}=await post('save',{member:profile.email,work:{...crown,contributors:{authors:['Unexpected'],editors:[]}},
    status:'Reading',notes:'Chapter 3',savedAt:new Date().toISOString()})
  assert.deepEqual(restored.work.contributors,crown.contributors)
  assert.equal(restored.notes,'Chapter 3')
  assert.equal((await post('remove',{id:crown.id,revision:restored.revision,member:profile.email})).entries.length,0)
  console.log('Passed Worker coeditor search, combined filters and bookshelf credit restoration.')
  await DB.prepare(`INSERT INTO doab_books(handle,title,isbn,codes,yr,publisher) VALUES
    ('35798','Constructing Roma Migrants',NULL,'OCLC:1103257203',2019,'Springer Nature'),
    ('188206','Authors at Work','9781805119197','9781805119227 9781805119210',2026,'Open Book Publishers')`).run()
  const imprint=await post('search',{...directory,q:'3030113736',publisher:'Springer',yearTo:2019})
  assert.equal(imprint.sourceTotal,1)
  assert.equal(imprint.items[0].isbn,'9783030113735')
  assert.deepEqual(imprint.items.map(w=>w.id),['doab:35798'])
  assert.equal((await post('search',{...directory,q:'ISBN:1103257203'})).sourceTotal,0)
  assert.equal((await post('search',{...directory,q:'OCLC:1103257203'})).sourceTotal,1)
  const otherIsbn=await post('search',{source:directory.source,q:'978180511920',suggest:true})
  assert.equal(otherIsbn.items[0].isbn,'9781805119203')
  assert.ok(otherIsbn.items[0].identifiers.includes('9781805119197'))
  assert.equal((await post('search',{source:directory.source,q:'978',suggest:true})).items.filter(w=>w.id==='doab:188206').length,1)
  console.log('Passed Worker supplemental ISBNs, suggestions, filtered totals and OCLC separation.')
  await DB.prepare(`INSERT INTO doab_books(handle,title,credit,yr,publisher) VALUES
    ('32527','The Ethics of Medical Data Donation','Floridi, Luciano (ed.)',2019,'Springer Nature')`).run()
  const classified=await post('search',{source:directory.source,q:'ethics',subject:'Political economy',yearFrom:2019})
  assert.equal(classified.sourceTotal,1)
  const [medical]=classified.items
  assert.equal(medical.id,'doab:32527')
  assert.ok(medical.subjects.includes('Political economy'))
  assert.equal((await post('search',{source:directory.source,q:'DOAB:32527',subject:'health medical'})).sourceTotal,1)
  assert.equal((await post('search',{source:directory.source,q:'DOAB:32527',subject:'music'})).sourceTotal,0)
  const {entries:[withTopics]}=await post('save',{member:profile.email,work:{...medical,subjects:[]},
    status:'Reading',notes:'Topic notes',savedAt:new Date().toISOString()})
  assert.deepEqual(withTopics.work.subjects,medical.subjects)
  assert.equal(withTopics.notes,'Topic notes')
  assert.equal((await post('remove',{id:medical.id,revision:withTopics.revision,member:profile.email})).entries.length,0)
  console.log('Passed Worker subject filters, title plus heading matches and existing shelf enrichment.')
  await DB.prepare(`INSERT INTO doab_books(handle,title,doi,yr,publisher) VALUES
    ('27605','The empirical base of linguistics','10.26530/oapen_603356',2016,'Language Science Press'),
    ('27605.1','Other edition','10.26530/oapen_603356',2016,'Other'),
    ('174275','Das Recht auf angemessene Wohnung','10.38107/072.',2026,'sui generis Verlag'),
    ('78594','Wikipedia @ 20','',2020,'MIT Press')`).run()
  const byPublisher={source:directory.source,q:'10.17169/langsci.b89.100'}
  const byImprint=await post('search',{...byPublisher,yearTo:2016,publisher:'Language Science'})
  assert.equal(byImprint.sourceTotal,1)
  assert.equal(byImprint.items[0].id,'doab:27605')
  assert.equal(byImprint.items[0].doi,'10.26530/oapen_603356')
  assert.equal(byImprint.items[0].copy,undefined)
  assert.equal((await post('search',{...byPublisher,pdf:true})).sourceTotal,0)
  assert.equal((await post('search',{...byPublisher,q:'10.17169/langsci.b89.1',suggest:true})).items[0].id,'doab:27605')
  assert.equal((await post('search',{...byPublisher,q:'10.38107/072',suggest:true})).items.length,1)
  assert.equal((await post('search',{...byPublisher,q:'10.38107/072'})).items[0].id,'doab:174275')
  assert.equal((await post('search',{...byPublisher,q:'https://doi.org/10.7551/mitpress/12366.001.0001'})).items[0].id,'doab:78594')
  console.log('Passed Worker publisher DOIs, resolver links, prefix suggestions, exact handles and access isolation.')
  const number={source:directory.source,q:'W3007972327'}
  const hint=await post('search',{...number,q:'W300797',suggest:true})
  const identified=await post('search',number)
  assert.equal(identified.sourceTotal,1)
  const chapter=identified.items[0]
  assert.equal(hint.items[0].id,chapter.id)
  assert.ok(chapter.identifiers.includes('DOAB:35305'))
  assert.equal(chapter.open,false)
  assert.equal(chapter.pdf,undefined)
  assert.match(chapter.description,/individual chapters/)
  for(const filter of [{open:true},{pdf:true}]){
    const result=await post('search',{...number,...filter})
    assert.equal(result.sourceTotal,0)
    assert.deepEqual(result.items,[])
  }
  const legacy={...chapter,open:true,pdf:'https://example.org/chapter.pdf',identifiers:[number.q]}
  const {entries:[chapterEntry]}=await post('save',{member:profile.email,work:legacy,status:'Reading',notes:'Keep page reference',savedAt:new Date().toISOString()})
  const recovered=(await post('session')).entries[0]
  assert.equal(recovered.notes,'Keep page reference')
  assert.equal(recovered.work.pdf,undefined)
  assert.equal(recovered.work.open,false)
  assert.equal(recovered.revision,chapterEntry.revision)
  assert.ok(recovered.work.identifiers.includes('DOAB:35305'))
  assert.equal((await post('remove',{id:chapter.id,revision:chapterEntry.revision,member:profile.email})).entries.length,0)
  console.log('Passed Worker OpenAlex number lookup, chapter filters and legacy directory bookmarks.')
  for(const [q,label] of [['OL123456','Open Library'],['arXiv:1810.0480','arXiv']]){
    const incomplete=await post('search',{q})
    assert.deepEqual(incomplete.items,[])
    assert.ok(incomplete.warnings[0]?.includes(label))
  }
  console.log('Passed Worker incomplete edition and arXiv number checks.')
  assert.equal((await readBook('0'.repeat(64))).status,404)
  assert.equal((await readBook(held.copy.sha256)).status,404)
  assert.equal((await post('coverage')).copies,1)
  assert.equal((await readBook(sha256,'bytes=300-')).status,416)
  const partial=await readBook(sha256,'bytes=0-3')
  assert.equal(partial.status,206)
  assert.equal(await partial.text(),'%PDF')
  const all=await readBook()
  assert.equal(all.status,200)
  assert.equal(all.headers.get('content-type'),'application/pdf')
  assert.deepEqual(Buffer.from(await all.arrayBuffer()),body)
  assert.equal((await admit()).status,403)
  await post('inbox',{},403)
  const work = (await post('search',{q:''})).items[0]
  const note = random()
  const entry = {work, notes:note, status:'Reading', savedAt:new Date().toISOString()}
  const member = profile.email
  const [savedEntry] = (await post('save',{...entry,member})).entries
  assert.equal(savedEntry.notes,note)
  assert.ok(savedEntry.revision)
  assert.deepEqual((await post('save',{...entry,notes:'',member},409)).entries,[savedEntry])
  const [updated] = (await post('save',{...savedEntry,member,status:'Finished'})).entries
  assert.notEqual(updated.revision,savedEntry.revision)
  assert.deepEqual((await post('remove',{id:work.id,revision:savedEntry.revision,member},409)).entries,[updated])
  assert.deepEqual(Object.keys(await post('save',{...entry,member:'other@example.test'},409)),['error'])
  const request = await post('quote',{ firstName:'Example', lastName:'One', email:profile.email,
    phone:profile.phone, company:'Test Co', address:'Sample address', website:'', ein:'123456789',
    model:'Language model', works:'Textbooks', tokens:'100000', notes:'Synthetic only' })
  await post('logout')
  assert.equal((await post('session')).user, null)
  await post('login',{email:profile.email, password:random()},401)
  assert.deepEqual((await post('login',{email:profile.email,password:userPassword})).entries,[updated])
  assert.equal((await post('remove',{id:work.id,revision:updated.revision,member})).entries.length,0)
  assert.deepEqual((await post('save',{...updated,member},409)).entries,[])
  await post('logout')
  assert.equal((await post('login',{email:admin.email,password})).user.admin,true)
  assert.equal((await admit(addition,'https://another.example')).status,403)
  assert.equal((await admit({...addition,copy:{...addition.copy,license:'CC BY-NC 4.0'}})).status,400)
  assert.equal((await admit(addition,origin,Buffer.from('%PDF-1.5 modified\n%%EOF'))).status,422)
  assert.equal((await readBook(digest)).status,404)
  for(const id of ['doab:112..2','doab:.2','doab:112.','doab:112/2','otl:112.2']){
    assert.equal((await admit({...addition,id})).status,400)
  }
  // Only the manifest supplies these PDFs. The third record is on hold and
  // the second is published later, with the same query still in the cache.
  await DB.prepare("INSERT INTO doab_books(handle,title,pdf) VALUES ('111','Monograph A',''),('112.2','Monograph B',''),('33076','Monograph C','')").run()
  const pdfQuery={source:title.source,q:'Monograph',pdf:true}
  const initial=await post('search',pdfQuery)
  assert.equal(initial.sourceTotal,1)
  assert.deepEqual(initial.items.map(w=>w.id),[title.id])
  assert.equal(initial.items[0].pdf,undefined)
  assert.equal(initial.items[0].copy.sha256,sha256)
  assert.equal((await post('search',{...pdfQuery,q:'Mo',suggest:true})).items[0].id,title.id)
  assert.equal((await post('search',{...pdfQuery,q:'DOAB:112.2'})).sourceTotal,0)
  assert.equal((await post('search',{...pdfQuery,q:'DOAB:33076',pdfs:[held.id]})).sourceTotal,0)
  const receipt=await admit()
  assert.equal(receipt.status,200)
  assert.deepEqual(await receipt.json(),{id:'doab:112.2',sha256:digest,bytes:incoming.length,verified:true,added:true,count:3})
  assert.equal((await (await admit()).json()).added,false)
  assert.equal((await admit({...addition,id:'doab:113'})).status,409)
  // The index must refresh immediately. Two different PDFs sharing a DOI
  // are no longer safe to resolve by DOI.
  assert.deepEqual(await post('matchBooks',[lookup]),[null])
  const refreshed=await post('search',pdfQuery)
  assert.equal(refreshed.sourceTotal,2)
  assert.deepEqual(refreshed.items.map(w=>w.id).sort(),[title.id,addition.id])
  const publishedPdf=await post('search',{...pdfQuery,q:'DOAB:112.2'})
  assert.equal(publishedPdf.items[0]?.copy.sha256,digest)
  assert.equal(publishedPdf.items[0]?.pdf,undefined)
  await DB.prepare("UPDATE doab_books SET doi='10.1234/different' WHERE handle='111'").run()
  const conflict=await post('search',{...pdfQuery,q:'DOAB:111'})
  assert.equal(conflict.sourceTotal,0)
  assert.deepEqual(conflict.items,[])
  console.log('Passed Worker hosted PDF filtering, hold exclusions and immediate publication refresh.')
  const edition=await post('search',{q:'DOAB:112.2',source:'Hosted books'})
  assert.equal(edition.items[0]?.id,'doab:112.2')
  assert.equal((await post('search',{q:'DOAB:112',source:'Hosted books'})).items.length,0)
  const coverage=await post('coverage')
  assert.equal(coverage.copies,2)
  assert.equal(coverage.pages,4)
  assert.equal(coverage.licenses['CC BY 4.0'],2)
  assert.equal(coverage.records,coverage.counts.stax+coverage.counts.otl)
  assert.equal(coverage.bytes,incoming.length+body.length)
  assert.deepEqual(Buffer.from(await (await readBook(digest)).arrayBuffer()),incoming)
  // Only local, synthetic fixtures are written to this disposable R2 bucket.
  // A matching object length cannot substitute for a complete read-back.
  const encode=(id,data)=>{
    const copy={...addition.copy,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}
    return {...addition,id,identifiers:[id.toUpperCase()],copy}
  }
  const intended=Buffer.from('%PDF-1.7 expected\n%%EOF')
  const stored=encode('doab:119',intended)
  await bucket.put('openalex/2026-10-14/fulltext/'+stored.copy.sha256+'.pdf',Buffer.from('%PDF-1.7 modified\n%%EOF'))
  assert.equal((await admit(stored,origin,intended)).status,503)
  assert.equal((await readBook(stored.copy.sha256)).status,404)
  assert.equal((await post('coverage')).copies,2)
  const big=Buffer.alloc(24_000_000,32)
  big.write('%PDF-1.7\n')
  big.write('a range at the old boundary',13_999_990)
  big.write('\n%%EOF',big.length-6)
  const large=encode('doab:120',big)
  const over={...large,copy:{...large.copy,bytes:big.length+1}}
  assert.equal((await admit(over)).status,400)
  assert.equal((await admit(large,origin,big.subarray(0,1024))).status,422)
  assert.equal((await admit(large,origin,Buffer.alloc(big.length+1))).status,413)
  assert.equal((await readBook(large.copy.sha256)).status,404)
  const published=await admit(large,origin,big)
  assert.equal(published.status,200)
  assert.deepEqual(await published.json(),{id:large.id,sha256:large.copy.sha256,bytes:big.length,verified:true,added:true,count:4})
  assert.equal((await post('coverage')).bytes,coverage.bytes+big.length)
  const returned=await readBook(large.copy.sha256)
  assert.equal(returned.status,200)
  const fullHash=createHash('sha256')
  for await(const part of returned.body)fullHash.update(part)
  assert.equal(fullHash.digest('hex'),large.copy.sha256)
  for(const [range,start,end] of [['bytes=13999990-14000016',13999990,14000016],['Bytes=-6',big.length-6,big.length-1]]){
    const res=await readBook(large.copy.sha256,range)
    assert.equal(res.status,206)
    assert.equal(res.headers.get('content-range'),'bytes '+start+'-'+end+'/'+big.length)
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),big.subarray(start,end+1))
  }
  for(const range of ['bytes=-','bytes=-0','bytes=0-2,10-20','bytes=24000000-','bytes=0-9007199254740992']){
    const res=await readBook(large.copy.sha256,range)
    assert.equal(res.status,416)
    assert.equal(res.headers.get('content-range'),'bytes */'+big.length)
    assert.equal((await res.arrayBuffer()).byteLength,0)
  }
  console.log('Passed Worker 24 MB publication, full read-back, ranges, corruption and oversize checks.')
  assert.equal((await post('inbox')).quotes[0].id,request.id)
  await post('status',{ id:request.id,status:'Reviewing' })
  assert.equal((await post('inbox')).quotes[0].status,'Reviewing')
  const rows = await DB.prepare('SELECT id,body FROM library_parts').all()
  assert(!JSON.stringify(rows.results).includes(profile.email))
  await withBindings({ ...bindings, DB }, async () => {
    const id='shelves/'+random()
    const payload='a'.repeat(2999990)
    await write(id,payload)
    const saved = await read(id)
    assert(saved.value === payload)
    await assert.rejects(write(id,'unexpected'),Conflict)
    await write(id,'short',saved.version)
    await assert.rejects(write(id,'stale',saved.version),Conflict)
    assert.equal((await read(id)).value, 'short')
    const parts = await DB.prepare('SELECT COUNT(*) AS n FROM library_parts WHERE id=?').bind(id).first()
    assert.equal(parts.n,1)
  })
  // Follow a sparse title search across multiple requests in the real Worker.
  const version='2026-10-14',root='openalex/'+version+'/',volumes=[]
  for(let n=1;n<=11;n++){
    const id=String(n).padStart(4,'0'),count=n===11?18:1
    const records=Array.from({length:count},(_,i)=>['W'+(800000+n*100+i),
      n===11?'978123 ways to learn':'100 lessons',i===0?2025:2026,i%2===0,i===2?'fr':'en'])
    const data=gzipSync(JSON.stringify(records))
    await bucket.put(root+id+'/00001.bin',data)
    await bucket.put(root+id+'/manifest.json',JSON.stringify({
      count,version,size:1024,chunks:[[records[0][1],'00001.bin',0,data.length]]
    }))
    volumes.push({id,count})
  }
  await bucket.put(root+'registry.json',JSON.stringify({version,count:28,volumes,complete:true}))
  assert.equal((await post('coverage')).index.count,28)
  const input={source:'OpenAlex title index',q:'978123',direct:false}
  const sample=await post('search',{...input,q:'100',suggest:true})
  assert.equal(sample.items.length,2)
  assert(!sample.scan && !sample.direct)
  const firstPass=await post('search',input)
  assert(firstPass.scan && !firstPass.more && !firstPass.direct && !firstPass.items.length)
  const page=await post('search',{...input,cursors:{title:firstPass.scan}})
  assert(page.more && page.next.title && !page.direct && !page.scan)
  assert.equal(page.items.length,16)
  const rest=await post('search',{...input,cursors:page.next,page:2})
  assert.equal(rest.items.length,2)
  assert(!rest.more && !rest.scan && !rest.direct)
  assert.equal(new Set([...page.items,...rest.items].map(w=>w.id)).size,18)
  const filtered={...input,yearFrom:2026,yearTo:2026,language:'en',open:true}
  const startFilter=await post('search',filtered)
  assert.deepEqual(startFilter.progress,{checked:10,total:11})
  const finishFilter=await post('search',{...filtered,cursors:{title:startFilter.scan}})
  assert(!finishFilter.more && !finishFilter.direct && !finishFilter.scan && !finishFilter.warnings.length)
  assert.equal(finishFilter.items.length,7)
  assert(finishFilter.items.every(w=>w.open && w.language==='en' && w.year===2026))
  const changed=await post('search',{...filtered,language:'fr',cursors:{title:startFilter.scan}})
  assert(changed.warnings.length && !changed.items.length && !changed.direct)
  const emptyTitle=await post('search',{...filtered,q:''})
  assert(emptyTitle.warnings.length && !emptyTitle.items.length && !emptyTitle.scan)
  console.log('Passed Worker private title filters, volume progress and cursor isolation.')
  console.log('Passed Worker title index, literal numeric search, suggestions, continuations and paging.')
  console.log('Passed Worker account, roles, sessions, search, shelf, quotes, large records and write conflicts.')
} finally {
  await mf.dispose()
}
