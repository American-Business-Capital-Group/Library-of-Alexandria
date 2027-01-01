import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { before, test, type TestContext } from 'node:test'
import type { Desk, Entry, Quote, Results } from '../src/types.js'

// node --test runs this file in its own process. Set these before importing
// store.ts, whose local/cloud decision is made when the module first loads.
delete process.env.VERCEL
delete process.env.BLOB_READ_WRITE_TOKEN
delete process.env.LIBRARY_ADMIN
process.env.LIBRARY_DB = ':memory:'
process.env.LIBRARY_KEY = randomBytes(32).toString('hex')

const { hash } = await import('../server/auth.js')
const { opaque, read, write } = await import('../server/store.js')
const { desk } = await import('../server/desk.js')
const { invalidateEditions } = await import('../server/editions.js')
const { heldDigests } = await import('../server/publication-holds.js')
const origin = 'https://library.example.test'
const endpoint = origin + '/api/desk'
const standard = { origin, 'Content-Type':'application/json', 'X-Library':'desk' }
const password = () => randomBytes(24).toString('hex')
const contact = { firstName:'Test', lastName:'Reader', phone:'+1 202 555 0100', city:'Test City', state:'', country:'US' }
const owner = { email:'owner@example.test', password:password() }

before(async () => {
  process.env.LIBRARY_ADMIN = JSON.stringify({ ...contact, email:owner.email, hash:await hash(owner.password) })
})

async function send(action:string, data:unknown = {}, cookie = '', address='192.0.2.1') {
  return desk(new Request(endpoint, {
    method:'POST',
    headers:{ ...standard, cookie },
    body:JSON.stringify({action,data})
  }), address)
}
async function ok<T>(response:Response):Promise<T> {
  assert.equal(response.status,200)
  assert.match(response.headers.get('cache-control') || '',/no-store/)
  return await response.json() as T
}
function sessionCookie(response:Response) {
  const header = response.headers.get('set-cookie') || ''
  assert.match(header,/^__Host-desk=[^;]+;/)
  for(const attr of ['HttpOnly','Secure','SameSite=Lax','Path=/']) assert.ok(header.includes(attr))
  return header.split(';')[0]
}
async function register(label:string, address:string) {
  const credentials = { email:label+'@example.test', password:password() }
  const response = await send('register',{...contact,...credentials},'',address)
  const current = await ok<Desk>(response)
  assert.deepEqual(current.user, { ...contact, email:credentials.email, admin:false })
  assert.deepEqual(current.entries,[])
  return { credentials, cookie:sessionCookie(response) }
}

test('the desk accepts only same-origin JSON POST requests carrying the app header', async () => {
  for(const headers of [
    {...standard,origin:'https://elsewhere.example.test'},
    {...standard,origin:''},
    {...standard,'Content-Type':'text/plain'},
    {...standard,'X-Library':''}
  ]){
    const request = new Request(endpoint,{ method:'POST', headers, body:JSON.stringify({action:'session',data:{}}) })
    assert.equal((await desk(request,'192.0.2.2')).status,403)
  }
  assert.equal((await desk(new Request(endpoint,{headers:standard}),'192.0.2.2')).status,403)
  const malformed = new Request(endpoint,{ method:'POST', headers:standard, body:'{' })
  assert.equal((await desk(malformed,'192.0.2.2')).status,400)
  assert.equal((await send('session',{ oversized:'x'.repeat(80001) })).status,413)
})

test('visitors get an empty session and cannot use reader or staff functions',async () => {
  assert.deepEqual(await ok<Desk>(await send('session')),{ user:null, entries:[] })
  for(const action of ['search','save','remove','change','quote','inbox','status']){
    assert.equal((await send(action)).status,401,action)
  }
})

