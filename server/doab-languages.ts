import {languageData} from './doab-language-data.js'

// Handles are stable across database rebuilds. Never join on insertion order,
// or treat a dotted handle as a number. No language data ships to the browser
// except the languages of the returned works.
type Handle = number | string
const byHandle = new Map<Handle, readonly string[]>()
const byLanguage = new Map<string, Handle[] | string>()

function buildIndex() {
  for (const [code, [deltas, dotted]] of Object.entries(languageData)) {
    const single = [code]
    const handles: Handle[] = []
    let handle = 0
    if (deltas) for (const delta of deltas.split(' ')) {
      handle += Number(delta)
      handles.push(handle)
    }
    if (dotted) handles.push(...dotted.split(' '))
    for (const key of handles) {
      const existing = byHandle.get(key)
      byHandle.set(key, existing ? [...existing, code] : single)
    }
    byLanguage.set(code, handles)
  }
}

export function languageHandles(code: string) {
  if (!byLanguage.size) buildIndex()
  const ids = byLanguage.get(code)
  if (!Array.isArray(ids)) return ids
  // Only allocate the SQL parameter for a language a reader filters on.
  // SQLite's FTS handles are text even when they look like integers.
  const json = JSON.stringify(ids.map(String))
  byLanguage.set(code, json)
  return json
}

export function doabLanguages(handle: string) {
  if (!byHandle.size) buildIndex()
  const codes = byHandle.get(/^[1-9]\d*$/.test(handle) ? Number(handle) : handle)
  if (!codes) return {}
  return codes.length === 1 ? {language: codes[0]} : {language: codes[0], otherLanguages: codes.slice(1)}
}
