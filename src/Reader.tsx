import {useEffect, useRef, useState, type KeyboardEvent} from 'react'
import {BookOpen, Bookmark, ChevronLeft, ChevronRight, Download, ExternalLink, FileText,
  LoaderCircle, Minus, Plus, Search, X} from 'lucide-react'
import type {PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask} from 'pdfjs-dist'
import license from 'pdfjs-dist/LICENSE?raw'
import coreLicense from 'core-js/LICENSE?raw'
import type {Work} from './types'
import {ConfirmAction} from './ConfirmAction'
import {positionKey, restore, start, changePosition, pageText, findPage, literal, type Position, type ProgressChange} from './reading'

type Edition={title:string;copy:NonNullable<Work['copy']>}

export function ReaderEntry(props:Edition & {member:string}) {
  if(!/^[0-9a-f]{64}$/.test(props.copy.sha256))return null
  return <DeviceReader key={props.member+':'+props.copy.sha256} {...props} />
}

function DeviceReader({title,copy,member}:Edition & {member:string}) {
  const [view,setView]=useState<number>()
  const [key,setKey]=useState<string|null>()
  const [saved,setSaved]=useState(start)
  const latest=useRef(saved)
  const [reset,setReset]=useState(0)
  const pages=copy.pages
  function refresh(value:Position|null){
    latest.current=value??start()
    setSaved(latest.current)
    if(!value){
      setView(page=>page===undefined?undefined:1)
      setReset(n=>n+1)
    }
  }
  useEffect(()=>{
    let active=true
    positionKey(member,copy.sha256).then(id=>{
      if(!active)return
      refresh(restore(localStorage.getItem(id),pages))
      setKey(id)
    }).catch(()=>{if(active)setKey(null)})
    return ()=>{active=false}
  },[copy.sha256,pages,member])
  useEffect(()=>{
    if(!key)return
    const sync=(event?:StorageEvent)=>{
      if(event && event.key!==null && event.key!==key)return
      try{
        // A queued storage event can describe an older write.
        const value=localStorage.getItem(key)
        refresh(value===null?null:restore(value,pages))
      }catch{setKey(null)}
    }
    window.addEventListener('storage',sync)
    sync()
    return ()=>window.removeEventListener('storage',sync)
  },[key,pages])
  function remember(change:ProgressChange){
    if(change.type==='visit')setView(change.page)
    function commit(){
      if(!key){refresh(changePosition(latest.current,change));return}
      let current=latest.current
      try{
        current=restore(localStorage.getItem(key),pages)
        const next=changePosition(current,change)
        if(next===null)localStorage.removeItem(key)
        else if(next!==current)localStorage.setItem(key,JSON.stringify(next))
        refresh(next)
      }catch{
        setKey(null)
        refresh(changePosition(current,change))
      }
    }
    // Serialize simultaneous writes where Web Locks is available. Older
    // WebViews still merge each action with a fresh read before writing.
    try{
      if(key && navigator.locks){
        void navigator.locks.request(key,commit).catch(commit)
        return
      }
    }catch{/* Private browsing may restrict the lock manager. */}
    commit()
  }
  const url='/library/files/'+copy.sha256+'.pdf'
  return <>
    <button type="button" className="la-btn la-primary" disabled={key===undefined} onClick={()=>setView(saved.page)}>
      <BookOpen />{saved.page>1?'Resume page '+saved.page:'Read library PDF'}</button>
    <a className="la-btn" href={url} target="_blank" rel="noopener noreferrer">Open PDF <ExternalLink /></a>
    {view!==undefined && <Reader {...{title,copy,url,saved,remember,reset}} page={view} persistent={!!key} close={()=>setView(undefined)} />}
  </>
}

async function extract(doc:PDFDocumentProxy,n:number) {
  const page=await doc.getPage(n)
  try{return pageText((await page.getTextContent()).items)}
  finally{page.cleanup()}
}

