import {test} from 'node:test'
import assert from 'node:assert/strict'
import {getEventListeners} from 'node:events'
import {requestSignal} from '../src/requestSignal.js'

test('older web views preserve request cancellation and detach both abort listeners',()=>{
  const previous=Object.getOwnPropertyDescriptor(AbortSignal,'any')!
  Object.defineProperty(AbortSignal,'any',{value:undefined,configurable:true})
  try{
    for(const source of ['timeout','caller']){
      const caller=new AbortController(),timeout=new AbortController()
      const joined=requestSignal(caller.signal,timeout.signal)
      assert.equal(joined.aborted,false)
      const first=source==='caller'?caller:timeout
      first.abort(source)
      assert.equal(joined.reason,source)
      for(const controller of [caller,timeout]){
        assert.equal(getEventListeners(controller.signal,'abort').length,0)
        controller.abort('second')
      }
      assert.equal(joined.reason,source)
    }
  }finally{Object.defineProperty(AbortSignal,'any',previous)}
})
test('an already canceled request or expired timer never starts new work',()=>{
  const expired=AbortSignal.abort('expired'),live=new AbortController().signal
  assert.equal(requestSignal(undefined,live),live)
  assert.equal(requestSignal(expired,live).reason,'expired')
  assert.equal(requestSignal(live,expired).reason,'expired')
})
