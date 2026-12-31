import {useEffect,useRef,useState,type FormEvent} from 'react'
import {Check, MessagesSquare, X, Send, Download, LogOut, CircleHelp, ShieldCheck, Square, FileCheck2, Cpu} from 'lucide-react'
import {models,collections,type User,type Entry,type Work,type Quote} from './types'
import {api} from './api'
import {MODEL as m,askModel,checkModel,type Engine} from './model'
import {complete,compose,identify,proofCard,type Family,type Release} from './prometheon'
const err=(e:unknown)=>(e as Error).message
const read=(f:HTMLFormElement)=>Object.fromEntries(new FormData(f)) as Record<string,string>
const modelGuide='https://github.com/American-Business-Capital-Group/Library-of-Alexandria/tree/main/model'
export function Privacy({close}:{close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{ref.current?.showModal()},[])
 return <dialog ref={ref} className="privacy" onClose={close}><button className="exit" onClick={close} aria-label="Close"><X/></button><h2>Privacy notice</h2>
 <p>American Business Capital Group, Inc. uses your name, email, phone, city, region and country to maintain your account. The app stores a password hash and uses an essential session cookie for up to 12 hours.</p>
 <p>Your bookshelf holds records, reading status and notes. Other readers cannot see them. The service stores account and bookshelf data on the server. Use the self-hosted version to keep it on your own computer.</p>
 <p>If your session expires, this tab keeps unsaved notes and reading status in memory so you can sign back in and review them. Closing or reloading the tab, signing out or signing in with another account discards the draft.</p>
 <p>The PDF reader remembers your last page and bookmarks in this browser, separately for each account. Use the reader’s Clear progress control to erase them for a book. Searches inside a PDF stay on your device.</p>
 <p>Library searches and partial queries go to relevant public catalog services for results and suggestions. Opening a link takes you to that provider. Bookshelf filtering runs in your browser.</p>
 <p>Local AI sends the question and chosen sources to the runtime on your device. This app does not use your account, notes, prompts, orders or shelf to train models.</p>
 <p>Custom order details, including business identifiers, are available to the administrator for quoting and follow-up. Only provide your organization’s EIN. Never enter a Social Security number.</p>
 <p>To request account or order corrections or deletion, contact <a href="https://abc-angels.com" target="_blank" rel="noreferrer">American Business Capital Group, Inc.</a> with your account email.</p></dialog>
}
export function Account({user,logout}:{user:User;logout:()=>void}){
 const [message,set]=useState(''),[busy,lock]=useState(false)
 async function change(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget;lock(true);set('')
  try{await api('change',read(form));form.reset();set('Password saved. Your other sessions are signed out.')}catch(e){set(err(e))}finally{lock(false)}
 }
 return <section className="study"><h1>My account</h1><div className="panel"><h2>{user.firstName} {user.lastName}</h2><p>{user.admin?'Master Administrator':'Basic user'}</p><p>{user.email}<br/>{user.phone}<br/>{[user.city,user.state,user.country].filter(Boolean).join(', ')}</p><button onClick={logout} className="secondary"><LogOut/>Sign out</button></div>
 <form className="panel fields" onSubmit={change}><h2>Change password</h2><label>Current password<input required type="password" autoComplete="current-password" name="current"/></label><label>New password<input minLength={12} maxLength={128} required placeholder="At least 12 characters" type="password" name="next" autoComplete="new-password"/></label><button className="primary" disabled={busy}>Save password</button><div role="status">{message}</div></form></section>
}
export function Order({user}:{user:User}){
 const [ticket,set]=useState(''),[error,report]=useState(''),[busy,lock]=useState(false)
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const data=read(e.currentTarget)
  data.tokens=data.tokens.replace(/[, ]/g,'')
  if(data.website&&!/^https?:\/\//i.test(data.website))data.website='https://'+data.website
  lock(true);report('')
  try{const r=await api<{id:string}>('quote',data);set(r.id);window.scrollTo(0,0)}catch(e){report(err(e))}finally{lock(false)}
 }
 function field(key:string,label:string,value='',type='text',max=100){
  return <label>{label}<input name={key} type={type} defaultValue={value} required maxLength={max}/></label>
 }
 return <section className="study">
 <span className="eyebrow">Custom orders only</span><h1>AI training data</h1>
 <p>Request a price quote for a specific number of tokens from the types of works you need. Tell us which model you’re training and which languages or subjects matter.</p>
 <details className="panel"><summary>How we prepare a collection</summary>
 <p>First we review each source for permission to use it for training and delivery. Then we extract the text, remove duplicates and split it into tokens with the agreed tokenizer. One tokenizer can count a passage differently from another.</p>
 <p>Pricing depends on rights, volume, subject, format and tokenizer. Specify your tokenizer in the notes if you have one. A catalog listing alone does not establish training rights. We confirm availability and terms in the quote.</p></details>
 {ticket?<div role="status" className="panel"><FileCheck2/><h2>Request received</h2><p>Your request is in the administrator’s inbox. Reference <strong>{ticket.slice(-12).toUpperCase()}</strong>.</p><button className="secondary" onClick={()=>set('')}>Start another request</button></div>:
 <form className="panel fields" onSubmit={submit}>
 <h2>Request a quote</h2><div className="split">{field('firstName','First name',user.firstName)}{field('lastName','Last name',user.lastName)}</div>
 <div className="split">{field('company','Company name','','text',200)}{field('website','Website','','text',2048)}</div>
 {field('address','Company address, including city, region, postal code and country','','text',500)}
 <div className="split">{field('phone','Phone',user.phone,'tel',32)}{field('email','Email',user.email,'email',254)}</div>
 <label>Company EIN<input required name="ein" placeholder="12-3456789" pattern="[0-9]{2}-?[0-9]{7}" maxLength={10} autoComplete="off"/><small>Business EIN only. Never enter a Social Security number.</small></label>
 <hr/><h2>Training requirements</h2>
 <div className="split"><label>Model type<select name="model" required defaultValue=""><option value="" disabled>Select a model</option>{models.map(v=><option key={v}>{v}</option>)}</select></label>
 <label>Type of works<select name="works" required defaultValue=""><option value="" disabled>Select a collection</option>{collections.map(v=><option key={v}>{v}</option>)}</select></label></div>
 <label>Tokens needed<input required name="tokens" inputMode="numeric" pattern="[1-9][0-9, ]*" placeholder="10,000,000" maxLength={28}/></label>
 <label>Additional notes (optional)<textarea rows={5} name="notes" maxLength={4000} placeholder="Subjects, languages, tokenizer, intended use and delivery format"/></label>
 <small>Only the administrator can review submitted requests. This request does not place a paid order.</small>
 {error&&<div className="err" role="alert">{error}</div>}<button disabled={busy} className="primary"><Send/> {busy?'Submitting…':'Request custom quote'}</button></form>}
 </section>
}
type RequestRow=Quote&{submittedBy:string}
export function Requests(){
 const [items,put]=useState<RequestRow[]>([]),[cursor,page]=useState<string|undefined>(),[busy,lock]=useState(true),[error,report]=useState(''),[shown,show]=useState('')
 async function load(after?:string){
  lock(true);report('')
  try{const r=await api<{quotes:RequestRow[],cursor?:string}>('inbox',{cursor:after});put(v=>after?[...v,...r.quotes]:r.quotes);page(r.cursor)}catch(e){report(err(e))}finally{lock(false)}
 }
 useEffect(()=>{void load()},[])
 async function update(id:string,status:Quote['status']){
   report('')
   try{await api('status',{id,status});put(v=>v.map(r=>r.id===id?{...r,status}:r))}catch(e){report(err(e))}
 }
 return <section className="study"><h1>Quote inbox</h1><p>Custom training data requests · Administrator only</p>
 <button className="secondary" onClick={()=>load()} disabled={busy}>{busy?'Loading…':'Refresh inbox'}</button>
 {error&&<div className="err" role="alert">{error}</div>}
 {!busy&&!items.length&&!error&&<div className="panel">No requests yet.</div>}
 {items.map(r=><details key={r.id} className="panel"><summary>{r.company} · {r.status} · {new Date(r.created).toLocaleDateString()}</summary>
 <h2>{r.works}</h2><p>{r.model} · {BigInt(r.tokens).toLocaleString()} tokens</p>
 <p>{r.firstName} {r.lastName}<br/>{r.address}<br/>{r.phone} · {r.email}<br/>{r.website}</p><p>Submitted by {r.submittedBy} · {r.id.slice(-12).toUpperCase()}</p>
 <button className="secondary" onClick={()=>show(shown===r.id?'':r.id)}>{shown===r.id?'Hide EIN · '+r.ein:'Reveal EIN'}</button>
 <p className="prose">{r.notes}</p>
 <div className="fields"><label>Request status<select value={r.status} onChange={e=>update(r.id,e.target.value as Quote['status'])}>{['New','Reviewing','Closed'].map(v=><option key={v}>{v}</option>)}</select></label></div></details>)}
 {cursor&&<button className="secondary" disabled={busy} onClick={()=>load(cursor)}>Load more</button>}</section>
}
export function Research({work,entries}:{work?:Work;entries:Entry[]}){
 const [family,switchModel]=useState<Family|'qwen'>('core')
 const [release,verified]=useState<Release>(),[checking,check]=useState(false)
 const isQwen=family==='qwen', proof=family==='proof'
 const [engine,select]=useState<Engine>('ollama'),[connection,status]=useState(''),[answer,set]=useState(''),[question,ask]=useState(''),[pending,wait]=useState(false),[error,report]=useState('')
 const [ids,choose]=useState(work?[work.id]:[]),[excerpt,paste]=useState('')
 const controller=useRef<AbortController|null>(null)
 useEffect(()=>()=>controller.current?.abort(),[])
 const all=work&&!entries.some(e=>e.work.id===work.id)?[work,...entries.map(e=>e.work)]:entries.map(e=>e.work)
 const works=all.filter(w=>ids.includes(w.id))
 const context=works.map(w=>({title:w.title,text:[w.authors.join(', '),w.year,w.description,entries.find(e=>e.work.id===w.id)?.notes].filter(Boolean).join('\n')}))
 if(excerpt.trim())context.unshift({title:'Your excerpt',text:excerpt})
 const preview=question.trim()?compose(question,context):''
 function reset(){
   set('');report('');status('');verified(undefined)
 }
 async function connect(){
  reset();check(true)
  const c=new AbortController();controller.current=c
  try{
   if(family==='qwen'){
    status(({ready:'Connected',missing:'Model unavailable',offline:'Local service unreachable'})[await checkModel(c.signal,engine)])
   }else{
    const result=await identify(family,c.signal)
    verified(result);status('Connected · '+result.version)
   }
  }catch(e){status(err(e))}finally{check(false)}
 }
 const connectionRow=<div><button type="button" className="secondary" disabled={pending||checking} onClick={connect}>{checking?'Checking…':'Check connection'}</button> <small role="status">{connection||'Connection not checked'}</small></div>
 const details=release?[['Release',release.version],['Parameters',release.parameters.toLocaleString()],['Training tokens',release.trained_tokens.toLocaleString()],['Context',release.context.toLocaleString()+' tokens'],['SHA-256',release.digest.slice(0,16)+'…']]:
   proof?[['Parameters','336,128,000'],['Training tokens','1,199,996,928'],['Context','1,024 tokens']]:[]
 async function run(e:FormEvent){
  e.preventDefault();wait(true);set('');report('')
  const c=new AbortController();controller.current=c
  try{
   if(family==='qwen')set(await askModel(question,context,c.signal,chunk=>set(old=>old+chunk),engine))
   else if(release)set(await complete(family,release,preview,c.signal))
   else throw new Error('Check the local connection first.')
  }catch(e){
   report(c.signal.aborted?'Stopped.':err(e))
   if(!c.signal.aborted&&!isQwen){verified(undefined);status('Check connection again')}
  }finally{wait(false)}
 }
 const info=[['Model',m.label+' · '+m.developer],['Architecture',m.architecture],['Parameters',m.parameters+' total · '+m.nonEmbedding+' non-embedding'],['Layers',m.layers+' · '+m.queryHeads+' query heads · '+m.keyValueHeads+' KV heads'],['Reported pretraining',m.trainingTokens+' tokens · '+m.languages+' languages and dialects'],['Tokenizer',m.tokenizer+' · '+m.vocabulary.toLocaleString()+' vocabulary entries'],['Context',m.context+' native tokens · '+m.extendedContext],['App settings',m.appContext.toLocaleString()+' context tokens · up to '+m.maxAnswer.toLocaleString()+' output tokens'],['Ollama download',m.size+' · '+m.format+' · '+m.quantization],['Base license',m.license]]
 return <section className="study">
 <span className="eyebrow">Research assistant</span><h1>Local AI</h1>
 <p>Choose a model on this device. Your prompt and selected sources stay between your browser and the local service. Nothing here starts training or rents a GPU.</p>
 <div className="fields"><label>Local model<select value={family} disabled={pending||checking} onChange={e=>{reset();switchModel(e.target.value as Family|'qwen')}}>
 <option value="core">Prometheon 3B · Text completion</option><option value="proof">Prometheon Proof 001 · Text completion</option><option value="qwen">{m.label} · Questions and answers</option>
 </select></label></div>
 {isQwen?<> <p>{m.use}</p>
 <div className="panel fields"><h2><Cpu/> {m.label}</h2>
 <label>Runtime on this device<select disabled={pending||checking} value={engine} onChange={e=>{select(e.target.value as Engine);reset()}}><option value="ollama">Ollama · port 11434</option><option value="portable">Portable library · port 11439</option><option value="mlx">My trained MLX adapter · port 11435</option></select></label>
 {connectionRow}
 <details><summary>Connect the model</summary><p>On Mac, install <a href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama</a> and run <code>ollama pull qwen3:8b</code>. Open the local edition if your browser or Ollama blocks the hosted site. A separate download requires about 5.2 GB.</p>
 <p>Already have the portable library? Start its local service and select the portable runtime. An MLX adapter needs its own server. See the <a href={modelGuide} target="_blank" rel="noreferrer">local setup and training guide</a>.</p>
 <a className="secondary" href={m.url} target="_blank" rel="noreferrer"><Download/>AVERRUNCUS Windows package</a></details></div></>:<div className="panel fields">
 <h2><Cpu/> {proof?'Prometheon Proof 001':'Prometheon 3B'}</h2>
 <p>Start a passage and the model will continue it for up to 128 tokens. Check any facts and citations against the original work.</p>
 {connectionRow}
 {details.length>0?<dl>{details.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>:<small>Connect to view the release, parameter count, training tokens and context window.</small>}
 <details><summary>Model and setup</summary>
 {proof?<p>This separate research model has 24 layers, 16 attention heads and a 32,000-token vocabulary. Use the original Proof 001 tokenizer and weights. See the <a href={proofCard} target="_blank" rel="noreferrer">model card</a>.</p>:
 <p>The 3B service reads a private checkpoint with its matching tokenizer or a compatible export. Training totals come from the approved release. A prepared corpus can contain more tokens than the model has processed.</p>}
 <p>Run the <a href={modelGuide+'#prometheon'} target="_blank" rel="noreferrer">local completion server</a> on port {proof?'11436':'11437'}. To connect from this domain, enable site access on the server. The library never downloads the model automatically.</p></details></div>}
 <form className="fields panel" onSubmit={run}><h2>{isQwen?'Ask about your sources':'Continue a passage'}</h2>
 {all.length>0&&<><label>Add from your bookshelf<select disabled={pending||ids.length>=7} value="" onChange={e=>{if(e.target.value)choose([...ids,e.target.value])}}><option value="">Select up to seven works</option>{all.filter(w=>!ids.includes(w.id)).map(w=><option key={w.id} value={w.id}>{w.title}</option>)}</select></label>
 {works.map(w=><button className="secondary chosen" key={w.id} type="button" disabled={pending} onClick={()=>choose(ids.filter(id=>id!==w.id))}>{w.title}<X/></button>)}</>}
 <label>Source excerpt (optional)<textarea rows={4} disabled={pending} maxLength={15000} value={excerpt} onChange={e=>paste(e.target.value)} placeholder="Paste a passage you have permission to use."/></label><small>Uses selected records, descriptions, notes and your excerpt. {isQwen?'Long passages are shortened to fit.':'Shorten long passages to fit the context window.'} Full books are not fetched automatically.</small>
 <label>{isQwen?'Your question':'Text to continue'}<textarea rows={3} required maxLength={1600} disabled={pending} value={question} onChange={e=>ask(e.target.value)} placeholder={isQwen?"How do these authors differ? Cite each source.":"The main finding of this study was"}/></label>
 {!isQwen&&preview&&<details><summary>Preview text sent to the model</summary><div className="prose">{preview}</div></details>}
 {pending?<button type="button" className="secondary" onClick={()=>controller.current?.abort()}><Square/>Stop</button>:<button disabled={checking||(!isQwen&&!release)} className="primary"><MessagesSquare/>{isQwen?'Ask local AI':'Continue text'}</button>}
 {error&&<div role="alert" className="err">{error}</div>}
 {(answer||pending)&&<div className="answer"><h3>{isQwen?'Response':'Generated continuation'}</h3><div className="prose">{answer||'Waiting for your local model…'}</div><ol>{context.map((s,i)=><li key={i}>{s.title}</li>)}</ol></div>}
 </form>
 {isQwen&&<div className="panel"><h2>Model details</h2><dl>{info.map(([key,val])=><div key={key}><dt>{key}</dt><dd>{val}</dd></div>)}</dl>
 <p>{m.trainingNote}</p><p>AVERRUNCUS pairs this model with separately searchable reference collections. Their contents do not count as additional model training.</p>
 <div className="sources">{[[m.guide,'Installer guide'],[m.card,'Model card'],[m.report,'Training report'],[m.ollama,'Ollama release']].map(([url,label])=><a href={url} key={url} target="_blank" rel="noreferrer">{label}</a>)}</div></div>}
 </section>
}