function Page({doc,page,zoom,textMode,term}:{doc:PDFDocumentProxy;page:number;zoom:number;textMode:boolean;term:string}){
  const paper=useRef<HTMLCanvasElement>(null)
  const body=useRef<HTMLElement>(null)
  const [text,setText]=useState('')
  const [busy,setBusy]=useState(true)
  const [error,setError]=useState(false)
  useEffect(()=>{
    let active=true
    let render:RenderTask|undefined
    let timer=0
    const canvas=paper.current
    const observer=new ResizeObserver(()=>{
      window.clearTimeout(timer)
      timer=window.setTimeout(()=>{void draw().catch(()=>{if(active)setError(true)})},100)
    })
    async function draw(){
      if(!canvas || !body.current)return
      const pdf=await doc.getPage(page)
      if(!active)return
      const base=pdf.getViewport({scale:1})
      // Fit the available column at 100%. Limit the backing canvas on
      // high-density devices, including unusual landscape/very tall pages.
      const width=Math.max(1,Math.min(body.current.clientWidth-32,900))*zoom/100
      const scale=Math.min(width/base.width*Math.min(window.devicePixelRatio,2),
        8192/Math.max(base.width,base.height),Math.sqrt(10_000_000/(base.width*base.height)))
      const viewport=pdf.getViewport({scale})
      render?.cancel()
      canvas.width=Math.ceil(viewport.width)
      canvas.height=Math.ceil(viewport.height)
      canvas.style.width=width+'px'
      const task=pdf.render({canvas,viewport})
      render=task
      try{await task.promise}
      catch(e){if(task!==render || !active)return;throw e}
      finally{pdf.cleanup()}
      if(active)setBusy(false)
    }
    if(textMode){
      extract(doc,page).then(value=>{
        if(active){setText(value);setBusy(false)}
      }).catch(()=>{if(active)setError(true)})
    } else if(body.current)observer.observe(body.current)
    return ()=>{
      active=false
      observer.disconnect()
      window.clearTimeout(timer)
      render?.cancel()
    }
  },[doc,page,textMode,zoom])
  useEffect(()=>{
    if(!busy && term)body.current?.querySelector('mark')?.scrollIntoView({block:'center'})
  },[busy,term])
  return <section ref={body} className="la-reader-page" tabIndex={0} aria-label={'Page '+page}>
    {error?<p role="alert">This page could not be displayed. Try opening the original PDF.</p>
      :<>
        {busy && <p role="status"><LoaderCircle className="la-spin" /> Preparing page {page}…</p>}
        {textMode
          ?!busy && <article dir="auto">{!text?'No searchable text on this page. Switch to the page image to read it.':
            term?text.split(literal(term)).map((s,i)=>i%2?<mark key={i}>{s}</mark>:s):text}</article>
          :<canvas ref={paper} aria-label={'Page '+page+'. Select Text view for a readable transcript.'} role="img" />}
      </>}
  </section>
}

