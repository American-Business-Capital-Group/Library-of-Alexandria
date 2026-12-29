// Loaded only after choosing Read. Both modules ship with the app under
// the same origin and CSP. We never load a script from a book or a CDN.
import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url'

GlobalWorkerOptions.workerSrc=worker

export function openBook(url:string) {
  return getDocument({url,useWasm:false,enableXfa:false,rangeChunkSize:512*1024,
    canvasMaxAreaInBytes:32*1024*1024,useSystemFonts:true})
}
