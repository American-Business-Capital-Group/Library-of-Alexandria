import {localMatch, lookup, matches, type Query} from './query.js'
import type {Entry, SearchInput, Work} from './types.js'

type ShelfInput = SearchInput & {status?: Entry['status']}

export type ShelfDraft = Pick<Entry, 'work' | 'notes' | 'status'> & {
  member: string
  base?: Entry
}

// Only the authenticated member may resume an edit. Keep the original revision
// (including an absent work) so a concurrent save or deletion still needs review.
export function resumeDraft(draft: ShelfDraft | undefined, member: string, entries: readonly Entry[]): ShelfDraft | undefined {
  if (!draft || !member || draft.member !== member) return
  const current = entries.find(entry => entry.work.id === draft.work.id)
  // Hosted copies can be withdrawn while the user is signed out.
  const work = current?.work ?? {...draft.work, copy: undefined}
  return {...draft, work, base: draft.base && {...draft.base, work}}
}

export function searchShelf(entries: readonly Entry[], input: ShelfInput): Work[] {
  const q = input.q.trim()
  const key = lookup(q, !!input.suggest)
  const hosted = input.source === 'Hosted books'
  // A saved hosted copy can be read even if the source PDF URL is missing.
  const query: Query = {...input, q, key, page: 1, source: hosted ? undefined : input.source, pdf: undefined}

  // The catalog recognizes short DOI and arXiv prefixes only while typing.
  // Don't let these turn into loose word searches on submit. Bare years are text.
  if (!input.suggest && key.type === 'text' && ['doi', 'arxiv'].includes(lookup(q, true).type)) return []

  const found = entries.filter(({work, notes, status}) => {
    if ((input.status && status !== input.status) || (hosted && !work.copy) ||
        (input.pdf && !work.pdf && !work.copy) || !matches(work, query)) return false
    if (!q) return true
    if (key.type === 'text') {
      // Include notes only in local free-text matching, never in subject filters,
      // identifier matching or the Work returned to the UI and citation exporter.
      const subjects = [...work.subjects, work.id, String(work.year ?? ''), notes]
      return localMatch({...work, subjects}, query)
    }
    return localMatch(work, query)
  })
  return found.sort((a, b) => {
    if (input.sort === 'title') return a.work.title.localeCompare(b.work.title)
    if (input.sort === 'newest') return (b.work.year ?? 0) - (a.work.year ?? 0)
    if (input.sort === 'oldest') return (a.work.year ?? Infinity) - (b.work.year ?? Infinity)
    return b.savedAt.localeCompare(a.savedAt)
  }).map(entry => entry.work)
}