function Reader({title,copy,url,page,saved,remember,reset,persistent,close}:Edition & {
  url:string; page:number; saved:Position; remember:(change:ProgressChange)=>void; reset:number; persistent:boolean; close:()=>void
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const query=useRef<HTMLInputElement>(null)
  const scan=useRef<AbortController | undefined>(undefined)
  const [book,setBook]=useState<PDFDocumentProxy>()
  const [loadError,setLoadError]=useState<'reader'|'edition'>()
  const [zoom,setZoom]=useState(100)
  const [plain,setPlain]=useState(false)
  const [finding,setFinding]=useState(false)
  const [term,setTerm]=useState('')
  const [message,setMessage]=useState('')
  const [scanning,setScanning]=useState(false)
  const [clearing,setClearing]=useState<Position>()
  const {bookmarks}=saved
  useEffect(()=>{stop();setTerm('')},[reset])
  const pinned=bookmarks.includes(page)
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    let active=true
    let task:PDFDocumentLoadingTask|undefined
    async function load(){
      const engine=await import('./pdfEngine').catch(()=>undefined)
      if(!active)return
      if(!engine){setLoadError('reader');return}
      task=engine.openBook(url)
      const pdf=await task.promise
      if(pdf.numPages!==copy.pages)throw Error('Wrong edition')
      if(active)setBook(pdf)
    }
    load().catch(e=>{
      if(!active)return
      if(e?.status===401)window.dispatchEvent(new Event('expired'))
      else setLoadError('edition')
    })
    return ()=>{
      active=false
      scan.current?.abort()
      void task?.destroy().catch(()=>{})
      el.close()
    }
  },[url,copy.pages])

  function stop(){
    scan.current?.abort()
    setScanning(false)
    setMessage('')
  }
  function jump(to:number){
    if(!Number.isInteger(to) || to<1 || to>copy.pages)return
    stop()
    remember({type:'visit',page:to})
  }
  function toggleSearch(show:boolean){
    stop()
    setFinding(show)
    if(show)requestAnimationFrame(()=>query.current?.focus())
    else setTerm('')
  }
  async function search(direction:1|-1,newSearch=false){
    const q=query.current?.value.trim()
    if(!q || !book)return
    stop()
    const controller=new AbortController()
    scan.current=controller
    const {signal}=controller
    setScanning(true)
    try{
      const result=await findPage(n=>extract(book,n),book.numPages,newSearch||term!==q?page:page+direction,
        direction,q,signal,n=>setMessage('Checking page '+n+' of '+book.numPages))
      if(signal.aborted)return
      if(!result){
        setTerm('')
        setMessage('No match in the searchable text.')
      }else{
        setTerm(q)
        setPlain(true)
        remember({type:'visit',page:result})
        setMessage(result===page && !newSearch?'Only this page matches.':'Match on page '+result)
      }
    }catch{if(!signal.aborted)setMessage('Search interrupted. Try the original PDF.')}
    finally{if(!signal.aborted)setScanning(false)}
  }
  function keys(e:KeyboardEvent){
    if(e.altKey)return
    if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='f'){
      e.preventDefault()
      toggleSearch(true)
      return
    }
    if(e.ctrlKey || e.metaKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)return
    if(e.key==='ArrowLeft' || e.key==='ArrowRight'){
      e.preventDefault()
      jump(page+(e.key==='ArrowLeft'?-1:1))
    }
  }
  return <dialog className="la-reader" ref={dialog} onClick={e=>e.stopPropagation()} aria-label={'Reading '+title} onKeyDown={keys}
    onCancel={e=>{e.preventDefault();e.stopPropagation();if(finding)toggleSearch(false);else close()}}>
    <header>
      <BookOpen /><strong title={title}>{title}</strong>
      <a href={url+'#page='+page} target="_blank" rel="noopener noreferrer" title="Open PDF in a new tab" aria-label="Open PDF in a new tab"><ExternalLink /></a>
      <a href={url} download={title.slice(0,100)+'.pdf'} title="Download PDF" aria-label="Download PDF"><Download /></a>
      <button onClick={close} aria-label="Close reader" title="Close reader"><X /></button>
    </header>
    {book?<><div className="la-reader-controls">
      <form onSubmit={e=>{e.preventDefault();jump(Number(new FormData(e.currentTarget).get('page')));e.currentTarget.querySelector('input')?.blur()}} aria-label="Go to page">
        <button type="button" onClick={()=>jump(page-1)} disabled={page<=1} title="Previous page" aria-label="Previous page"><ChevronLeft /></button>
        <input key={page} aria-label="Page number" name="page" type="number" min={1} max={copy.pages} required inputMode="numeric" defaultValue={page}/>
        <span>of {copy.pages}</span>
        <button type="button" onClick={()=>jump(page+1)} disabled={page>=copy.pages} title="Next page" aria-label="Next page"><ChevronRight /></button>
      </form>
      <div>
        <button aria-label="Bookmark page" title="Bookmark page" aria-pressed={pinned} onClick={()=>remember({type:'bookmark',page,add:!pinned})}><Bookmark fill={pinned?'currentColor':'none'}/></button>
        {bookmarks.length>0 && <select aria-label="Bookmarked pages" value="" onChange={e=>jump(Number(e.target.value))}>
          <option value="" disabled>Saved ({bookmarks.length})</option>
          {bookmarks.map(n=><option value={n} key={n}>Page {n}</option>)}
        </select>}
      </div>
      <div>
        {!plain && <>
          <button onClick={()=>setZoom(zoom-25)} disabled={zoom<=50} aria-label="Zoom out"><Minus /></button>
          <button title="Fit to width" aria-label="Fit to width" onClick={()=>setZoom(100)}>{zoom}%</button>
          <button onClick={()=>setZoom(zoom+25)} disabled={zoom>=300} aria-label="Zoom in"><Plus /></button>
        </>}
        <button onClick={()=>setPlain(!plain)} title={plain?'Return to the page image':'Text view'} aria-label={plain?'Page image':'Text view'}><FileText />{plain?'Page image':'Text'}</button>
        <button onClick={()=>toggleSearch(!finding)} aria-expanded={finding} aria-label="Find in book" title="Find in book"><Search /></button>
      </div>
    </div>
    {finding && <form className="la-reader-find" role="search" aria-label="Find text in this book"
      onSubmit={e=>{e.preventDefault();void search(1,!term)}}>
      <input aria-label="Find text" type="search" ref={query} maxLength={120} placeholder="Find in this book" required
        onChange={()=>{stop();setTerm('')}}/>
      {scanning?<button type="button" onClick={stop}>Stop</button>:<button type="submit">Find</button>}
      {term && !scanning && <>
        <button type="button" aria-label="Previous matching page" onClick={()=>void search(-1)}><ChevronLeft /></button>
        <button type="button" aria-label="Next matching page" onClick={()=>void search(1)}><ChevronRight /></button>
      </>}
      <button type="button" onClick={()=>toggleSearch(false)} aria-label="Close search"><X /></button>
      <span aria-live={scanning?'off':'polite'}>{message}</span>
    </form>}
    <Page key={page+'-'+zoom+'-'+plain} doc={book} {...{page,zoom,textMode:plain,term}}/>
    </>:<div className="la-reader-page">
      <p role="status">{loadError==='reader'
        ?'The reader could not start. Open the PDF in a new tab, or close the reader, save any notes and reload this page.'
        :loadError?'The reader could not load this edition. Open the original PDF to read it in your browser.':'Opening book…'}</p>
      {loadError && <a className="la-btn" href={url+'#page='+page} target="_blank" rel="noreferrer">Open PDF <ExternalLink /></a>}
    </div>}
    <footer>
      <span aria-live="polite">Page {page} of {copy.pages}</span>
      <span>{persistent?'Progress saved on this device':'Progress lasts until you close details'}</span>
      {(page>1 || saved.page>1 || bookmarks.length>0) && <button onClick={()=>{stop();setClearing(saved)}}>Clear progress</button>}
      <details><summary>Credits</summary><div>
        <p>{copy.credit} · Unmodified edition · <a href={copy.licenseUrl} target="_blank" rel="noreferrer">{copy.license}</a></p>
        <details><summary>PDF.js · Apache License 2.0</summary><pre>{license}</pre></details>
        <details><summary>core-js · MIT License</summary><pre>{coreLicense}</pre></details>
      </div></details>
    </footer>
    {clearing===saved && <ConfirmAction question="Clear this book’s last page and bookmarks on this device?"
      action="Clear progress" cancel={()=>setClearing(undefined)}
      accept={()=>{setClearing(undefined);remember({type:'clear',expected:clearing})}} />}
  </dialog>
}
