import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Exercise the deployed adapter without a database, accounts, or real media.
const buildModule = '../extras/site/build.mjs'
const { bundleWorker } = await import(buildModule)
const clip = Buffer.from('0123456789abcdef')
const shell = '<html><body>fixture</body></html>'
const downloads = ['Mac','Windows'].map(platform => '/downloads/The-Library-of-Alexandria-'+platform+'.zip')
const archive = Buffer.from('504b0506000000000000000000000000000000000000','hex')
const source = await bundleWorker({
  '/index.html': ['text/html; charset=utf-8', shell],
  '/assets/pdfEngine-active.js': ['text/javascript; charset=utf-8','export const active=true'],
  '/alexandria.mp4': ['video/mp4', clip.toString('base64'), '"version-1"'],
  '/alexandria.jpg': ['image/jpeg', 'AQID'],
  ...Object.fromEntries(downloads.map(path=>[path,['application/zip',archive.toString('base64'),'"archive-1"']])),
})
const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const request = (path:string, headers:Record<string,string>={}, method='GET'):Promise<Response> =>
  worker.fetch(new Request('https://library.example.org'+path, {method,headers}), {})

test('Worker and Vercel serve only the specified page routes', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url),'utf8'))
  const routes = ['/sign-in','/create-account','/library','/about','/download'].flatMap(path => [path,path+'/'])
  assert.deepEqual(config.rewrites, routes.map(source=>({source,destination:'/index.html'})))
  for (const path of ['/',...routes]) {
    const page = await request(path+'?query=example')
    assert.equal(page.status,200)
    assert.equal(await page.text(),shell)
    assert.equal((await request(path,{},'HEAD')).body,null)
    assert.equal((await request(path,{},'POST')).status,405)
  }
  for (const path of ['/sign-in/unknown','/library/secret','/.private/key','/api/unknown','/missing.mp4','/downloads/private.zip']) {
    assert.equal((await request(path)).status,404)
  }
  assert.equal((await request('/api/desk',{},'POST')).status,503)
  assert.equal((await request('/alexandria.jpg')).headers.get('content-type'),'image/jpeg')
})

test('missing release assets can be retried while published scripts remain immutable',async()=>{
  for(const path of ['/assets/index-retired.js','/assets/pdfEngine-next.js','/assets/index-next.css']){
    for(const method of ['GET','HEAD']){
      const response=await request(path,{},method)
      assert.equal(response.status,404)
      assert.equal(response.headers.get('cache-control'),'no-store')
    }
  }
  const script=await request('/assets/pdfEngine-active.js')
  assert.equal(script.status,200)
  assert.match(script.headers.get('cache-control')||'',/immutable/)
  assert.equal((await request('/library')).headers.get('cache-control'),'private, no-cache')
})

test('Mac and Windows downloads are named ZIP attachments with resumable transfers', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url),'utf8'))
  for(const path of downloads) {
    const name = path.split('/').at(-1)
    const disposition = 'attachment; filename="'+name+'"'
    const policy=config.headers.find((entry:{source:string})=>entry.source===path)
    assert.deepEqual(policy.headers,[
      {key:'Content-Type',value:'application/zip'},
      {key:'Content-Disposition',value:disposition},
    ])
    const head=await request(path,{},'HEAD')
    assert.equal(head.status,200)
    assert.equal(head.body,null)
    assert.equal(head.headers.get('content-length'),String(archive.length))
    assert.equal(head.headers.get('accept-ranges'),'bytes')
    const full=await request(path)
    assert.equal(full.status,200)
    assert.equal(full.headers.get('content-type'),'application/zip')
    assert.equal(full.headers.get('content-disposition'),disposition)
    assert.deepEqual(Buffer.from(await full.arrayBuffer()),archive)
    const partial=await request(path,{range:'bytes=2-','if-range':'"archive-1"'})
    assert.equal(partial.status,206)
    assert.equal(partial.headers.get('content-type'),'application/zip')
    assert.equal(partial.headers.get('content-disposition'),disposition)
    assert.equal(partial.headers.get('content-range'),'bytes 2-21/22')
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()),archive.subarray(2))
  }
})

test('Worker supports MP4 metadata, byte ranges, seeking and cache validation', async () => {
  const path = '/alexandria.mp4'
  const head = await request(path,{},'HEAD')
  assert.equal(head.status,200)
  assert.equal(head.body,null)
  assert.equal(head.headers.get('content-type'),'video/mp4')
  assert.equal(head.headers.get('accept-ranges'),'bytes')
  assert.equal(head.headers.get('content-length'),String(clip.length))
  assert.match(head.headers.get('content-security-policy')||'', /media-src 'self'/)
  for (const [range,start,end] of [
    ['0-1',0,1],['1-6',1,6],['2-2',2,2],['7-',7,15],['-3',13,15],['-100',0,15],['12-100',12,15],
  ] as const) {
    const response = await request(path,{range:'bytes='+range,'if-range':'"version-1"'})
    assert.equal(response.status,206)
    assert.equal(response.headers.get('content-range'),'bytes '+start+'-'+end+'/'+clip.length)
    assert.equal(response.headers.get('content-length'),String(end-start+1))
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),clip.subarray(start,end+1))
  }
  for(const range of ['bytes=16-','bytes=2-1','bytes=-0']){
    const response=await request(path,{range})
    assert.equal(response.status,416)
    assert.equal(response.headers.get('content-range'),'bytes */'+clip.length)
  }
  assert.equal((await request(path,{'if-none-match':'"version-1"'})).status,304)
  const stale=await request(path,{range:'bytes=0-1','if-range':'"old"'})
  assert.equal(stale.status,200)
  assert.deepEqual(Buffer.from(await stale.arrayBuffer()),clip)
})
