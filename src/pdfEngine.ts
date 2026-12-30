// Loaded only after choosing Read. Both modules ship with the app under
// the same origin and CSP. We never load a script from a book or a CDN.
// Use the matching compatibility builds on both threads. Older WebKit lacks
// Uint8Array.toHex, Promise.withResolvers and newer Map methods.
import 'core-js/es/promise/with-resolvers.js'
import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from './pdf.worker.js?worker&url'

GlobalWorkerOptions.workerSrc=worker

export function openBook(url:string) {
  return getDocument({url,useWasm:false,enableXfa:false,rangeChunkSize:512*1024,
    canvasMaxAreaInBytes:32*1024*1024,useSystemFonts:true})
}
