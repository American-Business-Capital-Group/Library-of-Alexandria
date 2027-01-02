import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, Ref } from 'react'
import {additionalDoi} from './doab-dois.js'
import {
  ArrowDownUp, Atom, Bookmark, BookMarked, BookOpen,
  ChartNoAxesCombined, Check, ChevronDown, Clipboard, Compass, Dna, Download,
  ExternalLink, Feather, FileText, Globe, GraduationCap, Landmark, LayoutGrid,
  LibraryBig, List, LoaderCircle, MessageSquareText, Orbit, Search, ShieldCheck, SlidersHorizontal,
  Telescope, Trash2, X,
} from 'lucide-react'
import {api,ShelfConflict} from './api'
import { catalogSearch } from './discovery'
import { bibTeX, byline, citation, credits, nameList } from './credits'
import type { Entry, Kind, Results, SearchInput, Work } from './types'
import {ReaderEntry} from './Reader'
import {ConfirmAction} from './ConfirmAction'
import {indexShelf, searchShelf, type ShelfDraft} from './shelf'
import {lookup, norm, suggestedIdentifier, titleIndex} from './query'
import {textbookLink} from './textbook-links'
import {mergePaper, pmcArticle} from './paper'
import {languageNames as languages} from './languages'
import {Collections,type Coverage} from './Collections'
import './library.css'

interface Props {
  member: string
  recovery?: ShelfDraft
  onDraft: (draft?: ShelfDraft) => void
  shelf: boolean
  entries: Entry[]
  save: (entry: Entry) => Promise<Entry[]>
  remove: (entry: Entry) => Promise<Entry[]>
  ask: (work: Work) => void
}

type Filters = Pick<SearchInput,
  'source' | 'language' | 'yearFrom' | 'yearTo' | 'author' | 'publisher' | 'subject' | 'open' | 'pdf'
> & { status?: Entry['status'] }

const collectionTabs = [
  { code: undefined, label: 'All', Icon: LibraryBig },
  { code: 'nonfiction', label: 'Nonfiction', Icon: BookOpen },
  { code: 'textbook', label: 'Textbooks', Icon: GraduationCap },
  { code: 'paper', label: 'Academic papers', Icon: FileText },
] as const
const kindLabel = { nonfiction: 'Nonfiction', textbook: 'Textbook', paper: 'Academic paper' }
const sources: Record<string, Kind[]> = {
  'Hosted books': ['nonfiction','textbook'],
  'Directory of Open Access Books': ['nonfiction'],
  'Open Library': ['nonfiction', 'textbook'],
  'Open Textbook Library': ['textbook'],
  OpenStax: ['textbook'],
  OpenAlex: ['nonfiction', 'paper'],
  'PubMed Central': ['paper'],
  Crossref: ['paper'],
  arXiv: ['paper'],
}
const statuses: Entry['status'][] = ['Want to read', 'Reading', 'Finished']
const labels: Record<keyof Filters, string> = {
  author: 'Author or editor', subject: 'Subject', publisher: 'Publisher', language: 'Language',
  yearFrom: 'From', yearTo: 'To', source: 'Source', status: 'Status',
  open: 'Open access', pdf: 'PDF available',
}
const languageName = (code: string) => Object.hasOwn(languages,code) ? languages[code] : code
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Request failed. Try again.'
const external = (url?: string) => url && /^https?:\/\//i.test(url) ? url : undefined
const initialEntry = (work: Work): Entry => ({ work, notes: '', status: 'Want to read', savedAt: new Date().toISOString() })

function exportBibTeX(works: Work[]) {
  const text = bibTeX(works)
  const anchor = document.createElement('a')
  anchor.href = URL.createObjectURL(new Blob([text], { type: 'application/x-bibtex;charset=utf-8' }))
  anchor.download = 'Library-of-Alexandria-citations.bib'
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(anchor.href), 5000)
}

// Typographic place cards use only the record. No third-party image requests.
function Cover({ work }: { work: Work }) {
  const n = Array.from(work.title).reduce((i, c) => i + c.charCodeAt(0), 0)
  const symbols = [Compass, Orbit, Globe, Telescope, Atom, Feather]
  const text = [work.title, ...work.subjects].join(' ')
  const Symbol = /econom|financ|market|business/i.test(text) ? ChartNoAxesCombined :
    /biolog|genet|medicine|cellular|genome/i.test(text) ? Dna :
    /histor|civilization|philosoph/i.test(text) ? Landmark :
    /physic|quantum|chemi/i.test(text) ? Atom : symbols[n % symbols.length]
  const color = work.kind === 'paper' ? 'paper' : (n + (work.kind === 'nonfiction' ? 2 : 3)) % 4
  return <div className={'la-cover la-cover-' + color} aria-hidden="true">
    <div>
      <Symbol strokeWidth={1.35} />
      <span>{work.title}</span>
      <small>{work.year || '◆'}</small>
    </div>
  </div>
}

