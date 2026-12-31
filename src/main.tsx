import {useCallback,useEffect,useRef,useState, type FormEvent,type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {LibraryBig,BookMarked,MessagesSquare,Inbox,UserRound,LogOut,ScrollText,KeyRound,EyeOff,Eye,Mail,ShieldCheck,BookOpen,ChevronRight,Menu,X,CodeXml,ArrowUpRight,ArrowLeft} from 'lucide-react'
import '@fontsource-variable/inter'
import '@fontsource-variable/cinzel'
import './style.css'
import {api,ShelfConflict} from './api'
import {resumeDraft, type ShelfDraft} from './shelf'
import type {Desk,Entry,User,Work} from './types'
import Library from './Library'
import {Requests,Order,Research,Privacy,Account} from './Study'
import {PublicPages,Footer,title,source,route} from './PublicPages'
const path=route()
const headings:Record<string,string>={'/about':'About','/download':'Download','/sign-in':'Sign in','/create-account':'Create an account','/library':'Library'}
if(headings[path])document.title=headings[path]+' · '+title

function Auth({enter,alert,hasDraft}:{enter:(d:Desk)=>void;alert:string;hasDraft:boolean}){
 const newUser=route()==='/create-account'
 const [visible,show]=useState(false),[busy,lock]=useState(false),[err,report]=useState(alert),[privacy,notice]=useState(false)
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault()
  const fields=Object.fromEntries(new FormData(e.currentTarget))
  lock(true);report('')
  try{enter(await api<Desk>(newUser?'register':'login',fields))}catch(e){report((e as Error).message)}finally{lock(false)}
 }
 const box=(key:string,label:string,autoComplete:string,type='text',required=true)=><label key={key}>{label}<input name={key} type={type} autoComplete={autoComplete} maxLength={type==='tel'?32:100} required={required}/></label>
 return <main className={'gate '+(newUser?'creating':'')}>
 <section className="hall"><div className="hall-title"><span className="ornament"><i/>✦<i/></span>
 <h1>The Library of<br/>Alexandria</h1><p>All the world’s knowledge — never lost again.</p></div></section>
 <section className="gate-pane">
 <a className="back-home" href="/"><ArrowLeft size={16}/> Home</a>
 <div className="gate-body">
 <img className="seal" width="110" height="110" src="/badge.png" alt={title}/>
 <h2>{newUser?'Create an account':'Sign in'}</h2>
 <p>{newUser?'Keep your bookshelf, notes and reading progress together.':'Access your library and personal bookshelf.'}</p>
 {hasDraft&&<p role="status">Sign in with the same account in this tab to recover your unsaved changes. Reloading the page or signing in with another account discards them.</p>}
 <form key={String(newUser)} className="fields" onSubmit={submit}>
 {newUser&&<div className="split">{box('firstName','First name','given-name')}{box('lastName','Last name','family-name')}</div>}
 <label>Email address<span className="input-icon"><Mail size={18}/><input type="email" required name="email" autoComplete="username" placeholder="you@example.com" maxLength={254}/></span></label>
 {newUser&&<>{box('phone','Phone','tel','tel')}<div className="split">{box('city','City','address-level2')}{box('state','State / province (optional)','address-level1','text',false)}</div>{box('country','Country','country-name')}</>}
 <label>Password<span className="input-icon"><KeyRound size={18}/><input type={visible?'text':'password'} required name="password" autoComplete={newUser?'new-password':'current-password'} minLength={12} maxLength={128} placeholder={newUser?'At least 12 characters':'Enter your password'}/><button type="button" aria-label={visible?'Hide password':'Show password'} onClick={()=>show(!visible)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>
 {err&&<div role="alert" className="err">{err}</div>}
 {newUser&&<small>We store your profile to manage your account. Read the <button className="inline" type="button" onClick={()=>notice(true)}>privacy notice</button>.</small>}
 <button className="primary" disabled={busy}>{busy?'Please wait…':newUser?'Create account':'Sign in'}<ChevronRight size={17}/></button>
 </form>
 <div className="change">{newUser?'Already registered?':'New to the library?'} <a className="inline" href={newUser?'/sign-in':'/create-account'}>{newUser?'Sign in':'Create an account'}</a></div>
 <div className="resources"><button onClick={()=>notice(true)}><ShieldCheck/> Privacy</button><a href={source} target="_blank" rel="noreferrer"><CodeXml/> Source code</a></div>
 </div>
 <Footer/>
 </section>{privacy&&<Privacy close={()=>notice(false)}/>}</main>
}
type Section='Library'|'Bookshelf'|'Local AI'|'AI training data'|'Quote inbox'|'Account'
function App(){
 const shelfBusy=useRef(false)
 // Keep edits only in this tab's memory. Auth receives no member or book data.
 const draft=useRef<ShelfDraft | undefined>(undefined)
 const [recovery,setRecovery]=useState<ShelfDraft>()
 const [hasDraft,setHasDraft]=useState(false)
 const remember=useCallback((edit?:ShelfDraft)=>{
   draft.current=edit
   setHasDraft(!!edit)
   setRecovery(undefined)
 },[])
 useEffect(()=>{
   if(!hasDraft)return
   const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue=true}
   window.addEventListener('beforeunload',warn)
   return ()=>window.removeEventListener('beforeunload',warn)
 },[hasDraft])
 const [desk,setDesk]=useState<Desk|null>(null),[error,setError]=useState(''),[page,setPage]=useState<Section>('Library'),[menu,open]=useState(false),[selected,select]=useState<Work>(),[privacy,notice]=useState(false)
 function change(p:Section){setPage(p);open(false);if(p!=='Local AI')select(undefined);window.scrollTo(0,0)}
 function clear(message=''){
   setRecovery(undefined)
   if(route()==='/library'){history.replaceState(null,'','/sign-in');document.title='Sign in · '+title}
   setDesk({user:null,entries:[]});change('Library');setError(message);notice(false)}
 function enter(next:Desk){
   if(!next.user){clear();return}
   const pending=resumeDraft(draft.current,next.user.email,next.entries)
   remember(pending)
   if(pending){setRecovery(pending);change('Bookshelf')}
   if(route()!=='/library')history.replaceState(null,'','/library')
   document.title='Library · '+title
   setError('');setDesk(next)
 }
 useEffect(()=>{
   const expire=()=>clear('Your session expired. Please sign in again.')
   window.addEventListener('expired',expire)
   const refresh=()=>api<Desk>('session').then(enter).catch(e=>clear(e.message))
   const restore=(e:PageTransitionEvent)=>{if(e.persisted){setDesk(null);void refresh()}}
   window.addEventListener('pageshow',restore)
   void refresh()
   return ()=>{window.removeEventListener('expired',expire);window.removeEventListener('pageshow',restore)}
 },[])
 if(!desk)return <main className="loading"><img src="/badge.png" width="92" alt={title}/><p>Opening your library…</p></main>
 if(!desk.user)return <Auth alert={error} hasDraft={hasDraft} enter={enter}/>
 const user=desk.user
 function nav(p:Section,icon:ReactNode){
   return <button key={p} aria-current={page===p?'page':undefined} onClick={()=>change(p)}>{icon}{p}{p==='Bookshelf'&&<span>{desk?.entries.length}</span>}</button>
 }
 async function update(action:'save'|'remove',entry:Entry){
   if(shelfBusy.current)throw new Error('Another bookshelf change is in progress. Try again in a moment.')
   shelfBusy.current=true
   const apply=(entries:Entry[])=>setDesk(d=>d?.user===user?{...d,entries}:d)
   // The server restores directory credits on read, including very long lists.
   const data=action==='save'?{...entry,work:{...entry.work,contributors:undefined}}:{id:entry.work.id,revision:entry.revision}
   try{
     const {entries}=await api<{entries:Entry[]}>(action,{...data,member:user.email})
     apply(entries)
     return entries
   }catch(e){
     if(e instanceof ShelfConflict)apply(e.entries)
     throw e
   }finally{shelfBusy.current=false}
 }
 const library=<Library key={user.email+'|'+page} member={user.email} shelf={page==='Bookshelf'} entries={desk.entries} recovery={recovery} onDraft={remember} save={entry=>update('save',entry)} remove={entry=>update('remove',entry)} ask={work=>{select(work);change('Local AI')}}/>
 async function logout(){remember();try{await api('logout');clear()}catch(e){setError((e as Error).message)}}
 return <div className={'workspace '+(menu?'nav-open':'')}>
 <div className="mobile-head"><button onClick={()=>open(!menu)} aria-label={menu?'Close navigation':'Open navigation'}>{menu?<X/>:<Menu/>}</button><span>{title}</span><img src="/badge.png" width="44" alt=""/></div>
 {menu&&<button className="shade" aria-label="Dismiss navigation" onClick={()=>open(false)}/>}
 <aside className="rail">
  <a href="/" className="rail-brand" aria-label="Library homepage"><img src="/badge.png" alt="" width="100"/><span>The Library of<br/>Alexandria</span></a>
  <nav aria-label="Main">
   {nav('Library',<LibraryBig/>)}{nav('Bookshelf',<BookMarked/>)}{nav('Local AI',<MessagesSquare/>)}
   <hr/>
   {nav('AI training data',<ScrollText/>)}
   {user.admin&&nav('Quote inbox',<Inbox/>)}
  </nav>
  <div className="rail-spacer"/>
  <div className="rail-links"><button onClick={()=>notice(true)}><ShieldCheck/>Privacy</button><a href={source} target="_blank" rel="noreferrer"><CodeXml/>Open source<ArrowUpRight size={14}/></a></div>
  <div className="account"><button onClick={()=>change('Account')} title="Account"><UserRound size={18}/><span>{user.firstName} {user.lastName}<small>{user.admin?'Master Administrator':'My account'}</small></span></button>
  <button title="Sign out" aria-label="Sign out" onClick={logout}><LogOut size={18}/></button></div>
 </aside>
 <main className="desk">
 {error&&<div className="err" role="alert">{error}</div>}
 {page==='Library'||page==='Bookshelf'?library:page==='Local AI'?<Research work={selected} entries={desk.entries}/>:page==='AI training data'?<Order user={user}/>:page==='Quote inbox'&&user.admin?<Requests/>:<Account user={user} logout={logout}/>}
 <Footer/>
 </main>
 {privacy&&<Privacy close={()=>notice(false)}/>}
 </div>
}
createRoot(document.getElementById('root')!).render(['/','/about','/download'].includes(path)?<PublicPages path={path}/>:<App/>)
