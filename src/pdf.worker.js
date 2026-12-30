// Workers do not inherit the page's polyfills. Font decoding needs a
// fixed-length buffer even on engines that can already extract text.
import 'core-js/es/promise/with-resolvers.js'
import 'core-js/es/array-buffer/transfer-to-fixed-length.js'
import 'core-js/es/array/to-spliced.js'
import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs'
