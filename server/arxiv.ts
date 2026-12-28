import {openAlexClient} from '../src/openalex.js'
import {alexKey} from './catalog-db.js'
import {request,type Query} from './catalog.js'

export function arxiv(i:Query) {
  return openAlexClient(request,!!alexKey()).arxiv(i)
}