test('registration reserves the owner address and assigns the reader role on the server',async () => {
  const address = '192.0.2.3'
  const details = { ...contact, email:'permitted@example.test', password:password() }
  assert.equal((await send('register',{...details,email:'OWNER@example.test'},'',address)).status,409)
  assert.equal((await send('register',{...details,admin:true},'',address)).status,400)
  assert.equal((await send('register',{...details,password:'short'},'',address)).status,400)
  const reader = await register('permitted',address)
  assert.equal((await send('register',{...details,email:'PERMITTED@example.test'},'',address)).status,409)
  assert.equal((await send('inbox',{},reader.cookie)).status,403)
  assert.equal((await send('status',{},reader.cookie)).status,403)
})

test('shelves are private, support replacement and removal, and reject invalid entries',async () => {
  const first = await register('first','192.0.2.4')
  const second = await register('second','192.0.2.5')
  const {items} = await ok<Results>(await send('search',{ q:'',kind:'textbook' },first.cookie))
  assert.ok(items.length)
  const entry:Entry = { work:items[0], notes:'My reading notes', status:'Reading', savedAt:new Date().toISOString() }
  const member = first.credentials.email
  const invalid = { ...entry,member,work:{ ...entry.work,url:'http://example.test/book' } }
  assert.equal((await send('save',invalid,first.cookie)).status,400)
  assert.equal((await send('search',{q:'',page:0},first.cookie)).status,400)
  const [saved] = (await ok<Desk>(await send('save',{...entry,member},first.cookie))).entries
  assert.ok(saved.revision)
  assert.deepEqual(saved,{...entry,revision:saved.revision})
  const revised = { ...saved,notes:'Finished',status:'Finished' }
  const [latest] = (await ok<Desk>(await send('save',{...revised,member},first.cookie))).entries
  assert.notEqual(latest.revision,saved.revision)
  assert.deepEqual(latest,{...revised,revision:latest.revision})
  assert.deepEqual((await ok<Desk>(await send('session',{},second.cookie))).entries,[])
  const removal={id:entry.work.id,revision:latest.revision,member}
  assert.equal((await send('remove',removal,second.cookie)).status,409)
  assert.deepEqual((await ok<Desk>(await send('session',{},first.cookie))).entries,[latest])
  await ok(await send('remove',removal,first.cookie))
  assert.deepEqual((await ok<Desk>(await send('session',{},first.cookie))).entries,[])
})

const sample:Entry = {
  work:{id:'book-1',title:'Test book',kind:'nonfiction',authors:[],source:'Test',url:'https://example.test/',open:true,subjects:[]},
  notes:'My old note',status:'Reading',savedAt:'2026-01-02T03:04:05.000Z'
}
test('a stale bookmark, edit or removal cannot replace newer notes or restore a deletion',async()=>{
  const {credentials,cookie}=await register('tabs','192.0.2.8')
  const member=credentials.email
  const [old]=(await ok<Desk>(await send('save',{...sample,member},cookie))).entries
  const other=await send('login',credentials)
  assert.deepEqual((await ok<Desk>(other)).entries,[old])
  const [latest]=(await ok<Desk>(await send('save',{...old,member,notes:'New note',status:'Finished'},sessionCookie(other)))).entries
  const staleDelete={member,id:old.work.id,revision:old.revision}
  for(const [action,data] of [
    ['save',{...sample,member,notes:'',status:'Want to read'}],
    ['save',{...old,member,notes:'Another change'}],
    ['remove',staleDelete],
    ['remove',{member,id:old.work.id}]
  ] as const){
    const result=await send(action,data,cookie)
    assert.equal(result.status,409)
    assert.deepEqual((await result.json()).entries,[latest])
  }
  await ok(await send('remove',{...staleDelete,revision:latest.revision},cookie))
  const stale=await send('save',{...latest,member},cookie)
  assert.equal(stale.status,409)
  assert.deepEqual((await stale.json()).entries,[])
  const [recreated]=(await ok<Desk>(await send('save',{...sample,member},cookie))).entries
  assert.notEqual(recreated.revision,old.revision)
  assert.equal((await send('remove',staleDelete,cookie)).status,409)
  assert.deepEqual((await ok<Desk>(await send('session',{},cookie))).entries,[recreated])
})

