import {textbookIds} from './textbook-links-data.js'
import type {SearchInput} from './types.js'

// undefined means another kind of search. An empty string is a textbook
// link we cannot verify locally. Never pass its URL on to other catalogs.
export function textbookLink(input: string): string | undefined {
  const raw = input.trim()
  if (!/^https?:\/\//i.test(raw)) return
  let url: URL
  try { url = new URL(raw) } catch { return }
  const otl = url.hostname === 'open.umn.edu'
  if (!otl && url.hostname !== 'openstax.org' && url.hostname !== 'www.openstax.org') return
  const path = raw.split(/[?#]/, 1)[0]
  if (url.username || url.password || url.port || /[\\@\s]|\/(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) return ''
  const slug = otl ? /^\/opentextbooks\/textbooks\/([^/]+)\/?$/.exec(url.pathname)?.[1]
    : /^\/books\/([^/]+)(?:\/pages\/[^/]+)?\/?$/.exec(url.pathname)?.[1] ??
      /^\/details\/books\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  if (!slug) return ''
  const source = otl ? 'otl' : 'openstax'
  try {
    if (/%(?:2f|5c)/i.test(url.pathname)) return ''
    decodeURIComponent(url.pathname)
    const id = textbookIds[source + ':' + decodeURIComponent(slug).normalize('NFC')]
    return id ? source.toUpperCase() + ':' + id : ''
  } catch { return '' }
}

// A complete URL names one edition, even in the suggestions menu. Typing
// the record number directly still gives ordinary prefix suggestions.
export const unknownTextbook = 'This textbook link is outside the installed catalogs. Try the title or ISBN.'
export function textbookQuery(input: SearchInput): SearchInput | null {
  const id = textbookLink(input.q)
  if (id === '') return null
  return id ? {...input, q:id, suggest:false, page:input.suggest ? 1 : input.page} : input
}
