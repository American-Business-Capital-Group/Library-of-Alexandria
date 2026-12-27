import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { before, test } from 'node:test'
import type { Desk, Entry, Quote, Results } from '../src/types.js'

// node --test runs this file in its own process. Set these before importing
// store.ts, whose local/cloud decision is made when the module first loads.
delete process.env.VERCEL
delete process.env.BLOB_READ_WRITE_TOKEN
delete process.env.LIBRARY_ADMIN
process.env.LIBRARY_DB = ':memory:'
process.env.LIBRARY_KEY = randomBytes(32).toString('hex')

const { hash } = await import('../server/auth.js')
const { desk } = await import('../server/desk.js')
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
  const invalid = { ...entry,work:{ ...entry.work,url:'http://example.test/book' } }
  assert.equal((await send('save',invalid,first.cookie)).status,400)
  assert.equal((await send('search',{q:'',page:0},first.cookie)).status,400)
  assert.deepEqual((await ok<Pick<Desk,'entries'>>(await send('save',entry,first.cookie))).entries,[entry])
  const revised = { ...entry,notes:'Finished',status:'Finished' }
  assert.deepEqual((await ok<Pick<Desk,'entries'>>(await send('save',revised,first.cookie))).entries,[revised])
  assert.deepEqual((await ok<Desk>(await send('session',{},second.cookie))).entries,[])
  await ok(await send('remove',{ id:entry.work.id },second.cookie))
  assert.deepEqual((await ok<Desk>(await send('session',{},first.cookie))).entries,[revised])
  await ok(await send('remove',{ id:entry.work.id },first.cookie))
  assert.deepEqual((await ok<Desk>(await send('session',{},first.cookie))).entries,[])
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