test('switching accounts in a second tab never writes or returns the other shelf',async()=>{
  const a=await register('member-a','192.0.2.9'),b=await register('member-b','192.0.2.10')
  const member=a.credentials.email
  const [secret]=(await ok<Desk>(await send('save',{...sample,member:b.credentials.email,notes:'Second account'},b.cookie))).entries
  for(const [action,data] of [
    ['save',{...sample,member,work:{...sample.work,id:'new'}}],
    ['save',{...sample,member}],
    ['remove',{id:secret.work.id,member,revision:secret.revision}]
  ] as const){
    const response=await send(action,data,b.cookie)
    assert.equal(response.status,409)
    assert.deepEqual(Object.keys(await response.json()),['error'])
  }
  assert.equal((await send('save',sample,b.cookie)).status,428)
  assert.equal((await send('remove',{id:secret.work.id},b.cookie)).status,428)
  assert.deepEqual((await ok<Desk>(await send('session',{},b.cookie))).entries,[secret])
  assert.deepEqual((await ok<Desk>(await send('session',{},a.cookie))).entries,[])
})

test('old entries are readable without a migration and independent titles can change',async()=>{
  const {credentials,cookie}=await register('prior','192.0.2.11')
  const member=credentials.email,path='shelves/'+opaque('account:'+member)
  await write(path,[sample])
  const [legacy]=(await ok<Desk>(await send('session',{},cookie))).entries
  assert.ok(legacy.revision)
  assert.deepEqual((await read<Entry[]>(path))?.value,[sample])
  const [second]=(await ok<Desk>(await send('save',{...sample,member,work:{...sample.work,id:'book-2'}},cookie))).entries
  const [edited,kept]=(await ok<Desk>(await send('save',{...legacy,member,notes:'New'},cookie))).entries
  assert.deepEqual(kept,second)
  assert.equal(edited.notes,'New')
  assert.equal(edited.savedAt,sample.savedAt)
  assert.notEqual(edited.revision,legacy.revision)
  assert.equal((await send('save',{...legacy,member},cookie)).status,409)
  assert.deepEqual((await read<Entry[]>(path))?.value,[edited,second])
})

test('two simultaneous saves based on the same revision have one winner',async()=>{
  const {credentials,cookie}=await register('simultaneous','192.0.2.12')
  const member=credentials.email
  const [base]=(await ok<Desk>(await send('save',{...sample,member},cookie))).entries
  const replies=await Promise.all(['A','B'].map(notes=>send('save',{...base,member,notes},cookie)))
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,409])
  const entries=(await ok<Desk>(await send('session',{},cookie))).entries
  for(const reply of replies)assert.deepEqual((await reply.json()).entries,entries)
  assert.ok(['A','B'].includes(entries[0].notes))
})

