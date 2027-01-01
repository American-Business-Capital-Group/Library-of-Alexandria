// Offline session expiry and recovery checks with synthetic accounts.
import assert from 'node:assert/strict'
import {existsSync,readFileSync as read} from 'node:fs'
import {createRequire} from 'node:module'
const {chromium}=createRequire(import.meta.url)('playwright-core')

const origin='https://alexandria.invalid'
const headers=Object.fromEntries(JSON.parse(read('vercel.json')).headers[0].headers.map(h=>[h.key,h.value]))
const owner='reader@example.invalid',other='friend@example.invalid'
const work={id:'doab:67890',kind:'nonfiction',open:true,title:'Synthetic Archive Manuscript',url:'https://example.invalid/item/1',authors:['Sample Author'],subjects:[],identifiers:['DOAB:67890'],source:'Directory of Open Access Books'}
const saved={work,status:'Reading',savedAt:'2026-01-15T00:00:00Z',revision:'a'.repeat(64),notes:'Original private annotation'}
const changed={...saved,status:'Want to read',revision:'b'.repeat(64),notes:'Second browser annotation'}
const copy={sha256:'a'.repeat(64),pages:100,bytes:400000,credit:'Example',license:'CC BY 4.0',licenseUrl:'https://creativecommons.org/licenses/by/4.0/'}
const alias={...work,id:'oa:W123',identifiers:['W123'],title:'Another listing',source:'OpenAlex',copy}
const draft='Unpublished note on page 725 — chapter Ω\nContinue tomorrow.'
const secrets=[draft.split('\n')[0],work.title,saved.notes,changed.notes]
const sensitive=value=>secrets.some(s=>value.includes(s))
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,
  headless:true,chromiumSandbox:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
 for(const width of [1400,390])for(const scenario of ['recover','discard','switch','changed','deleted','background','new','added','alias','aliasAdded']){
   const ctx=await browser.newContext({viewport:{width,height:870},serviceWorkers:'block'})
   const errors=[],events=[],saves=[]
   const across=scenario==='alias'||scenario==='aliasAdded'
   const listed=across?alias:work
   const catalog=across||['background','new','added'].includes(scenario)
   const unsaved=['new','added','aliasAdded'].includes(scenario)
   let entries=unsaved?[]:[across?{...saved,work:{...work,copy}}:saved],failed=false,expired=false
   function expire(route){
     expired=true
     if(scenario==='changed'||scenario==='added')entries=[changed]
     if(across)entries=[{...changed,work:{...work,copy}}]
     if(scenario==='deleted')entries=[]
     return route.fulfill({status:401,json:{error:'Session expired'}})
   }
   const desk=email=>({user:{firstName:email===owner?'Sample':'Other',lastName:'Reader',email,admin:false},entries:email===owner?entries:[]})
   await ctx.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url())
     if(url.origin!==origin){errors.push('unexpected outbound request');return route.abort()}
     if(sensitive(decodeURIComponent(req.url()))||sensitive(JSON.stringify(req.headers())))errors.push('private URL or header')
     if(url.pathname==='/api/desk'){
       const {action,data}=req.postDataJSON()
       events.push(action)
       if(action!=='save'&&sensitive(req.postData()))errors.push('private payload for '+action)
       if(action==='session')return route.fulfill({json:desk(owner)})
       if(action==='coverage'&&scenario==='background'&&!expired&&events.filter(a=>a==='coverage').length>1)return expire(route)
       if(action==='coverage')return route.fulfill({json:{counts:{otl:0,stax:0,doab:0},copies:0,pages:0,records:1}})
       if(action==='search')return route.fulfill({json:{items:catalog?[listed]:[],warnings:[],more:false}})
       if(action==='logout')return route.fulfill({json:{ok:true}})
       if(action==='login'){
         if(!failed){failed=true;return route.fulfill({status:401,json:{error:'Synthetic login failure'}})}
         return route.fulfill({json:desk(data.email)})
       }
       if(action==='save'){
         saves.push(data)
         if(!expired)return expire(route)
         if(scenario==='aliasAdded' && data.work.id===alias.id){
           return route.fulfill({status:409,json:{error:'PDF already saved',entries,matchingIds:[work.id]}})
         }
         entries=[{...saved,notes:data.notes,status:data.status,revision:'c'.repeat(64)}]
         return route.fulfill({json:{entries}})
       }
       errors.push('unexpected action '+action);return route.abort()
     }
     const path=url.pathname==='/library'?'dist/index.html':'dist'+url.pathname
     return existsSync(path)?route.fulfill({path,headers}):route.fulfill({status:404})
   })
   const page=await ctx.newPage()
   page.setDefaultTimeout(4000)
   page.on('pageerror',e=>errors.push(e.message))
   page.on('dialog',d=>{errors.push('unexpected native dialog');void d.dismiss()})
   const button=name=>page.getByRole('button',{name,exact:typeof name==='string'})
   const notes=page.getByLabel('Private notes'),status=page.getByLabel('Reading status')
   const nav=async name=>{
     if(width===390)await button('Open navigation').click()
     await button(name).click()
   }
   const privateCheck=async (checkDom=false)=>{
     const state=await page.evaluate(()=>JSON.stringify([sessionStorage,localStorage,document.cookie,history.state,location.href,window.name]))
     assert.ok(!sensitive(state),'draft or book escaped into browser storage')
     assert.ok(!sensitive(JSON.stringify(await ctx.storageState({indexedDB:true}))),'draft or book persisted')
     if(checkDom){
       const dom=await page.evaluate(()=>JSON.stringify([document.documentElement.outerHTML,...Array.from(document.querySelectorAll('input,textarea'),e=>e.value)]))
       assert.ok(!sensitive(dom),'private information visible on Auth or to another member')
     }
   }
   const login=async email=>{
     await page.locator('input[name=email]').fill(email)
     await page.locator('input[name=password]').fill('OnlySyntheticInput123')
     await button('Sign in').click()
   }
   const normalLibrary=async()=>{
     await page.getByRole('combobox',{name:/^Search by title/}).waitFor()
     assert.equal(await page.locator('dialog[open]').count(),0)
     assert.equal(await page.getByText(/Draft restored/i).count(),0)
   }
   try{
     if(scenario==='background')await page.clock.install()
     await page.goto(origin+'/library')
     if(catalog)await button('Details for '+listed.title).first().click()
     else{
       await nav(/^Bookshelf/)
       await button(/^Edit saved work/).click()
     }
     assert.equal(await notes.inputValue(),unsaved?'':saved.notes)
     await notes.fill(draft)
     await status.selectOption('Finished')
     if(scenario==='background')await page.clock.fastForward(121000)
     else await button(unsaved?'Save to bookshelf':'Save changes').click()
     let attempts=scenario==='background'?0:1
     await button('Sign in').waitFor()
     assert.equal(page.url(),origin+'/sign-in')
     await page.getByText(/same account in this tab/i).waitFor()
     await privateCheck(true)
     await login(owner)
     await page.getByText('Synthetic login failure').waitFor()
     await privateCheck(true)
     assert.equal(saves.length,attempts)
     const queries=events.filter(a=>a==='search').length
     await login(scenario==='switch'?other:owner)
     if(scenario==='switch'){
       await normalLibrary()
       await privateCheck(true)
     }else{
       await notes.waitFor()
       assert.equal(events.filter(a=>a==='search').length,queries)
       assert.equal((await page.locator('nav button[aria-current=page]').innerText()).includes('Bookshelf'),true)
       assert.equal(await notes.inputValue(),draft)
       assert.equal(await status.inputValue(),'Finished')
       const resumed=scenario==='aliasAdded'?alias:work
       assert.ok(await page.getByRole('dialog',{name:resumed.title}).isVisible())
       await page.getByText(/Draft restored/i).first().waitFor()
       await privateCheck()
       if(scenario==='alias')assert.equal(saves[0].work.id,work.id)
       if(scenario==='aliasAdded'){
         // Recovery drops any unverified copy. An explicit save must still
         // allow review if a different ID appeared during the expired session.
         await button('Save to bookshelf').click()
         await button('Use saved version').waitFor()
         assert.equal(saves[attempts++].work.copy,undefined)
       }
       if(across||['changed','deleted','added'].includes(scenario)){
         const removed=scenario==='deleted'
         await button(removed?'Accept removal':'Use saved version').waitFor()
         assert.ok(await button(removed?'Save to bookshelf':'Save changes').isDisabled())
         if(!removed){
           assert.equal(await page.getByLabel(/Latest saved notes/).inputValue(),changed.notes)
           assert.ok(await button('Remove').isDisabled())
         }
         await button('Keep editing my draft').click()
         assert.equal(await notes.inputValue(),draft)
         assert.equal(await status.inputValue(),'Finished')
       }
       assert.equal(saves.length,attempts,'unexpected automatic retry')
       if(scenario==='discard'){
         await button('Close details').click()
         await button('Discard changes').click()
       }else{
         await button(scenario==='deleted'||scenario==='new'?'Save to bookshelf':'Save changes').click()
         await button('Saved').waitFor()
         assert.equal(saves.length,attempts+1)
         assert.equal(saves[attempts].revision,['deleted','new'].includes(scenario)?undefined:across||['changed','added'].includes(scenario)?changed.revision:saved.revision)
         assert.equal(saves[attempts].member,owner)
         assert.equal(saves[attempts].work.id,work.id)
         assert.equal(saves[attempts].notes,draft)
         assert.equal(saves[attempts].status,'Finished')
         await button('Close details').click()
       }
       await button(/^Edit saved work/).waitFor()
     }
     await nav('Sign out')
     await button('Sign in').waitFor()
     await privateCheck(true)
     await login(owner)
     await normalLibrary()
     await nav(/^Bookshelf/)
     await button(/^Edit saved work/).click()
     const discarded=['discard','switch'].includes(scenario)
     assert.equal(await notes.inputValue(),discarded?saved.notes:draft)
     assert.equal(await status.inputValue(),discarded?saved.status:'Finished')
     assert.equal(saves.length,discarded?attempts:attempts+1)
     assert.equal(await page.getByText(/Draft restored/i).count(),0)
     assert.deepEqual(errors,[])
     console.log(width,scenario,'passed')
   }catch(error){console.log('Failure',width,scenario,errors,events);throw error}
   finally{await ctx.close()}
 }
}finally{await browser.close()}
