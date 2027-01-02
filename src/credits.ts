import type {Work} from './types.js'
import {additionalDoi} from './doab-dois.js'

type Credits = NonNullable<Work['contributors']>

function unique(names: string[]) {
  const seen = new Set<string>()
  return names.map(name => name.trim()).filter(name => {
    const key = name.normalize('NFC').replace(/\s+/g, ' ').toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// The complete lists replace the single KBART credit. A person may legitimately
// appear in both roles, so only the search and card byline combine the two.
export function credits(work: Work): Credits {
  if (work.contributors) {
    const {authors, editors} = work.contributors
    return {authors: unique(authors), editors: unique(editors)}
  }
  const directory = work.id.startsWith('doab:') || work.source === 'Directory of Open Access Books'
  if (directory && work.authors.length === 1) {
    const editor = work.authors[0].match(/^(.+?)\s+\(ed\.\)\s*$/i)
    if (editor) return {authors: [], editors: [editor[1].trim()]}
  }
  return {authors: work.authors, editors: []}
}

function combined({authors, editors}: Credits) {
  return editors.length ? unique([...authors, ...editors]) : authors
}

export function contributorNames(work: Work): string[] {
  return combined(credits(work))
}

// Directory names often contain commas in “family, given” order. Preserve the
// catalog spelling and keep one person's given names separate from the next.
export function nameList(names: string[]) {
  return names.join(names.some(name => name.includes(',')) ? ' · ' : ', ')
}

export function byline(work: Work) {
  const roles = credits(work)
  const authors = roles.authors
  const editors = combined(roles).slice(authors.length)
  const limit = authors.length && editors.length ? 1 : 3
  function compact(names: string[]) {
    if (names.length > limit) return names[0] + ' et al.'
    return work.contributors ? nameList(names) : names.join(', ')
  }
  const edited = editors.length ? compact(editors) + (editors.length === 1 ? ' (ed.)' : ' (eds.)') : ''
  return [compact(authors), edited, work.year].filter(Boolean).join(' · ')
}

export function citation(work: Work) {
  const {authors, editors} = credits(work)
  const doi=additionalDoi(work) || work.doi
  return [
    work.contributors ? nameList(authors) : authors.join(', '),
    editors.length && 'Edited by ' + nameList(editors),
    work.year && '(' + work.year + ')', work.title, work.publisher,
    doi ? 'https://doi.org/' + doi : work.url,
  ].filter(Boolean).join('. ')
}

function escape(value: string) {
  return value.replace(/\\/g, ' ').replace(/([#$%&_{}])/g, '\\$1').replace(/\s+/g, ' ')
}

export function bibTeX(works: Work[]) {
  return works.map((work, index) => {
    const {authors, editors} = credits(work)
    const doi=additionalDoi(work) || work.doi
    const names = (values: string[]) => values.map(name => {
      // BibTeX otherwise treats an institutional “and” as a name separator.
      const value = escape(name)
      return (work.contributors || editors.length) && /\sand\s/i.test(value) ? '{' + value + '}' : value
    }).join(' and ')
    const fields = {
      title: escape(work.title), author: names(authors), editor: names(editors), year: work.year,
      publisher: work.publisher && escape(work.publisher), isbn: work.isbn && escape(work.isbn),
      doi: doi && escape(doi), url: /^https?:\/\//i.test(work.url) && escape(work.url),
    }
    const contents = Object.entries(fields).filter(([, value]) => value)
      .map(([name, value]) => '  ' + name + ' = {' + value + '}').join(',\n')
    const key = work.id.replace(/[^a-z0-9]/gi, '').slice(0, 45) || 'work'
    return '@' + (work.kind === 'paper' ? 'article' : 'book') + '{' + key + '_' + (index + 1) + ',\n' + contents + '\n}'
  }).join('\n\n')
}