function reviewedShelf(t:TestContext){
  const root=mkdtempSync(join(tmpdir(),'alexandria-shelf-'))
  const previous=process.env.OPENALEX_DIRECTORY
  t.after(()=>{
    invalidateEditions()
    if(previous===undefined)delete process.env.OPENALEX_DIRECTORY
    else process.env.OPENALEX_DIRECTORY=previous
    rmSync(root,{recursive:true,force:true})
  })
  const copy={sha256:'a'.repeat(64),pages:50,bytes:120000,credit:'Reviewed test edition',
    license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/'}
  const directory={...sample.work,id:'doab:32274',source:'Directory of Open Access Books'}
  const textbook={...sample.work,id:'otl:803',source:'Open Textbook Library',kind:'textbook' as const,title:'Textbook title'}
  const alex={...sample.work,id:'oa:W6432123456',source:'OpenAlex',identifiers:['W6432123456']}
  const held={...directory,id:'doab:99003'}
  const heldAlex={...alex,id:'oa:W6432123457',identifiers:['W6432123457']}
  mkdirSync(join(root,'fulltext'))
  writeFileSync(join(root,'fulltext','catalog.json'),JSON.stringify([
    {...directory,copy,identifiers:alex.identifiers},
    {...held,copy:{...copy,sha256:heldDigests()[0]},identifiers:heldAlex.identifiers}
  ]))
  process.env.OPENALEX_DIRECTORY=root
  invalidateEditions()
  return {directory,textbook,alex,copy,held,heldAlex}
}

test('simultaneous saves of one reviewed PDF under different IDs return the winning shelf entry',async t=>{
  const {directory,textbook,copy}=reviewedShelf(t)
  const {credentials,cookie}=await register('shelf-race','192.0.2.13')
  const member=credentials.email
  const replies=await Promise.all([directory,textbook].map(work=>
    send('save',{...sample,work,member,notes:'Note for '+work.id},cookie)))
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,409])
  const entries=(await ok<Desk>(await send('session',{},cookie))).entries
  assert.equal(entries.length,1)
  const [saved]=entries
  assert.equal(saved.work.copy?.sha256,copy.sha256)
  assert.equal(saved.notes,'Note for '+saved.work.id)
  assert.ok(saved.revision)
  for(const reply of replies){
    const body=await reply.json()
    assert.deepEqual(body.entries,entries)
    if(reply.status===409){
      assert.ok(body.error)
      assert.deepEqual(body.matchingIds,[saved.work.id])
    }
  }
})

test('existing duplicate PDF notes stay separate during conflict, precise edit and removal',async t=>{
  const {directory,textbook,alex}=reviewedShelf(t)
  const {credentials,cookie}=await register('shelf-legacy','192.0.2.14')
  const member=credentials.email,path='shelves/'+opaque('account:'+member)
  const originals=[{...sample,work:directory,notes:'Directory notes'},{...sample,work:textbook,notes:'Class notes'}]
  await write(path,originals)
  const entries=(await ok<Desk>(await send('session',{},cookie))).entries
  const conflict=await send('save',{...sample,work:alex,member},cookie)
  assert.equal(conflict.status,409)
  const body=await conflict.json()
  assert.ok(body.error)
  assert.deepEqual(body.entries,entries)
  assert.deepEqual(body.matchingIds.sort(),[directory.id,textbook.id])
  assert.deepEqual((await read<Entry[]>(path))?.value,originals)
  const [first,second]=entries
  const [updated,kept]=(await ok<Desk>(await send('save',{...second,notes:'Updated class notes',member},cookie))).entries
  assert.equal(updated.work.id,textbook.id)
  assert.equal(updated.notes,'Updated class notes')
  assert.notEqual(updated.revision,second.revision)
  assert.deepEqual(kept,first)
  const removal={member,id:textbook.id,revision:second.revision}
  assert.equal((await send('remove',removal,cookie)).status,409)
  const left=await ok<Desk>(await send('remove',{...removal,revision:updated.revision},cookie))
  assert.deepEqual(left.entries,[first])
  assert.deepEqual((await read<Entry[]>(path))?.value,[originals[0]])
})

test('PDF duplicate checks ignore client claims, matching titles, withheld files and other readers',async t=>{
  const {directory,textbook,alex,copy,held,heldAlex}=reviewedShelf(t)
  const a=await register('shelf-private-a','192.0.2.15'),b=await register('shelf-private-b','192.0.2.16')
  const member=a.credentials.email
  await ok(await send('save',{...sample,work:directory,member},a.cookie))
  const other=await ok<Desk>(await send('save',{...sample,work:textbook,member:b.credentials.email,notes:'Other reader'},b.cookie))
  assert.equal(other.entries.length,1)
  const switched=await send('save',{...sample,work:alex,member},b.cookie)
  assert.equal(switched.status,409)
  assert.deepEqual(Object.keys(await switched.json()),['error'])
  for(const work of [sample.work,held,heldAlex]){
    const result=await ok<Desk>(await send('save',{...sample,work:{...work,copy},member},a.cookie))
    assert.equal(result.entries[0].work.copy,undefined)
  }
  const conflict=await send('save',{...sample,work:{...alex,copy:{...copy,sha256:'b'.repeat(64)}},member},a.cookie)
  assert.equal(conflict.status,409)
  const body=await conflict.json()
  assert.deepEqual(body.matchingIds,[directory.id])
  assert.equal(body.entries.length,4)
  assert.deepEqual((await ok<Desk>(await send('session',{},b.cookie))).entries,other.entries)
})

