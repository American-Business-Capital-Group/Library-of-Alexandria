import assert from 'node:assert/strict'
import test from 'node:test'
import {indexShelf, resumeDraft, searchShelf, type ShelfDraft} from '../src/shelf.js'
import type {Entry, Work} from '../src/types.js'

const book: Work = {
  id: 'doab:98693.3', title: 'On Liberal Education and the Autopoiesis of Universities',
  authors: ['Jakub Jirsa', 'Milada Polišenská'], year: 2022, publisher: 'Karolinum Press',
  kind: 'nonfiction', source: 'Directory of Open Access Books', subjects: ['Higher education'],
  language: 'en', open: true, url: 'https://directory.doabooks.org/handle/20.500.12854/98693.3',
  isbn: '978-80-246-5475-1', identifiers: ['9788024654867'], doi: '10.14712/9788024654867',
  copy: {bytes: 1097917, pages: 207, sha256: 'a'.repeat(64), credit: 'Karolinum Press',
    license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/'},
}
const paper: Work = {
  id: 'oa:W200', title: 'Research methods', authors: ['Rosa María Gómez', 'Tom Smith'],
  kind: 'paper', source: 'OpenAlex', subjects: ['Methodology'], open: false,
  url: 'https://openalex.org/W200', year: 2024, language: 'es', doi: '10.1234/abc123',
  identifiers: ['PMC1182327', 'PMID:1234567', 'arXiv:1810.04805'],
}
const shelf: Entry[] = [
  {work: book, notes: 'Résumé for seminar. See DOI:10.1234/abc12.', status: 'Reading', savedAt: '2026-12-12'},
  {work: paper, notes: 'Compare DOAB:98693 and ISBN:9788024654751.', status: 'Finished', savedAt: '2026-12-13'},
]
const ids = (q: string, suggest = false) => searchShelf(shelf, {q, suggest}).map(w => w.id)

const member = 'reader@example.invalid'
const draft: ShelfDraft = {member, work: book, base: {...shelf[0], revision: 'initial'}, notes: '', status: 'Finished'}

const alias: Work = {...book, id:'oa:W123', source:'OpenAlex', title:'Alternate catalog title'}
test('the shelf matches another catalog only through an active verified PDF', () => {
  const index = indexShelf(shelf)
  assert.deepEqual(index.matches(alias),[shelf[0]])
  assert.equal(index.matches({...alias, copy:undefined}).length,0)
  assert.equal(index.matches({...alias, kind:'paper'}).length,0)
  assert.equal(index.matches({...alias, copy:{...book.copy!,sha256:'b'.repeat(64)}}).length,0)
  const malformed = {...book,copy:{...book.copy!,sha256:'bad'}}
  assert.deepEqual(indexShelf([{...shelf[0],work:malformed}]).matches({...malformed,id:alias.id}),[])
  assert.deepEqual(indexShelf([]).matches(alias),[])
})

test('exact saved IDs take priority and separate notes remain individually addressable', () => {
  const other = {...shelf[0],work:alias,notes:'Separate notes'}
  const index = indexShelf([...shelf,other])
  const third = {...alias,id:'doi:10.14712/9788024654867'}
  assert.deepEqual(index.matches(third),[shelf[0],other])
  assert.deepEqual(index.matches(book),[shelf[0]])
  assert.deepEqual(index.matches(alias),[other])
  assert.deepEqual(index.matches({...third,copy:undefined},['missing',alias.id]),[other])
  assert.deepEqual(index.matches(book,[alias.id]),[shelf[0]])
})

test('resuming an alias edit keeps the original revision even after removal or replacement', () => {
  const edit = {...draft,work:alias}
  const replacement = {...shelf[0],work:alias,revision:'initial',notes:'Another entry'}
  const latest = {...shelf[0],revision:'changed'}
  const restored = resumeDraft(edit,member,[replacement,latest])
  assert.equal(restored?.work,latest.work)
  assert.equal(restored?.base?.revision,'initial')
  assert.equal(restored?.notes,'')
  const removed = resumeDraft(edit,member,[replacement])
  assert.equal(removed?.work.id,book.id)
  assert.equal(removed?.work.copy,undefined)
  assert.equal(removed?.base?.work.id,book.id)
  assert.equal(removed?.base?.notes,shelf[0].notes)
  assert.equal(resumeDraft(edit,'someone@example.invalid',[latest]),undefined)
})

test('only the same authenticated reader can resume a draft', () => {
  assert.equal(resumeDraft(undefined, member, shelf), undefined)
  assert.equal(resumeDraft(draft, 'other@example.invalid', shelf), undefined)
  assert.equal(resumeDraft({...draft, member: ''}, '', shelf), undefined)
})

test('recovery uses current book metadata and preserves the original revision and edits', () => {
  const latest = {...shelf[0], work: {...book, title: 'Updated title', copy: undefined}, revision: 'new'}
  const edit = resumeDraft(draft, member, [shelf[1], latest])
  assert.equal(edit?.work, latest.work)
  assert.equal(edit?.base?.work, latest.work)
  assert.equal(edit?.base?.revision, 'initial')
  assert.equal(edit?.notes, '')
  assert.equal(edit?.status, 'Finished')
  assert.equal(draft.base?.work, book)
})

test('a draft cannot restore a withdrawn hosted copy or adopt a concurrent addition', () => {
  const removed = resumeDraft(draft, member, [shelf[1]])
  assert.equal(removed?.base?.revision, 'initial')
  assert.equal(removed?.work.copy, undefined)
  assert.equal(removed?.base?.work.copy, undefined)
  const added = resumeDraft({...draft, base: undefined}, member, [{...shelf[0], revision: 'initial'}])
  assert.equal(added?.work, book)
  assert.equal(added?.base, undefined)
  assert.ok(book.copy)
})

test('a complete handle or DOI cannot match a longer ID or a note mentioning it', () => {
  assert.deepEqual(ids('DOAB:98693'), [])
  assert.deepEqual(ids('DOAB:98693', true), [book.id])
  assert.deepEqual(ids('DOAB:98693.3'), [book.id])
  assert.deepEqual(ids(book.url + '/#book'), [book.id])
  assert.deepEqual(ids('doi:10.1234/ABC12'), [])
  assert.deepEqual(ids('doi:10.1234/ABC12', true), [paper.id])
  assert.deepEqual(ids('https://doi.org/10.1234%2FABC123?source=shelf'), [paper.id])
})

test('typeahead supports prefixes and keeps accession namespaces distinct', () => {
  for (const q of ['W20', 'PMC1182', 'PMID:1234', 'arXiv:1810.04', '10.1234/']) {
    assert.deepEqual(ids(q, true), [paper.id], q)
    assert.deepEqual(ids(q), [], q)
  }
  for (const q of ['PMID:1182327', 'PMC1234567', 'OTL:98693', 'OCLC:98693', 'W98693']) {
    assert.deepEqual(ids(q, true), [], q)
    assert.deepEqual(ids(q), [], q)
  }
  for (const q of ['PMCID:PMC1182327', 'PMID:1234567', 'OpenAlex:W200', 'arXiv:1810.04805v2']) {
    assert.deepEqual(ids(q), [paper.id], q)
  }
})

test('ISBNs normalize print and electronic editions without accepting partial submissions', () => {
  for (const q of ['9788024654751', 'ISBN-13: 978-80-246-5475-1', 'ISBN 13: 978–80–246–5486–7']) {
    assert.deepEqual(ids(q), [book.id])
  }
  assert.deepEqual(ids('ISBN:978-80-246', true), [book.id])
  assert.deepEqual(ids('ISBN:978-80-246'), [])
  assert.deepEqual(ids('ISBN-10:9788024654'), [])
  const short = {...book, isbn: '0-8044-2957-X'}
  assert.deepEqual(searchShelf([{...shelf[0], work: short}], {q: 'ISBN 10: 080442957x'}), [short])
})

test('free text may span title, year and private notes without exporting or changing notes', () => {
  const before = structuredClone(shelf)
  assert.deepEqual(ids('universities 2022 resume'), [book.id])
  assert.deepEqual(ids('semin', true), [book.id])
  assert.deepEqual(ids('2024'), [paper.id])
  assert.deepEqual(searchShelf(shelf, {q: '', subject: 'seminar'}), [])
  assert.equal(searchShelf(shelf, {q: 'seminar'})[0], book)
  assert.deepEqual(shelf, before)
})

test('author, status, year, availability and subject filters apply before every search mode', () => {
  const filters = {kind: 'nonfiction', source: 'Hosted books', language: 'en', open: true,
    pdf: true, author: 'Polisenska, Milada', publisher: 'Karolinum', subject: 'higher-education',
    yearFrom: 2022, yearTo: 2022, status: 'Reading'} as const
  for (const query of [{q: ''}, {q: 'resume'}, {q: book.url}, {q: 'DOAB:98', suggest: true}]) {
    assert.deepEqual(searchShelf(shelf, {...filters, ...query}), [book])
    assert.deepEqual(searchShelf(shelf, {...filters, ...query, status: 'Finished'}), [])
    assert.deepEqual(searchShelf(shelf, {...filters, ...query, yearTo: 2021}), [])
    assert.deepEqual(searchShelf(shelf, {...filters, ...query, source: 'OpenAlex'}), [])
  }
  assert.deepEqual(searchShelf(shelf, {q: '', author: 'Rosa Smith'}), [])
  assert.deepEqual(searchShelf(shelf, {q: '', author: 'Gomez, Rosa'}), [paper])
  assert.deepEqual(searchShelf(shelf, {q: 'W200', pdf: true}), [])
  assert.deepEqual(searchShelf(shelf, {q: 'W200', open: true}), [])
  assert.deepEqual(searchShelf(shelf, {q: 'W200', source: 'Hosted books'}), [])
})

test('shelf ordering preserves saved dates, publication ordering and distinct editions', () => {
  const newer = {...book, id: 'doab:99999', year: 2025, title: 'Another edition'}
  const entries = [...shelf, {...shelf[0], work: newer, savedAt: '2026-12-11'}]
  assert.deepEqual(searchShelf(entries, {q: '  '}), [paper, book, newer])
  assert.deepEqual(searchShelf(entries, {q: '', sort: 'title'}), [newer, book, paper])
  assert.deepEqual(searchShelf(entries, {q: '', sort: 'oldest'}), [book, paper, newer])
  assert.deepEqual(searchShelf(entries, {q: '', sort: 'newest'}), [newer, paper, book])
  assert.deepEqual(searchShelf(entries, {q: book.isbn!}), [book, newer])
})
