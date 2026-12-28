// All data in this check is synthetic. Miniflare uses an ephemeral D1 database.
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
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
  }
  assert.equal((await mf.dispatchFetch(origin + '/server/desk.ts')).status, 404)
  assert.equal((await post('session')).user, null)
  await post('search', {}, 401)
  const bucket=await mf.getR2Bucket('BOOKS')
  const body=Buffer.from('%PDF-1.7 test-only payload')
  const sha256=createHash('sha256').update(body).digest('hex')
  const title={id:'doab:111',title:'The test document',source:'Directory of Open Access Books',authors:['A Test'],
    subjects:[],open:true,kind:'nonfiction',url:'https://example.org/title',identifiers:['DOAB:111'],
    copy:{sha256,pages:2,bytes:body.length,credit:'A Test',license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/'}}
  await bucket.put('openalex/2026-10-14/fulltext/catalog.json',JSON.stringify([title]))
  await bucket.put('openalex/2026-10-14/fulltext/'+sha256+'.pdf',body)
  const readBook=(hash=sha256,range)=>mf.dispatchFetch(origin+'/library/files/'+hash+'.pdf',{headers:range?{cookie,range}:{cookie}})
  assert.equal((await readBook()).status,401)
  const userPassword = random()
  assert.equal((await post('register',{ ...profile, password:userPassword })).user.admin, false)
  assert.equal((await post('session')).user.email, profile.email)
  const hit=await post('search',{q:'document',source:'Hosted books'})
  assert.equal(hit.items[0].copy.sha256,sha256)
  assert.equal((await readBook('0'.repeat(64))).status,404)
  assert.equal((await readBook(sha256,'bytes=300-')).status,416)
  const partial=await readBook(sha256,'bytes=0-3')
  assert.equal(partial.status,206)
  assert.equal(await partial.text(),'%PDF')
  const all=await readBook()
  assert.equal(all.status,200)
  assert.equal(all.headers.get('content-type'),'application/pdf')
  assert.deepEqual(Buffer.from(await all.arrayBuffer()),body)
  await post('inbox',{},403)
  const work = (await post('search',{q:''})).items[0]
  const note = random()
  const entry = {work, notes:note, status:'Reading', savedAt:new Date().toISOString()}
  assert.equal((await post('save',entry)).entries[0].notes,note)
  const request = await post('quote',{ firstName:'Example', lastName:'One', email:profile.email,
    phone:profile.phone, company:'Test Co', address:'Sample address', website:'', ein:'123456789',
    model:'Language model', works:'Textbooks', tokens:'100000', notes:'Synthetic only' })
  await post('logout')
  assert.equal((await post('session')).user, null)
  await post('login',{email:profile.email, password:random()},401)
  assert.equal((await post('login',{email:profile.email,password:userPassword})).entries[0].notes,note)
  assert.equal((await post('remove',{id:work.id})).entries.length,0)
  await post('logout')
  assert.equal((await post('login',{email:admin.email,password})).user.admin,true)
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
  console.log('Passed Worker account, roles, sessions, search, shelf, quotes, large records and write conflicts.')
} finally {
  await mf.dispose()
}
