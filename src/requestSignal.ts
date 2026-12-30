// Older WebKit supports timeout() without any(). Either cancellation must
// stop the request, including while the response body is still streaming.
export function requestSignal(caller:AbortSignal|undefined,timeout:AbortSignal):AbortSignal {
  if(!caller || timeout.aborted)return timeout
  if(caller.aborted)return caller
  if(typeof AbortSignal.any==='function')return AbortSignal.any([caller,timeout])
  const joined=new AbortController()
  function abort(event:Event){
    caller?.removeEventListener('abort',abort)
    timeout.removeEventListener('abort',abort)
    joined.abort((event.target as AbortSignal).reason)
  }
  caller.addEventListener('abort',abort)
  timeout.addEventListener('abort',abort)
  return joined.signal
}
