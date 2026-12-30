import {useId, useLayoutEffect, useRef} from 'react'

// A WKWebView without a UI delegate silently rejects window.confirm.
// Keep confirmations inside the library, including in existing installations.
export function ConfirmAction({question, action, cancel, accept}:{
  question:string; action:string; cancel:()=>void; accept:()=>void
}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const label=useId()
  useLayoutEffect(()=>{
    const el=dialog.current!
    el.showModal()
    // Cancellation is the default even when the trigger used the keyboard.
    el.querySelector('button')?.focus()
    return ()=>el.close()
  },[])
  return <dialog ref={dialog} role="alertdialog" className="la-dialog la-confirm" aria-labelledby={label}
    onKeyDown={e=>e.stopPropagation()}
    onClick={e=>{e.stopPropagation(); if(e.target===e.currentTarget)cancel()}}
    onCancel={e=>{e.preventDefault();e.stopPropagation();cancel()}}>
    <div>
      <p id={label}>{question}</p>
      <div className="la-controls">
        <button className="la-btn" type="button" onClick={cancel}>Cancel</button>
        <button className="la-btn la-primary" type="button" onClick={accept}>{action}</button>
      </div>
    </div>
  </dialog>
}
