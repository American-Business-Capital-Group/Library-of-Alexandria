import assert from 'node:assert/strict'
import {createHash, randomBytes} from 'node:crypto'
import {mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {after, before, beforeEach, test} from 'node:test'
import type {Entry, Work} from '../src/types.js'
import {pdfByteLimit} from '../server/pdf-limit.js'

// No saved credentials, real storage, outbound requests or listening socket.
delete process.env.VERCEL
delete process.env.BLOB_READ_WRITE_TOKEN
delete process.env.LIBRARY_ADMIN
process.env.LIBRARY_DB = ':memory:'
process.env.LIBRARY_KEY = randomBytes(32).toString('hex')
const root = mkdtempSync(join(tmpdir(), 'alexandria-local-reader-'))
const base = join(root, 'edition')
const dir = join(base, 'fulltext')
process.env.OPENALEX_DIRECTORY = base
const {desk} = await import('../server/desk.js')
const {invalidateEditions} = await import('../server/editions.js')
const {checkCatalogRoot, localReader} = await import('../server/local-reader.js')
const {heldDigests} = await import('../server/publication-holds.js')
const host = '127.0.0.1:4173'
const origin = 'http://' + host
const bytes = Buffer.from('%PDF-1.7\nSynthetic test fixture\n%%EOF\n')
const sha = (data:Buffer) => createHash('sha256').update(data).digest('hex')
const hash = sha(bytes)
const path = '/library/files/' + hash + '.pdf'
const file = join(dir, hash + '.pdf')
const catalog = join(dir, 'catalog.json')
const work:Work = {
  id:'doab:1234.5', title:'Reading test', authors:['A. Reader'], subjects:[], kind:'nonfiction',
  source:'Directory of Open Access Books', url:'https://example.test/book', open:true,
  copy:{sha256:hash, bytes:bytes.length, pages:1, license:'CC BY 4.0',
    licenseUrl:'https://creativecommons.org/licenses/by/4.0/', credit:'A. Reader'},
}
let cookie = ''
function post(action:string, data:unknown, token = cookie) {
  return desk(new Request(origin + '/api/desk', {method:'POST',
    headers:{origin, 'Content-Type':'application/json', 'X-Library':'desk', cookie:token},
    body:JSON.stringify({action, data})}), '192.0.2.22')
}
const read = (headers:Record<string,string> = {}, method = 'GET', url = path) =>
  localReader({url, method, headers:{host, cookie, ...headers}})
const manifest = (...rows:Work[]) => writeFileSync(catalog, JSON.stringify(rows))

function largeEdition(size:number) {
  const data = Buffer.alloc(size, 0x20)
  data.write('%PDF-1.7\n')
  data.write('Range across former limit', 13_999_990)
  data.write('\n%%EOF\n', size - 7)
  const digest = sha(data)
  manifest({...work, copy:{...work.copy!, sha256:digest, bytes:size}})
  writeFileSync(join(dir, digest + '.pdf'), data)
  return {url:path.replace(hash, digest), digest}
}

after(() => rmSync(root, {recursive:true, force:true}))
before(async () => {
  mkdirSync(dir, {recursive:true})
  const response = await post('register', {
    email:'test@example.test', password:randomBytes(24).toString('hex'), phone:'+1 202 555 0100',
    firstName:'Test', lastName:'Reader', city:'Test City', country:'US',
  })
  assert.equal(response.status, 200)
  cookie = response.headers.get('set-cookie')!.split(';')[0]
  assert.match(cookie, /^desk=/)
})
beforeEach(() => {
  rmSync(dir, {recursive:true, force:true})
  mkdirSync(dir)
  writeFileSync(file, bytes)
  manifest(work)
  invalidateEditions()
})

test('a local library session can save a hosted book and reopen the unchanged PDF', async () => {
  const response = await post('search', {q:'', source:'Hosted books'})
  const {items} = await response.json() as {items:Work[]}
  assert.equal(items[0].copy?.sha256, hash)
  const entry = {work:items[0], notes:'Private thought', status:'Reading', savedAt:new Date().toISOString()}
  assert.equal((await post('save', {...entry, member:'test@example.test'})).status, 200)
  const {entries} = await (await post('session', {})).json() as {entries:Entry[]}
  assert.equal(entries[0].work.copy?.sha256, hash)
  const full = await read({cookie:'other=test; ' + cookie, origin})
  assert.equal(full.status, 200)
  assert.deepEqual(full.body, bytes)
  assert.match(full.headers['Cache-Control'], /private, no-store/)
  assert.equal(full.headers['Content-Type'], 'application/pdf')
  assert.equal(full.headers['Content-Length'], String(bytes.length))
  assert.equal(full.headers['Cross-Origin-Resource-Policy'], 'same-origin')
  assert.equal(full.headers.ETag, '"' + hash + '"')
  const head = await read({}, 'HEAD')
  assert.equal(head.status, 200)
  assert.equal(head.body, undefined)
  assert.deepEqual(head.headers, full.headers)
})

test('anonymous, cross-origin, invalid-method and malformed path requests cannot get a file', async () => {
  for (const method of ['GET', 'HEAD']) {
    for (const value of ['', 'desk=invalid', '__Host-' + cookie]) {
      const reply = await read({cookie:value}, method)
      assert.equal(reply.status, 401)
      assert.equal(reply.body, undefined)
      assert.match(reply.headers['Cache-Control'], /no-store/)
    }
  }
  assert.equal((await read({host:'outside.example:4173'})).status, 403)
  assert.equal((await read({origin:'http://localhost:8080'})).status, 403)
  assert.equal((await read({'sec-fetch-site':'cross-site'})).status, 403)
  assert.equal((await read({}, 'POST')).status, 405)
  for (const url of [path + '?download=yes', path + '/extra', path.replace(hash, '..%2f' + hash),
    path.replace(hash, '../' + hash), path.replace(hash, hash.toUpperCase()), '/library/files/catalog.json']) {
    assert.equal((await read({}, 'GET', url)).status, 404)
  }
})

test('PDF byte ranges, suffixes and If-Range validate offsets and return the requested bytes', async () => {
  for (const [range, start, end] of [
    ['bytes=0-4', 0, 4], ['bytes=4-', 4, bytes.length-1], ['bytes=-5', bytes.length-5, bytes.length-1],
    ['bytes=6-999', 6, bytes.length-1], ['bytes=-999', 0, bytes.length-1],
  ] as const) {
    const part = await read({range, 'if-range':'"' + hash + '"'})
    assert.equal(part.status, 206)
    assert.equal(part.headers['Content-Range'], 'bytes ' + start + '-' + end + '/' + bytes.length)
    assert.equal(part.headers['Content-Length'], String(end-start+1))
    assert.deepEqual(part.body, bytes.subarray(start, end+1))
  }
  for (const range of ['bytes=-0', 'bytes=-', 'bytes=1-0', 'bytes=1-3,4-6', 'bytes=999-', 'bytes=9007199254740992-']) {
    const invalid = await read({range})
    assert.equal(invalid.status, 416)
    assert.equal(invalid.headers['Content-Range'], 'bytes */' + bytes.length)
    assert.equal(invalid.body, undefined)
  }
  const stale = await read({range:'bytes=2-4', 'if-range':'"other"'})
  assert.equal(stale.status, 200)
  assert.deepEqual(stale.body, bytes)
})

test('a signed-in reader receives the full 24 MB edition, a range and the final bytes', async () => {
  assert.equal(pdfByteLimit, 24_000_000)
  const {url, digest} = largeEdition(pdfByteLimit)
  assert.equal((await read({cookie:''}, 'GET', url)).status, 401)
  const full = await read({}, 'GET', url)
  assert.equal(full.status, 200)
  assert.equal(full.headers['Content-Length'], '24000000')
  assert.equal(full.body?.length, pdfByteLimit)
  assert.equal(sha(full.body!), digest)
  const part = await read({range:'bytes=13999990-14000014'}, 'GET', url)
  assert.equal(part.status, 206)
  assert.equal(part.headers['Content-Range'], 'bytes 13999990-14000014/24000000')
  assert.equal(part.body?.toString(), 'Range across former limit')
  const suffix = await read({range:'bytes=-7'}, 'GET', url)
  assert.equal(suffix.status, 206)
  assert.equal(suffix.headers['Content-Range'], 'bytes 23999993-23999999/24000000')
  assert.equal(suffix.body?.toString(), '\n%%EOF\n')
})

test('even a valid digest and a tiny range cannot bypass the 24 MB limit', async () => {
  const {url} = largeEdition(pdfByteLimit + 1)
  for (const [method, headers] of [['GET', {}], ['HEAD', {}], ['GET', {range:'bytes=0-4'}]] as const) {
    const reply = await read(headers, method, url)
    assert.equal(reply.status, 503)
    assert.equal(reply.body, undefined)
    assert.match(reply.headers['Cache-Control'], /no-store/)
  }
})

test('a catalog removal, unknown hash or publication hold takes effect even when the file exists', async () => {
  assert.equal((await read()).status, 200)
  manifest()
  assert.equal((await read()).status, 404)
  for (const held of heldDigests()) {
    manifest({...work, copy:{...work.copy!, sha256:held}})
    writeFileSync(join(dir, held + '.pdf'), bytes)
    assert.equal((await read({}, 'GET', path.replace(hash, held))).status, 404)
  }
  assert.equal((await read()).status, 404)
})

test('missing, truncated, substituted or malformed files fail closed for HEAD and partial reads', async () => {
  rmSync(file)
  assert.equal((await read()).status, 503)
  for (const body of [bytes.subarray(1), Buffer.from(bytes.toString().replace('fixture', 'changed'))]) {
    writeFileSync(file, body)
    assert.equal((await read({}, 'HEAD')).status, 503)
    assert.equal((await read({range:'bytes=0-4'})).status, 503)
  }
  const invalid = Buffer.from('This is not a PDF')
  const digest = sha(invalid)
  manifest({...work, copy:{...work.copy!, sha256:digest, bytes:invalid.length}})
  writeFileSync(join(dir, digest + '.pdf'), invalid)
  assert.equal((await read({}, 'GET', path.replace(hash, digest))).status, 503)
  writeFileSync(catalog, '{invalid')
  const reply = await read()
  assert.equal(reply.status, 503)
  assert.equal(reply.body, undefined)
  assert.ok(!JSON.stringify(reply).includes(root))
})

test('only .private or external storage is allowed, without symlinked manifests or PDFs', () => {
  const project = join(root, 'app')
  mkdirSync(join(project, 'public'), {recursive:true})
  assert.doesNotThrow(() => checkCatalogRoot(base, project))
  assert.doesNotThrow(() => checkCatalogRoot(join(project, '.private', 'books'), project))
  for (const name of ['.', 'public', 'dist', 'src', '.private-data']) {
    assert.throws(() => checkCatalogRoot(join(project, name), project))
  }
})

test('symlinks cannot redirect a private root into the project or substitute a manifest, folder or file',
  {skip: process.platform === 'win32'}, async () => {
    const project = join(root, 'web')
    mkdirSync(join(project, 'public'), {recursive:true})
    symlinkSync(join(project, 'public'), join(root, 'alias'), 'dir')
    assert.throws(() => checkCatalogRoot(join(root, 'alias'), project))
    for (const item of [file, catalog, dir]) {
      const target = item + '.saved'
      renameSync(item, target)
      symlinkSync(target, item)
      assert.equal((await read()).status, 503)
      rmSync(item)
      renameSync(target, item)
    }
  })

test('the session cannot retrieve further pages after logout', async () => {
  assert.equal((await post('logout', {})).status, 200)
  assert.equal((await read({range:'bytes=0-1'})).status, 401)
})