function FiltersPanel({ value, input, kind, shelf, apply, close, formRef }: {
  value: Filters, input: string, kind?: Kind, shelf: boolean, apply: (filters: Filters) => void, close: () => void, formRef: Ref<HTMLFormElement>
}) {
  const [error, setError] = useState('')
  const titleOnly = !shelf && value.source === titleIndex
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const read = (key: string) => String(data.get(key) ?? '').trim() || undefined
    const yearFrom = Number(read('yearFrom')) || undefined
    const yearTo = Number(read('yearTo')) || undefined
    if (yearFrom && yearTo && yearFrom > yearTo) {
      setError('The first year must be earlier than or equal to the last year.')
      return
    }
    const shared = {language: read('language'), yearFrom, yearTo, open: data.has('open') || undefined}
    if (titleOnly) {
      if (Object.values(shared).some(Boolean) && !norm(input)) {
        setError('Enter the beginning of a book title before applying filters.')
        return
      }
      return apply({source: titleIndex, ...shared})
    }
    apply({
      author: read('author'), publisher: read('publisher'), subject: read('subject'), source: read('source'),
      ...shared, pdf: data.has('pdf') || undefined, status: read('status') as Filters['status'],
    })
  }
  return <form className="la-panel" ref={formRef} onSubmit={submit} aria-label="Search filters">
    <div className="la-fields">
      {!titleOnly && (['author', 'subject', 'publisher'] as const).map(key =>
        <label key={key}>{labels[key]}
          <input name={key} maxLength={80} defaultValue={value[key]} placeholder={'Any ' + labels[key].toLowerCase()} />
        </label>)}
      {!titleOnly && <label>Source
        <select name="source" defaultValue={value.source}>
          <option value="">All sources</option>
          {Object.keys(sources).filter(name => !kind || sources[name].includes(kind)).map(name => <option key={name}>{name}</option>)}
        </select>
      </label>}
      <label>Language
        <select name="language" defaultValue={value.language}>
          <option value="">Any language</option>
          {Object.entries(languages).sort((a,b)=>a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </label>
      <div className="la-years">{(['yearFrom', 'yearTo'] as const).map(key =>
        <label key={key}>{key === 'yearFrom' ? 'Year from' : 'Year to'}
          <input type="number" name={key} min="1" max="9999" defaultValue={value[key]} placeholder="YYYY" />
        </label>)}</div>
      {shelf && <label>Reading status
        <select name="status" defaultValue={value.status}>
          <option value="">Any status</option>
          {statuses.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>}
    </div>
    <div className="la-panel-actions">
      <label><input type="checkbox" name="open" defaultChecked={value.open} /> Open access</label>
      {!titleOnly && <label><input type="checkbox" name="pdf" defaultChecked={value.pdf} /> PDF available</label>}
      <div className="la-controls">
        <button className="la-link" type="button" onClick={() => apply(titleOnly ? {source: titleIndex} : {})}>Clear all</button>
        <button className="la-btn" type="button" onClick={close}>Cancel</button>
        <button className="la-btn la-primary">Apply filters</button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
  </form>
}

function ContributorList({role, names}: {role: 'Author' | 'Editor', names: string[]}) {
  if (!names.length) return null
  const label = names.length === 1 ? role : role + 's'
  if (names.length > 8) return <details>
    <summary>{names.length} {label.toLowerCase()}</summary>
    <p>{nameList(names)}</p>
  </details>
  return <p><strong>{label}</strong> {nameList(names)}</p>
}

function Details({ member, work, saved, recovery, onDraft, save, remove, ask, close }: Omit<Props, 'entries' | 'shelf'> & {
  work: Work, saved: ReturnType<typeof indexShelf>, close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [matchingIds, setMatchingIds] = useState<string[]>()
  const [choice, setChoice] = useState<string>()
  const matches = saved.matches(work, matchingIds)
  const single = matches.length === 1 ? matches[0] : undefined
  // A shelf refresh must never silently rebase an open draft.
  const [base, setBase] = useState(recovery ? recovery.base : single)
  const target = base?.work.id ?? choice
  const entry = target ? saved.byId.get(target) : single
  const needsChoice = !target && matches.length > 1
  const [notes, setNotes] = useState(recovery?.notes ?? entry?.notes ?? '')
  const [status, setStatus] = useState<Entry['status']>(recovery?.status ?? entry?.status ?? 'Want to read')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(recovery ? 'Draft restored. Review your changes and save when ready.' : '')
  const [manualCopy, setManualCopy] = useState(false)
  const [pending, setPending] = useState<'remove' | 'review' | 'discard' | 'ask'>()
  const dirty = notes !== (base?.notes ?? '') || status !== (base?.status ?? 'Want to read')
  const conflict = base?.work.id !== entry?.work.id || base?.revision !== entry?.revision
  // A background request can expire the session and unmount this dialog.
  // Snapshot edits before paint and clear only on a clean edit or explicit close.
  useLayoutEffect(() => {
    onDraft(dirty ? {member, work, base, notes, status} : undefined)
  }, [onDraft, dirty, member, work, base, notes, status])
  const {authors, editors} = credits(work)
  const pmc = pmcArticle(work)
  const identifiers = Array.from(new Set(work.identifiers)).filter(n => n !== work.doi && n !== work.isbn)
  const properties = [
    ['Publisher', work.publisher], ['Year', work.year],
    [work.otherLanguages?.length ? 'Languages' : 'Language',
      work.language && [work.language,...work.otherLanguages || []].map(languageName).join(' · ')],
    ['ISBN', work.isbn], ['DOI', work.doi], [work.doi?'Publisher DOI':'Source DOI', additionalDoi(work)],
    ['Other IDs', identifiers.join(' · ')], ['Source', work.source],
    ['Subjects', work.subjects.slice(0, 12).join(' · ')],
  ].filter(([,v]) => v)

  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  function leave(next: 'discard' | 'ask' = 'discard') {
    if (saving || pending) return
    if (dirty) setPending(next)
    else finish(next)
  }
  function finish(next: 'discard' | 'ask') {
    close()
    if (next === 'ask') ask(work)
  }
  function review(keepDraft: boolean, latest = entry) {
    if (!keepDraft) {
      setNotes(latest?.notes ?? '')
      setStatus(latest?.status ?? 'Want to read')
    }
    setBase(latest)
    setChoice(undefined)
    setNotice('')
  }
  async function update(deleting = false) {
    if (saving || conflict || needsChoice) return
    setSaving(true)
    setNotice('')
    try {
      if (deleting) {
        if (!base) return
        await remove(base)
        if (dialog.current) close()
      } else {
        const submitted = { ...(base ?? initialEntry(work)), notes, status }
        if (base) submitted.work = mergePaper(base.work, work)
        const entries = await save(submitted)
        setBase(entries.find(item => item.work.id === submitted.work.id))
        setMatchingIds(undefined)
        setNotice('Saved to your bookshelf.')
      }
    } catch (error) {
      if (error instanceof ShelfConflict) setMatchingIds(error.matchingIds)
      else setNotice(errorText(error))
    }
    finally { setSaving(false) }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(citation(work))
      setNotice('Citation copied.')
    } catch {
      setManualCopy(true)
      setNotice('Select and copy the citation below.')
    }
  }

  return <dialog className="la-dialog" ref={dialog} aria-labelledby="la-work-title"
    onCancel={event => { event.preventDefault(); leave() }}
    onClick={event => { if (event.target === event.currentTarget) leave() }}>
    <div className="la-detail">
      <div className="la-detail-top">
        <span>{kindLabel[work.kind]}{work.open && ' · Open access'}</span>
        <button className="la-icon" aria-label="Close details" onClick={() => leave()}><X /></button>
      </div>
      <div className="la-detail-head">
        <Cover work={work} />
        <div>
          <h2 id="la-work-title">{work.title}</h2>
          {work.contributors || editors.length ? <>
            <ContributorList role="Author" names={authors} />
            <ContributorList role="Editor" names={editors} />
          </> : authors.length > 0 && <p>{authors.join(', ')}</p>}
          <div className="la-controls">
            {work.copy && <ReaderEntry member={member} title={work.title} copy={work.copy} />}
            {pmc && <a className="la-btn la-primary" href={pmc} target="_blank" rel="noopener noreferrer">Read in PMC <ExternalLink /></a>}
            {external(work.url) && work.url !== pmc && <a className={pmc ? 'la-btn' : 'la-btn la-primary'} href={external(work.url)} target="_blank" rel="noopener noreferrer">{!pmc && !work.copy && !work.url.startsWith('https://openalex.org/') && work.open ? 'Read online' : 'View source'} <ExternalLink /></a>}
            {!work.copy && external(work.pdf) && work.pdf !== work.url && <a className="la-btn" href={external(work.pdf)} target="_blank" rel="noopener noreferrer">{work.pdf?.startsWith('https://arxiv.org/pdf/') ? 'arXiv PDF' : 'Open PDF'} <ExternalLink /></a>}
          </div>
        </div>
      </div>
      {work.copy && <p className="la-credit">{work.copy.pages.toLocaleString()} pages · {(work.copy.bytes/1e6).toFixed(1)} MB · Unmodified edition<br/>
        {work.copy.credit} · <a href={work.copy.licenseUrl} target="_blank" rel="noreferrer">{work.copy.license}</a>
        {external(work.copy.original) && <> · <a href={external(work.copy.original)} target="_blank" rel="noreferrer">Original source</a></>}</p>}
      <div className="la-controls la-cite">
        <button className="la-link" onClick={copy}><Clipboard />Copy citation</button>
        <button className="la-link" onClick={() => exportBibTeX([work])}><Download />BibTeX</button>
        <button className="la-link" onClick={() => leave('ask')}><MessageSquareText />Ask local AI</button>
      </div>
      {manualCopy && <textarea aria-label="Citation" readOnly onFocus={e => e.target.select()} value={citation(work)} />}
      <div className="la-note">
        {needsChoice ? <div className="la-review">
          <strong>This PDF has more than one saved record. Choose which notes to edit.</strong>
          {dirty && <span>Your draft will stay open for comparison.</span>}
          {matches.map(item => <button type="button" key={item.work.id} className="la-btn"
            onClick={() => dirty ? setChoice(item.work.id) : review(false, item)}>
            Edit saved record · {item.work.source} · {item.work.id}
          </button>)}
        </div> : <>
        {entry && entry.work.id !== work.id && <span className="la-review">
          This PDF is saved under {entry.work.source} · {entry.work.id}. Changes apply to that bookshelf entry.
        </span>}
        <label className="la-status">Reading status
          <select value={status} disabled={saving} onChange={e => { setStatus(e.target.value as Entry['status']); setNotice('') }}>
            {statuses.map(item => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label>Private notes
          <textarea rows={3} value={notes} disabled={saving} maxLength={10000}
            placeholder="Add a thought, question or page reference…"
            onChange={e => { setNotes(e.target.value); setNotice('') }} />
        </label>
        {conflict && <div className="la-review">
          <strong role="alert">{entry ? 'This work changed on another screen.' : 'This work was removed from your bookshelf.'}</strong>
          {entry && <label>Latest saved notes · {entry.status}
            <textarea readOnly rows={3} value={entry.notes} placeholder="No notes saved" />
          </label>}
          {dirty && <span>{entry ? 'Your draft is still above. You can combine the notes before saving.' : 'You can keep editing your draft and add this work again.'}</span>}
          <div className="la-controls">
            <button className="la-btn" onClick={() => dirty ? setPending('review') : review(false)}>{entry ? 'Use saved version' : 'Accept removal'}</button>
            {dirty && <button className="la-link" onClick={() => review(true)}>Keep editing my draft</button>}
          </div>
        </div>}
        <div className="la-controls">
          <button className="la-btn la-primary" onClick={() => update()} disabled={saving || conflict || (!!entry && !dirty)}>
            {saving ? <LoaderCircle className="la-spin" /> : entry && !dirty ? <Check /> : <Bookmark />}
            {entry ? dirty ? 'Save changes' : 'Saved' : 'Save to bookshelf'}
          </button>
          {entry && <button className="la-link" onClick={() => setPending('remove')} disabled={saving || conflict}><Trash2 />Remove</button>}
          {notice && <span role="status">{notice}</span>}
        </div>
        </>}
      </div>
      {work.description && <p className="la-description">{work.description}</p>}
      <dl>{properties.map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}
            {label==='Subjects' && work.subjects.length>12 && <details>
              <summary>{work.subjects.length-12} more {work.subjects.length===13?'subject':'subjects'}</summary>
              {work.subjects.slice(12).join(' · ')}
            </details>}
          </dd></div>)}</dl>
    </div>
    {pending && <ConfirmAction
      question={pending === 'remove' ? 'Remove this work and its notes from your bookshelf?'
        : pending === 'review' ? entry ? 'Discard your draft and use the latest bookshelf version?' : 'Discard your draft and accept the removal?'
        : 'Discard unsaved changes?'}
      action={pending === 'remove' ? 'Remove work' : 'Discard changes'}
      cancel={() => setPending(undefined)}
      accept={() => {
        setPending(undefined)
        if (pending === 'remove') void update(true)
        else if (pending === 'review') review(false)
        else finish(pending)
      }} />}
  </dialog>
}

const emptyResults: Results = { items: [], warnings: [], more: false }

function Catalog({ member, shelf, entries, recovery, onDraft, save, remove, ask }: Props) {
  const [coverage,setCoverage]=useState<Coverage>()
  useEffect(()=>{
    if(shelf)return
    const controller=new AbortController()
    const refresh=()=>{if(!document.hidden)api<Coverage>('coverage',{},controller.signal)
      .then(value=>{if(!controller.signal.aborted)setCoverage(value)}).catch(()=>{})}
    refresh()
    const timer=window.setInterval(refresh,120000)
    return ()=>{window.clearInterval(timer);controller.abort()}
  },[shelf])
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<Kind>()
  const [filters, setFilters] = useState<Filters>({})
  const [panel, setPanel] = useState(false)
  const [sort, setSort] = useState<SearchInput['sort']>('relevance')
  const [page, setPage] = useState(1)
  const bookmarks = useRef(new Map<number,SearchInput['cursors']>())
  const [results, setResults] = useState<Results>(emptyResults)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(!shelf)
  const currentSearch = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<{checked:number,total:number}>()
  const [retry, setRetry] = useState(0)
  const [focus, setFocus] = useState(false)
  const [suggestions, setSuggestions] = useState<Work[]>([])
  const [active, setActive] = useState(-1)
  const [detail, setDetail] = useState<Work | undefined>(recovery?.work)
  const [grid, setGrid] = useState(true)
  const [saving, setSaving] = useState('')
  const [message, setMessage] = useState('')
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const filterForm = useRef<HTMLFormElement>(null)
  const top = useRef<HTMLDivElement>(null)
  const titleOnly = !shelf && filters.source === titleIndex
  const hasTitleIndex = (coverage?.index?.count ?? 0) > 0 && (!kind || kind === 'nonfiction')
  const visibleFilters = (Object.keys(filters) as (keyof Filters)[]).filter(key => filters[key] && (key!=='source'||shelf))
  const saved = useMemo(() => indexShelf(entries), [entries])
  const params = useMemo(() => ({ kind, ...filters, q: query, page, sort, cursors:bookmarks.current.get(page) }), [kind, filters, query, page, sort])
  const shown = useMemo(() => shelf ? searchShelf(entries, params) : results.items, [shelf, entries, params, results])
  // A suggestion opens before the full provider search returns. Add an
  // exact match's links without remounting the dialog or resetting a draft.
  const selected = useMemo(() => detail?.kind === 'paper' && !shelf && !filters.source
    ? mergePaper(detail, results.items.find(item => item.id === detail.id))
    : detail, [detail, shelf, filters.source, results.items])

  useEffect(() => {
    if (shelf) return
    const controller = new AbortController()
    currentSearch.current = controller
    setProgress(undefined)
    setBusy(true)
    setResults(emptyResults)
    setError('')
    catalogSearch(params, controller.signal, (checked, total) => {
      if (!controller.signal.aborted) setProgress({checked, total})
    }).then(data => {
      if (!controller.signal.aborted) setResults(data)
    }).catch(e => {
      if (!controller.signal.aborted) setError(errorText(e))
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false)
    })
    return () => controller.abort()
  }, [shelf, params, retry])

  useEffect(() => {
    const q = input.trim()
    setSuggestions([])
    setActive(-1)
    if (!focus || q.length < 2 || (params.source === titleIndex && !norm(q))) return
    const request = { ...params, q, page: 1, suggest: true, cursors:undefined }
    if (shelf) {
      setSuggestions(searchShelf(entries, request).slice(0, 7))
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      catalogSearch(request, controller.signal).then(data => {
        if (!controller.signal.aborted) setSuggestions(data.items.slice(0, 7))
      }).catch(() => { /* Full search handles connectivity errors. */ })
    }, 350)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [focus, input, params, shelf, entries])

  function search(next = input.trim()) {
    if (!titleOnly) next = textbookLink(next) || next
    setQuery(next)
    setInput(next)
    bookmarks.current.clear()
    setPage(1)
    setFocus(false)
    setMessage('')
    if (query === next && page === 1 && (error || results.warnings.length || results.archive)) setRetry(r => r + 1)
  }
  const previewKey = titleOnly ? undefined : lookup(input, true)
  const matchedId = (work: Work) => previewKey && suggestedIdentifier(work, previewKey)
  function selectSuggestion(work: Work) {
    inputRef.current?.blur()
    if (titleOnly) setPanel(false)
    search(matchedId(work) || work.title.slice(0, 160))
    setDetail(work)
  }
  function updateFilters(next: Filters) {
    const useIndex = next.source === titleIndex
    // Private and live searches never inherit each other's filters.
    const clearQuery = (titleOnly && !useIndex) || (useIndex && !titleOnly && textbookLink(input) !== undefined)
    const q = clearQuery ? '' : input.trim()
    setFilters(useIndex !== titleOnly || (useIndex && !norm(q)) ? {source: next.source} : next)
    if (useIndex) setSort('relevance')
    setPanel(false)
    search(q)
  }
  function resetSearch() {
    setFilters(titleOnly ? {source: titleIndex} : {})
    if (!titleOnly) setKind(undefined)
    setPanel(false)
    search('')
  }
  function cancelSearch() {
    currentSearch.current?.abort()
    setBusy(false)
    setError('Search canceled.')
  }
  function changePage(next: number) {
    if(next===page+1 && results.next) bookmarks.current.set(next,results.next)
    if(!Number.isInteger(next) || next<1 || next>4000000) return
    setPage(next)
    setMessage('')
    top.current?.scrollIntoView({ block: 'start' })
  }
  async function bookmark(work: Work) {
    if (saved.matches(work).length) {
      setDetail(work)
      return
    }
    setSaving(work.id)
    setMessage('')
    try { await save(initialEntry(work)) }
    catch (e) { setMessage(errorText(e)) }
    finally { setSaving('') }
  }

  const dropdown = focus && suggestions.length > 0
  const sectionName = shelf ? 'Saved works' : query ? 'Search results' : 'Browse the catalog'
  const perPage = results.archive || filters.source === 'Hosted books' || filters.source === 'OpenStax' ? 16 :
    filters.source === 'Open Textbook Library' || filters.source === 'Directory of Open Access Books' ? 20 : 0
  const pages = !shelf && !(titleOnly && query) && perPage && results.sourceTotal ? Math.ceil(results.sourceTotal / perPage) : 0
  const counts = !busy && !error && <span>{shown.length.toLocaleString()} {shown.length === 1 ? 'work' : 'works'}{!shelf && (results.more || page > 1) && ' on page ' + page.toLocaleString()}{!shelf && results.sourceTotal!==undefined && (results.more || page>1) && ' · '+results.sourceTotal.toLocaleString()+' source records'}</span>
  const pager= !shelf && !busy && !error && (results.more || page>1) && <div className="la-pages">
    <button type="button" className="la-btn" disabled={page===1} onClick={()=>changePage(page-1)}>Previous</button>
    {pages>1?<form key={page} onSubmit={event=>{
      event.preventDefault()
      const dest=Number(new FormData(event.currentTarget).get('destination'))
      if(dest>=1 && dest<=pages) changePage(dest)
    }}>
      <input aria-label="Page number" name="destination" type="number" inputMode="numeric" min={1} max={pages} defaultValue={page} required/>
      <span>of {pages.toLocaleString()}</span><button className="la-link" type="submit">Go</button>
    </form>:<span>Page {page.toLocaleString()}</span>}
    <button type="button" className="la-btn" disabled={!results.more} onClick={()=>changePage(page+1)}>Next</button>
  </div>
  return <div className="la-library">
    <div className="la-top">
      <h1>{shelf ? 'Bookshelf' : 'Library'}</h1>
      {!shelf && coverage && <div className="la-editions">
        {coverage.counts && <Collections data={coverage} browse={(source,category,sort)=>{
          setKind(category); setFilters({source}); setPanel(false); setSort(sort); search('')
        }}/>}
        {!!coverage.index?.count && <button type="button" onClick={()=>{
          setKind('nonfiction'); setFilters({source:'OpenAlex'}); setPanel(false); setSort('relevance');search('')
        }}><BookOpen />{coverage.index.count.toLocaleString()} OpenAlex book records</button>}
        {!!coverage.copies && <button type="button" onClick={()=>{
          setKind(undefined); setFilters({source:'Hosted books'}); setPanel(false); setSort('relevance');search('')
        }}><FileText />{coverage.copies.toLocaleString()} hosted PDFs</button>}
      </div>}
      {shelf && shown.length > 0 &&
        <button className="la-btn" onClick={() => exportBibTeX(shown)}><Download />Export BibTeX</button>}
    </div>
    <div className="la-browse-bar">
    <div className="la-tabs" role="group" aria-label="Work type">
      {collectionTabs.map(({ code, label, Icon }) =>
        <button key={label} aria-pressed={kind === code} onClick={() => {
          setKind(code)
          if (titleOnly) return updateFilters(!code || code === 'nonfiction' ? filters : {})
          if (code && filters.source && !sources[filters.source]?.includes(code)) setFilters({ ...filters, source: undefined })
          setPanel(false)
          search()
        }}><Icon />{label}</button>)}
    </div>
    {!shelf && <label className="la-catalog-choice">
      <LibraryBig/>
      <select aria-label="Browse by source" value={filters.source || ''} onChange={event=>updateFilters({...filters,source:event.target.value||undefined})}>
        <option value="">All sources</option>
        {(hasTitleIndex || titleOnly) && <option disabled={!hasTitleIndex} value={titleIndex}>{titleIndex}</option>}
        {Object.keys(sources).filter(name=>!kind || sources[name].includes(kind)).map(name=>
          <option key={name} value={name}>{name}</option>)}
      </select>
      <ChevronDown/>
    </label>}
    </div>
    <div className="la-search-row" ref={top}>
      <form className="la-search" role="search" onSubmit={e => {
        e.preventDefault()
        if (dropdown && active >= 0 && suggestions[active]) selectSuggestion(suggestions[active])
        else if (titleOnly && !input.trim()) resetSearch()
        else if (filterForm.current) filterForm.current.requestSubmit()
        else if (titleOnly && !norm(input)) setMessage('Enter the first letters or numbers of a title.')
        else search()
      }}>
        <Search aria-hidden="true" />
        <input ref={inputRef} role="combobox" autoComplete="off" maxLength={titleOnly ? 160 : 4096}
          spellCheck={titleOnly ? false : undefined}
          aria-label={shelf ? 'Search saved works and notes' : titleOnly ? 'Search the beginning of a book title' : 'Search by title, author, ISBN, DOI or other record number'}
          aria-expanded={dropdown} aria-controls={dropdown ? listId : undefined} aria-autocomplete="list" aria-describedby={listId + '-privacy'}
          aria-activedescendant={dropdown && active >= 0 ? listId + '-' + active : undefined}
          placeholder={shelf ? 'Search saved works and notes…' : titleOnly ? 'First words of a book title…' : 'Search by title, author, ISBN, DOI or record number…'}
          value={input} onChange={e => {
            const value = e.target.value
            // A paste can replace a highlighted suggestion before the next
            // lookup runs. Never pair the old choice with the new link.
            setActive(-1)
            setSuggestions([])
            setInput(!titleOnly && textbookLink(value) !== undefined ? value : value.slice(0,160))
            setFocus(true)
          }}
          onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
          onKeyDown={e => {
            if (e.key === 'Escape') setFocus(false)
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              if (!focus) setFocus(true)
              if (dropdown) {
                const i = e.key === 'ArrowDown' ? (active+1) % suggestions.length : active <= 0 ? suggestions.length-1 : active-1
                setActive(i)
                document.getElementById(listId + '-' + i)?.scrollIntoView({ block: 'nearest' })
              }
            }
          }} />
        {input && <button type="button" className="la-icon" aria-label="Clear search" onClick={() => {
          if (titleOnly) resetSearch()
          else search('')
          inputRef.current?.focus()
        }}><X /></button>}
        <button className="la-btn la-primary la-search-submit" aria-label="Search"><Search /><span>Search</span></button>
        {dropdown && <div id={listId} className="la-suggestions" role="listbox" aria-label="Suggested works">
          {suggestions.map((work, i) => <div key={work.id} role="option" aria-selected={active === i} id={listId + '-' + i}
            onMouseDown={event => event.preventDefault()} onClick={() => selectSuggestion(work)}>
            {work.kind === 'paper' ? <FileText /> : <BookOpen />}
            <div><strong>{work.title}</strong><small>{[byline(work), matchedId(work) || work.isbn || work.doi || work.source].filter(Boolean).join(' · ')}</small></div>
          </div>)}
        </div>}
      </form>
      <button className="la-btn la-filter-button" aria-label={'Filters' + (visibleFilters.length ? ' (' + visibleFilters.length + ')' : '')}
        aria-expanded={panel} onClick={() => setPanel(prev => !prev)}>
        <SlidersHorizontal /><span>Filters</span>{visibleFilters.length > 0 && <b>{visibleFilters.length}</b>}
      </button>
    </div>
    <p id={listId + '-privacy'} className="la-privacy"><ShieldCheck />
      {titleOnly ? 'Enter the first words of a book title. Suggestions show a sample. Search checks the full installed edition. Your query stays on this library’s server.'
        : shelf ? 'Bookshelf searches stay in your browser.'
        : filters.source==='Hosted books' ? 'Search complete PDFs stored in the library by title, author or identifier.'
        : 'Paste an OpenStax or Open Textbook Library link to find its edition. Other searches may go to catalog providers, including OpenAlex, as you type.'}
    </p>
    {panel ? <FiltersPanel value={filters} input={input} kind={kind} shelf={shelf} apply={updateFilters} formRef={filterForm} close={() => setPanel(false)} />
      : visibleFilters.length > 0 && <div className="la-tags">
        {visibleFilters.map(key => <button key={key} onClick={() => updateFilters({ ...filters, [key]: undefined })}>
          {labels[key]} {key === 'language' ? languageName(filters.language!) : typeof filters[key] === 'boolean' ? null : filters[key]}
          <X aria-label="Remove" />
        </button>)}
        <button className="la-link" onClick={() => updateFilters(titleOnly ? {source: titleIndex} : {})}>Clear filters</button>
      </div>}

    <div className="la-toolbar">
      <div aria-live="polite">
        <h2>{sectionName}</h2>
        {counts}
        {!shelf && results.archive && <p className="la-archive-note">
          {titleOnly ? titleIndex : 'OpenAlex'} · {results.archive.version} edition{results.archive.complete?'':' · Import in progress'}.
          {!titleOnly && <> <button className="la-link" type="button" onClick={()=>{
            setSort('newest'); setFilters({source:'OpenAlex'}); setPanel(false); search('')
          }}>Browse the live catalog, newest first</button></>}
        </p>}
      </div>
      <div className="la-controls">
        {!titleOnly && <label className="la-sort">
          <ArrowDownUp />
          <select aria-label={shelf ? 'Sort bookshelf' : 'Sort this page'} value={sort} onChange={e => {
            bookmarks.current.clear()
            setPage(1)
            setSort(e.target.value as SearchInput['sort'])
          }}>
            <option value="relevance">{shelf ? 'Recently saved' : 'Relevance'}</option>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="title">Title A–Z</option>
          </select>
          <ChevronDown />
        </label>}
        <div className="la-display" role="group" aria-label="Result layout">
          <button className="la-icon" aria-label="Grid view" aria-pressed={grid} onClick={() => setGrid(true)}><LayoutGrid /></button>
          <button className="la-icon" aria-label="List view" aria-pressed={!grid} onClick={() => setGrid(false)}><List /></button>
        </div>
      </div>
    </div>
    {pager && <div className="la-top-pager">{pager}</div>}
    {message && <div role="alert"  className="la-warning">{message}</div>}
    {results.warnings.length > 0 && <div className="la-warning" role="status">{results.warnings.map((w,i) => <div key={i}>{w}</div>)}</div>}
    {busy ? <div className="la-empty" role="status">
        <LoaderCircle className="la-spin" />
        {titleOnly && progress ? `Checked ${progress.checked} of ${progress.total} volumes…` : 'Searching the catalog…'}
        {titleOnly && query && <button type="button" className="la-btn" onClick={cancelSearch}>Cancel search</button>}
      </div>
      : error ? <div className="la-empty" role="alert">{error}<button className="la-btn" onClick={() => setRetry(r => r+1)}>Try again</button></div>
      : !shown.length ? <div className="la-empty" role="status">
        {shelf && !entries.length ? <><BookMarked /><h3>Your bookshelf is empty</h3>Use the bookmark on a work in Library to keep it here.</>
          : <><Search /><h3>No matching works{results.more ? ' on this page' : ''}</h3>
            {titleOnly ? 'Try fewer filters or just the first word or two of the title.'
              : results.more ? 'Try the next page or adjust your filters.' : 'Try fewer filters, a shorter title or another identifier.'}
            <button className="la-btn" onClick={resetSearch}>Reset search</button></>}
      </div>
      : <div className={grid ? 'la-grid' : 'la-list'}>
        {shown.map(work => {
          const [entry] = saved.matches(work)
          const bookmarkLabel = entry ? 'Edit saved work' : 'Save to bookshelf'
          return <article className="la-item" key={work.id}>
            <button className="la-open" aria-label={'Details for ' + work.title} onClick={() => setDetail(work)}>
              <div className="la-stage"><Cover work={work} /></div>
              <div className="la-biblio">
                <span className="la-kind">{kindLabel[work.kind]}{shelf && entry && ' · ' + entry.status}</span>
                <strong>{work.title}</strong>
                <span className="la-line">{byline(work)}</span>
                {!grid && work.description && <span className="la-abstract">{work.description}</span>}
                <span className="la-source">{work.source}{work.copy ? <em>Library PDF</em> : work.open && <em>Open access</em>}</span>
              </div>
            </button>
            <button className="la-icon la-bookmark" title={bookmarkLabel} aria-label={bookmarkLabel + ' — ' + work.title}
              data-saved={!!entry} onClick={() => bookmark(work)} disabled={!!saving}>
              {saving === work.id ? <LoaderCircle className="la-spin" /> : <Bookmark fill={entry ? 'currentColor' : 'none'} />}
            </button>
          </article>
        })}
      </div>}
    {pager}
    {selected && <Details key={selected.id} member={member} work={selected} saved={saved} save={save} remove={remove}
      recovery={recovery} onDraft={onDraft} ask={ask} close={() => {onDraft(); setDetail(undefined)}} />}
  </div>
}

export default function Library(props: Props) {
  return <Catalog key={props.shelf ? 'shelf' : 'catalog'} {...props} />
}
