import {useEffect, useRef, useState} from 'react'
import {ArrowRight, ArrowUpRight, BookOpen, Download, Pause, Play, Menu, X, CodeXml, ShieldCheck} from 'lucide-react'
import {Privacy} from './Study'
import './public-pages.css'

export const title='The Library of Alexandria'
export const source='https://github.com/American-Business-Capital-Group/Library-of-Alexandria'
const abcg='https://abc-angels.com'
export const route=()=>window.location.pathname.replace(/\/+$/,'')||'/'
const links=[['/','Home'],['/about','About'],['/download','Download']]
export function Footer(){
 return <footer><span>{title} v1.30</span> · Artificial Intelligence Designed Exclusively by the <a href={abcg} target="_blank" rel="noreferrer">American Business Capital Group, Inc.</a> © 2026 All Rights Reserved</footer>
}

function Header({path}:{path:string}){
 const [open,show]=useState(false)
 const button=useRef<HTMLButtonElement>(null)
 return <header className="foyer-header" onKeyDown={e=>{if(open&&e.key==='Escape'){show(false);button.current?.focus()}}}>
  <div className="foyer-bar">
   <a href="/" className="foyer-logo"><img src="/badge.png" width="68" height="68" alt=""/><span>The Library of<br/>Alexandria</span></a>
   <button aria-label={open?'Close menu':'Open menu'} className="foyer-toggle" ref={button} aria-expanded={open} aria-controls="foyer-nav" onClick={()=>show(!open)}>{open?<X/>:<Menu/>}</button>
   <nav id="foyer-nav" aria-label="Website" className={open?'expanded':''}>
    {links.map(([url,caption])=><a key={url} href={url} aria-current={path===url?'page':undefined} onClick={()=>show(false)}>{caption}</a>)}
    <a href={abcg} target="_blank" rel="noreferrer" aria-label="ABCG website (opens in a new tab)">ABCG <ArrowUpRight size={16}/></a>
   </nav>
   <a className="foyer-login" href="/sign-in">Sign in <ArrowRight size={16}/></a>
  </div>
 </header>
}

function ReadingRoom(){
 const movie=useRef<HTMLVideoElement>(null)
 const [playing,setPlaying]=useState(false)
 const [failed,fail]=useState(false)
 const [visible,setVisible]=useState(false)
 useEffect(()=>{
  const el=movie.current!
  const preference=window.matchMedia('(prefers-reduced-motion: reduce)')
  const motion=()=>{
   if(preference.matches){el.pause();setVisible(false)}
   else void el.play().catch(()=>setPlaying(false))
  }
  motion()
  preference.addEventListener('change',motion)
  return ()=>{preference.removeEventListener('change',motion);el.pause()}
 },[])
 return <>
  <div className="foyer-hall" aria-hidden="true">
   <img src="/reading-room.jpg" alt="" fetchPriority="high" width="1254" height="1254"/>
   <video ref={movie} muted loop playsInline preload="none" poster="/reading-room.jpg" src="/alexandria.mp4"
    className={visible&&!failed?'showing':''} disablePictureInPicture
    onPlaying={()=>{setPlaying(true);setVisible(true)}} onPause={()=>setPlaying(false)} onError={()=>fail(true)}/>
  </div>
  {!failed&&<button className="foyer-motion" onClick={()=>{
    const el=movie.current!
    if(el.paused) void el.play().catch(()=>setPlaying(false))
    else el.pause()
  }} aria-label={playing?'Pause header animation':'Play header animation'} title={playing?'Pause animation':'Play animation'}>
   {playing?<Pause size={17} fill="currentColor"/>:<Play size={17} fill="currentColor"/>}
  </button>}
 </>
}

function Home(){
 return <main className="foyer-hero">
   <ReadingRoom/>
   <div className="foyer-copy">
    <h1>The Library of <span>Alexandria</span></h1>
    <p className="foyer-motto">All the world’s knowledge — never lost again.</p>
    <div className="foyer-flourish" aria-hidden="true"><i/><span>✦</span><i/></div>
    <p className="foyer-lead">Search nonfiction books, textbooks and academic papers. Keep your reading list and notes on a private bookshelf.</p>
    <div className="foyer-actions">
     <a className="foyer-gold" href="/library"><BookOpen size={20}/>Enter the library</a>
     <a href="/download"><Download size={18}/>Download app</a>
    </div>
   </div>
 </main>
}

