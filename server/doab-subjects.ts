import {groups, labels} from './doab-subject-data.js'
import {norm} from '../src/query.js'

// Many books share the same ordered headings. Store one array per group,
// keyed by exact DOAB handle, including any dotted edition suffix.
type Group = {headings: string[], handles: string[]}
let index: {byHandle: Map<string, string[]>, rows: Group[]} | undefined
function subjects() {
  if (index) return index
  const byHandle = new Map<string, string[]>()
  const rows: Group[] = []
  for (const chunk of groups) {
    for (const line of chunk.trimEnd().split('\n')) {
      const [codes, keys] = line.split('\t')
      const headings = codes.split(' ').map(n => labels[Number(n)])
      const handles = keys.split(' ')
      rows.push({headings, handles})
      for (const id of handles) byHandle.set(id, headings)
    }
  }
  return index = {byHandle, rows}
}

export function directorySubjects(handle: string, existing: string[] = []) {
  const headings = subjects().byHandle.get(handle)
  if (!headings) return existing
  if (!existing.length) return headings.slice()
  // Preserve the original source tags and stay within the shelf schema.
  return [...new Set([...existing, ...headings])].slice(0, 80)
}

let words: string[] | undefined
export function subjectHandles(prefix: string) {
  // A leading space anchors the prefix to a word, just like the title FTS.
  words ??= labels.map(label => ' ' + norm(label))
  const matches = new Set<string>()
  const term = ' ' + prefix
  for (let i = 0; i < words.length; i++) {
    if (words[i].includes(term)) matches.add(labels[i])
  }
  const handles: string[] = []
  if (matches.size) {
    for (const row of subjects().rows) {
      if (row.headings.some(label => matches.has(label))) handles.push(...row.handles)
    }
  }
  return handles
}