test('quote validation and status changes stay inside the owner workflow', async () => {
  const reader = await register('requester','192.0.2.6')
  const ownerLogin = await send('login',owner)
  const adminCookie = sessionCookie(ownerLogin)
  assert.equal((await ok<Desk>(ownerLogin)).user?.admin,true)
  const request = {
    firstName:'Test',lastName:'Buyer',email:'contact@example.test',phone:'+1 202 555 0111',
    company:'Example Research', address:'1 Example Way', website:'https://example.test',
    ein:'00-0000000', model:'Language model',works:'Textbooks',tokens:'1000000',notes:'Test request'
  }
  for(const fields of [
    {ein:'00'}, {tokens:'0'}, {tokens:'1.3'}, {model:'Unknown'}, {works:'Unknown'},
    {email:'invalid'}, {phone:'1234'}, {website:'http://example.test'}
  ]){
    assert.equal((await send('quote',{...request,...fields},reader.cookie)).status,400)
  }
  type Inbox = { quotes:(Quote & {submittedBy:string})[] }
  const inbox = async () => (await ok<Inbox>(await send('inbox',{},adminCookie))).quotes
  assert.deepEqual(await inbox(),[])
  const ticket = await ok<{id:string}>(await send('quote',request,reader.cookie))
  assert.deepEqual(Object.keys(ticket),['id'])
  const quotes = await inbox()
  assert.equal(quotes.length,1)
  assert.equal(quotes[0].status,'New')
  assert.equal(quotes[0].id,ticket.id)
  assert.equal(quotes[0].submittedBy,reader.credentials.email)
  assert.equal(quotes[0].email,request.email)
  const change = { id:ticket.id,status:'Reviewing' }
  assert.equal((await send('status',change,reader.cookie)).status,403)
  assert.equal((await send('status',{...change,status:'Invalid'},adminCookie)).status,400)
  await ok(await send('status',change,adminCookie))
  assert.equal((await inbox())[0].status,'Reviewing')
  await ok(await send('status',{...change,status:'Closed'},adminCookie))
  assert.equal((await inbox())[0].status,'Closed')
})

test('changing a password revokes other sessions, and logout revokes the remaining session',async () => {
  const reader = await register('sessions','192.0.2.7')
  const other = sessionCookie(await send('login',reader.credentials))
  const current = reader.credentials.password
  const next = password()
  assert.equal((await send('change',{current:password(),next},reader.cookie)).status,400)
  assert.equal((await send('change',{current,next:current},reader.cookie)).status,400)
  await ok(await send('change',{current,next},reader.cookie))
  assert.equal((await ok<Desk>(await send('session',{},other))).user,null)
  assert.equal((await ok<Desk>(await send('session',{},reader.cookie))).user?.email,reader.credentials.email)
  const logout = await send('logout',{},reader.cookie)
  await ok(logout)
  assert.match(logout.headers.get('set-cookie')||'',/Max-Age=0/)
  assert.equal((await send('search',{q:''},reader.cookie)).status,401)
  assert.equal((await send('login',reader.credentials)).status,401)
  const login = await send('login',{...reader.credentials,password:next})
  assert.equal((await ok<Desk>(login)).user?.email,reader.credentials.email)
})