function About(){
 return <main className="foyer-page about-page">
  <div className="about-body">
   <h1>About the Library</h1>
   <p className="foyer-intro">The Library of Alexandria is an open-source search engine and private bookshelf for readers, students and researchers.</p>
   <section><h2>Find a work</h2>
    <p>Browse nonfiction, textbooks and academic papers, or search by title, author, ISBN, DOI or OCLC number. You can also paste a WorldCat link. Choose a source to see its catalog. Filter by subject, year, language, open access or PDF availability.</p>
    <p>Book records come from the Directory of Open Access Books, Open Textbook Library, OpenStax, Open Library and OpenAlex. For papers, the library searches OpenAlex, PubMed Central, arXiv and Crossref. A work can appear in several sources.</p>
    <p>Choose Hosted books to read complete, licensed PDFs here. Other records lead to the original source, where some publishers require a subscription. You can save a record without downloading the whole text.</p>
   </section>
   <section><h2>Keep a private bookshelf</h2><p>Sign in to save books and papers, mark what you’re reading and add notes. Your shelf follows your account across the website and desktop apps.</p></section>
   <section><h2>Study with local AI</h2><p>Choose passages to send to a model running on your own computer. Local AI supports Prometheon text completion and Qwen3 questions and answers. Model files and setup are separate. The app does not train on your notes.</p></section>
   <section><h2>Request training data</h2><p>For a custom quote, sign in and select AI training data. Choose the types of works and number of tokens you need. Each request is reviewed for availability and permissions.</p></section>
   <a className="primary" href="/library">Enter the library <ArrowRight/></a>
  </div>
  <aside className="about-side">
   <img src="/reading-room.jpg" alt="An open book in a sunlit library overlooking the harbor of Alexandria." width="1254" height="1254"/>
   <p>Developed by <a href={abcg} target="_blank" rel="noreferrer">American Business Capital Group, Inc. <ArrowUpRight size={14}/></a></p>
   <a href={source} target="_blank" rel="noreferrer"><CodeXml size={17}/> View the open-source project</a>
  </aside>
 </main>
}

const platforms=[
 {key:'Mac',label:'Mac',systems:'macOS 13 or later · Apple silicon and Intel',setup:'Unzip the file, then drag The Library of Alexandria to Applications. Open it and sign in.',note:'This build is not notarized by Apple. If macOS blocks it, use the browser version.'},
 {key:'Windows',label:'Windows',systems:'Windows 10 or 11 · 64-bit Intel or AMD · Microsoft Edge',setup:'Extract the ZIP and open The Library of Alexandria application. It uses Microsoft Edge in a separate window.',note:'This build is unsigned. If Windows blocks it, use the browser version.'},
]
function PlatformIcon({mac}:{mac:boolean}){
 return <svg width="39" height="39" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  {mac?<path d="M17 1c.1 1.2-.5 2.6-1.4 3.5-.9 1-2.2 1.6-3.4 1.5-.1-1.2.5-2.5 1.3-3.4.9-.9 2.3-1.6 3.5-1.6ZM21 8.6c-3.4 2-3 7 .6 8.4-.6 1.6-1.4 3-2.3 4.1-.9 1.1-1.8 2.1-3.2 2-1.3 0-2.1-.9-3.9-.9-1.6 0-2.7.9-4 .9-1.4 0-2.5-1.4-3.4-2.6C1.6 16.1 1.3 9.6 5 7.1c2.5-1.7 4.8-.8 6.1-.3.4.1.8.3 1.1.3.9 0 2.9-1.3 4.8-1.1 1.7.1 3 .9 4 2.6Z"/>:
    <path d="M1 1h10.4v10.4H1zm11.6 0H23v10.4H12.6zM1 12.6h10.4V23H1zm11.6 0H23V23H12.6z"/>}
 </svg>
}
function Downloads(){
 return <main className="foyer-page download-page">
  <h1>Download the app</h1>
  <p className="foyer-intro">Open The Library of Alexandria from your desktop. Sign in with your existing account to access your bookshelf and notes.</p>
  <div className="foyer-platforms">{platforms.map(platform=>
   <section key={platform.key}>
    <div><PlatformIcon mac={platform.key==='Mac'}/><h2>{platform.label}</h2></div>
    <p>{platform.systems}</p>
    <a className="primary" href={'/downloads/The-Library-of-Alexandria-'+platform.key+'.zip'} download><Download/> Download for {platform.label}</a>
    <small>Preview {platform.key==='Mac'?'1.0.4 · ZIP · 674 KB':'1.02 · ZIP · 161 KB'}</small>
    <p>{platform.setup}</p>
    <small>{platform.note}</small>
   </section>
  )}</div>
  <p>If an older Mac preview doesn’t start the download, open <strong>libraryofalexandria.si/download</strong> in your browser.</p>
  <p>Both apps require an internet connection. Local AI models and full-text collections are separate.</p>
  <a className="foyer-browser" href="/library">Open in your browser <ArrowRight size={18}/></a>
 </main>
}

export function PublicPages({path}:{path:string}){
 const [privacy,notice]=useState(false)
 return <div className={'foyer '+(path==='/'?'home':'inside')}>
   <Header path={path}/>
   {path==='/about'?<About/>:path==='/download'?<Downloads/>:<Home/>}
   <div className="foyer-end">
    <div><a href={abcg} target="_blank" rel="noreferrer">American Business Capital Group, Inc. <ArrowUpRight size={14}/></a>
    <div><button onClick={()=>notice(true)}><ShieldCheck size={15}/> Privacy</button><a href={source} target="_blank" rel="noreferrer"><CodeXml size={17}/> Source code</a></div></div>
    <Footer/>
   </div>
   {privacy&&<Privacy close={()=>notice(false)}/>}
 </div>
}
