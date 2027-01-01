// Optional offline browser checks. Only the built app and synthetic data are used.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {readFileSync as read} from 'node:fs'
import {build} from 'vite'
const {chromium}=createRequire(import.meta.url)('playwright-core')
const origin='https://library.invalid'
const headers=Object.fromEntries(JSON.parse(read('vercel.json')).headers[0].headers.map(h=>[h.key,h.value]))

// Simulate a tab opened before a release. Only its HTML and main script
// survive. The first click on Read must use the current dist assets.
const {output}=await build({
  envDir:false,logLevel:'error',build:{write:false,copyPublicDir:false},
  plugins:[{name:'previous-tab',transform(code,id){
    if(id.endsWith('/src/main.tsx'))return code+'\ndocument.documentElement.dataset.tab="previous"'
  }}],
})
const oldMain=output.find(file=>file.type==='chunk' && file.isEntry)
const oldHtml=output.find(file=>file.fileName==='index.html')
assert(!read('dist/index.html','utf8').includes(oldMain.fileName))

// Omit the file identifier so the worker has to calculate a fingerprint.
function twoPages(){
  const page=n=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 550] /Resources << /Font << /F1 5 0 R >> >> /Contents '+n+' 0 R >>'
  const text=value=>{
    const body='BT /F1 20 Tf 50 400 Td ('+value+') Tj ET\n'
    return '<< /Length '+body.length+' >>\nstream\n'+body+'endstream'
  }
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    page(6),page(7),'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',text('Introduction'),text('Conclusions')]
  let pdf='%PDF-1.4\n'
  let table='xref\n0 8\n0000000000 65535 f \n'
  objects.forEach((body,i)=>{
    table+=String(pdf.length).padStart(10,'0')+' 00000 n \n'
    pdf+=(i+1)+' 0 obj\n'+body+'\nendobj\n'
  })
  return Buffer.from(pdf+table+'trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n')
}
const pdf=twoPages()
const sha256=createHash('sha256').update(pdf).digest('hex')
const work={id:'example',title:'Sample book',source:'Test',authors:['Sample Writer'],subjects:[],kind:'nonfiction',open:true,
  copy:{sha256,bytes:pdf.length,pages:2,credit:'Example',license:'Example',licenseUrl:'https://example.org/'}}
