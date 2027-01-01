import type {Work} from './types.js'

// A PMCID can exist before the article goes live. Never build a reading
// link from an ID. Keep only an article URL supplied with the matching ID.
export function pmcArticle(work: Work) {
  if (work.kind !== 'paper') return
  const url = work.source === 'PubMed Central' ? work.url : work.pmcUrl
  const id = url && /^https:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d{1,12})\/$/.exec(url)?.[1]
  if (id && work.identifiers?.includes(id) && !work.identifiers.some(v => /^PMC\d/i.test(v) && v !== id)) return url
}

// The catalog adapters use a normalized DOI as the shelf ID, falling back
// to a provider ID where there is no DOI. Never join on title similarity.
function samePaper(a: Work, b: Work) {
  if (a.id !== b.id || a.kind !== 'paper' || b.kind !== 'paper' || a.copy || b.copy) return false
  if (a.language && b.language && a.language !== b.language) return false
  if (a.doi || b.doi) {
    const doi = a.doi?.toLowerCase()
    return !!doi && /^10\.\d{4,9}\/\S+$/.test(doi) && doi === b.doi?.toLowerCase() && a.id === 'doi:' + doi
  }
  const key = /^oa:(W\d+)$/.exec(a.id)?.[1]
  return !!key && a.identifiers?.includes(key) && b.identifiers?.includes(key)
}

// Keep the first listing's ID, citation and source. Only add access and
// searchable identifiers when there is no conflict between the providers.
export function mergePaper(first: Work, other?: Work): Work {
  if (!other || first === other || !samePaper(first, other)) return first
  const identifiers = [...new Set([...(first.identifiers ?? []), ...(other.identifiers ?? [])])]
  if (identifiers.length > 40) return first
  for (const prefix of [/^W\d/i, /^PMC\d/i, /^PMID:/i, /^arxiv:/i]) {
    if (new Set(identifiers.filter(id => prefix.test(id)).map(id => id.toLowerCase())).size > 1) return first
  }
  if ([first, other].some(w => (w.source === 'PubMed Central' || w.pmcUrl) && !pmcArticle(w))) return first
  const pmc = pmcArticle(first) || pmcArticle(other)
  const pdf = first.pdf || other.pdf
  return {...first, identifiers, open:first.open || other.open,
    ...(pdf ? {pdf} : {}), ...(pmc && first.source !== 'PubMed Central' ? {pmcUrl:pmc} : {})}
}