const entry={work,revision:'one',status:'Reading',notes:'First draft',savedAt:'2025-02-02T05:00:00Z'}
const olderEngine=`
delete Promise.withResolvers
delete Uint8Array.prototype.toHex
delete ArrayBuffer.prototype.transferToFixedLength
delete Array.prototype.toSpliced
delete AbortSignal.any
globalThis.confirm=()=>{ throw new Error('Unexpected host dialog') }
for(const m of [Map,WeakMap]){
  delete m.prototype.getOrInsertComputed
  delete m.prototype.getOrInsert
}
`
const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.CHROME_BIN})
try{
  for(const width of [1400,390]){
    const context=await browser.newContext({viewport:{width,height:870},serviceWorkers:'block'})
    const errors=[],removals=[]
    let workers=0
    context.on('page',tab=>{
      tab.on('pageerror',e=>errors.push(String(e)))
      tab.on('dialog',d=>{errors.push('Native prompt');void d.dismiss()})
    })
    context.setDefaultTimeout(7500)
    await context.addInitScript({content:olderEngine})
    if(width===390)await context.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}))
    await context.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url())
      if(url.origin!==origin)return route.abort()
      if(url.pathname==='/api/desk'){
        const {action,data}=req.postDataJSON()
        if(action==='remove')removals.push(data.revision)
        const json={
          session:{user:{firstName:'Test',lastName:'Reader',email:'reader@example.org',admin:false},entries:[entry]},
          coverage:{counts:{otl:1,stax:1,doab:1},records:3,copies:1,pages:2,bytes:pdf.length},
          search:{items:[work],more:false,warnings:[]},
          save:{error:'Conflict',entries:[{...entry,revision:'two',notes:'Newer copy'}]},
          remove:{entries:[]}
        }[action]
        return route.fulfill({status:action==='save'?409:json?200:404,json:json||{}})
      }
      if(url.pathname==='/library/files/'+sha256+'.pdf')return route.fulfill({contentType:'application/pdf',body:pdf})
      if(url.pathname==='/library')return route.fulfill({path:'dist/index.html',headers})
      if(!/^\/assets\/[\w.-]+$|^\/badge\.png$/.test(url.pathname))return route.abort()
      const path='dist'+url.pathname
      if(url.pathname.includes('/pdf.worker-')){
        workers++
        return route.fulfill({body:olderEngine+read(path,'utf8'),contentType:'text/javascript',headers})
      }
      return route.fulfill({path,headers})
    })
    const page=await context.newPage()
    const button=(name,scope=page)=>scope.getByRole('button',{name,exact:typeof name==='string'})
    const prompt=page.getByRole('alertdialog')
    async function checkPrompt(){
      await prompt.waitFor()
      assert(await button('Cancel',prompt).evaluate(el=>el===document.activeElement))
      assert(await prompt.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    }
    const notes=page.getByLabel('Private notes')
    try{
      await page.route(origin+'/library',route=>route.fulfill({body:oldHtml.source,contentType:'text/html',headers}),{times:1})
      await page.route(origin+'/'+oldMain.fileName,route=>route.fulfill({body:oldMain.code,contentType:'text/javascript',headers}),{times:1})
      await page.goto(origin+'/library')
      await button(/^Details for/).click()
      assert.equal(await page.locator('html').getAttribute('data-tab'),'previous')
      assert.equal(workers,0)
      await button('Read library PDF').click()
      const canvas=page.locator('.la-reader-page canvas')
      await canvas.waitFor()
      assert(await canvas.evaluate(c=>c.width>200 && c.height>200 && c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===0 && v<80)))
      assert.equal(workers,1)
      await button('Find in book').click()
      await page.getByRole('searchbox',{name:'Find text'}).fill('Conclusions')
      await button('Find').click()
      await page.locator('article mark').first().waitFor()
      await button('Close search').click()
      await button('Bookmark page').click()
      await button('Close reader').click()
      await button('Resume page 2').click()
      await page.getByLabel('Bookmarked pages').waitFor()

      // A missing main script leaves a working link to this same route.
      // A missing engine must never reload the tab or erase an unsaved edit.
      const retry=await context.newPage()
      const miss=route=>route.fulfill({status:404,body:'Not found'})
      await retry.route('**/assets/index-*.js',miss,{times:1})
      await retry.goto(origin+'/library')
      const reload=retry.getByRole('link',{name:'Reload this page'})
      await reload.click()
      await button(/^Details for/,retry).click()
      assert.equal(retry.url(),origin+'/library')
      assert.equal(await retry.locator('#library-recovery').count(),0)
      const draft=retry.getByLabel('Private notes')
      await draft.fill('Unsent during update')
      await retry.route('**/assets/pdfEngine-*.js',miss)
      await button('Resume page 2',retry).click()
      const fallback=retry.locator('.la-reader-page')
      await fallback.getByText(/reader could not start/).waitFor()
      assert.equal(await fallback.getByRole('link',{name:'Open PDF'}).getAttribute('href'),'/library/files/'+sha256+'.pdf#page=2')
      await button('Close reader',retry).click()
      assert.equal(await draft.inputValue(),'Unsent during update')
      await retry.close()
      console.log(width,'old tab opened current PDF reader, startup retry and missing engine retained page and draft')

      await button('Clear progress').click()
      await checkPrompt()
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('Escape')
      await prompt.waitFor({state:'hidden'})
      assert.equal(await button('Bookmark page').getAttribute('aria-pressed'),'true')
      assert.equal(await page.getByLabel('Page number').inputValue(),'2')
      await button('Clear progress').click()
      await button('Clear progress',prompt).click()
      await page.getByLabel('Bookmarked pages').waitFor({state:'hidden'})
      assert.equal(await page.getByLabel('Page number').inputValue(),'1')
      assert.equal(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('loa:page:')).length),0)

      // Both readers start without bookmarks. A turn in the other tab must
      // keep the first tab's bookmark without moving the first tab's view.
      const other=await context.newPage()
      await other.goto(origin+'/library')
      await button(/^Details for/,other).click()
      await button('Read library PDF',other).click()
      await other.getByText('Progress saved on this device').waitFor()
      await button('Next page',other).waitFor()
      await button('Bookmark page').click()
      await button('Next page',other).click()
      const stored=()=>page.evaluate(()=>{
        const key=Object.keys(localStorage).find(k=>k.startsWith('loa:page:'))
        return key?JSON.parse(localStorage.getItem(key)):null
      })
      await other.waitForFunction(()=>Object.keys(localStorage).some(k=>
        k.startsWith('loa:page:') && JSON.parse(localStorage.getItem(k))?.page===2))
      assert.deepEqual(await stored(),{page:2,bookmarks:[1]},'A page turn in a second tab lost the first bookmark')
      await other.getByLabel('Bookmarked pages').waitFor()
      assert.equal(await page.getByLabel('Page number').inputValue(),'1')
      assert.equal(await other.getByLabel('Page number').inputValue(),'2')
      await button('Close reader').click()
      await button('Resume page 2').click()
      await button('Bookmark page').waitFor()
      assert.equal(await page.getByLabel('Page number').inputValue(),'2')

      // An already open confirmation must never clear a newer bookmark.
      await button('Clear progress').click()
      await checkPrompt()
      await button('Bookmark page',other).click()
      await prompt.waitFor({state:'hidden'})
      await page.locator('select[aria-label="Bookmarked pages"] option[value="2"]').waitFor({state:'attached'})
      assert.deepEqual(await stored(),{page:2,bookmarks:[1,2]})
      assert.equal(await button('Bookmark page').getAttribute('aria-pressed'),'true')
      await button('Bookmark page').click()
      await other.locator('select[aria-label="Bookmarked pages"] option[value="2"]').waitFor({state:'detached'})
      assert.equal(await button('Bookmark page',other).getAttribute('aria-pressed'),'false')
      assert.deepEqual(await stored(),{page:2,bookmarks:[1]})
      await button('Clear progress').click()
      await button('Clear progress',prompt).click()
      await other.getByLabel('Bookmarked pages').waitFor({state:'hidden'})
      assert.equal(await other.getByLabel('Page number').inputValue(),'1')
      assert.equal(await stored(),null)
      await button('Next page',other).click()
      await button('Close reader').click()
      await button('Resume page 2').waitFor()
      assert.deepEqual(await stored(),{page:2,bookmarks:[]})
      if(width===1400){
        await button('Resume page 2').click()
        await button('Previous page').click()
        await page.waitForFunction(()=>Object.keys(localStorage).some(k=>
          k.startsWith('loa:page:') && JSON.parse(localStorage.getItem(k))?.page===1))
        await Promise.all([button('Bookmark page').click(),button('Bookmark page',other).click()])
        for(const tab of [page,other])await tab.getByText('Saved (2)',{exact:true}).waitFor({state:'attached'})
        assert.deepEqual(await stored(),{page:1,bookmarks:[1,2]})
        await button('Close reader').click()
      }
      await other.close()
      // Storage may be unavailable in a private or embedded browser.
      const prior=await stored()
      const restricted=await context.newPage()
      await restricted.addInitScript(()=>{
        Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Unavailable','SecurityError')}})
      })
      await restricted.goto(origin+'/library')
      await button(/^Details for/,restricted).click()
      await button('Read library PDF',restricted).click()
      await restricted.getByText('Progress lasts until you close details').waitFor()
      await button('Next page',restricted).click()
      await button('Bookmark page',restricted).click()
      await button('Close reader',restricted).click()
      await button('Resume page 2',restricted).click()
      await restricted.getByLabel('Bookmarked pages').waitFor()
      assert.deepEqual(await stored(),prior)
      await restricted.close()
      await notes.fill('Unsent edits')
      await button('Close details').click()
      await checkPrompt()
      await page.keyboard.press('Enter')
      await prompt.waitFor({state:'hidden'})
      assert.equal(await notes.inputValue(),'Unsent edits')
      await button('Save changes').click()
      await button('Use saved version').click()
      await checkPrompt()
      await button('Cancel',prompt).click()
      assert.equal(await notes.inputValue(),'Unsent edits')
      await button('Use saved version').click()
      await button('Discard changes',prompt).click()
      assert.equal(await notes.inputValue(),'Newer copy')
      await notes.fill('Unsent edits')
      await page.keyboard.press('Escape')
      await button('Discard changes',prompt).click()
      await button(/^Details for/).click()
      assert.equal(await notes.inputValue(),'Newer copy')
      await button('Remove').click()
      await checkPrompt()
      await page.keyboard.press('Escape')
      await prompt.waitFor({state:'hidden'})
      assert.deepEqual(removals,[])
      await button('Remove').click()
      await button('Remove work',prompt).click()
      await button(/^Save to bookshelf/).waitFor()
      assert.deepEqual(removals,['two'])
      assert.deepEqual(errors,[])
      console.log(width,'PDF render, search, two-tab bookmarks, resume, clear, draft conflict, discard and removal passed')
    }catch(error){console.error(errors,await page.locator('body').innerText().then(t=>t.slice(-350)));throw error}
    finally{await context.close()}
  }
}finally{await browser.close()}
