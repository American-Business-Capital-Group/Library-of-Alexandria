import assert from 'node:assert/strict'
import test from 'node:test'
import {bibTeX, byline, citation, contributorNames, credits} from '../src/credits.js'
import type {Work} from '../src/types.js'

const book: Work = {
  id: 'doab:188372', source: 'Directory of Open Access Books', kind: 'nonfiction',
  title: 'Crown, Church, and Convent : The Medieval Cultural History of Norway',
  authors: ['Ommundsen, Åslaug (ed.)'], publisher: 'Brepols', year: 2026, open: true,
  url: 'https://directory.doabooks.org/handle/20.500.12854/188372',
  subjects: [], isbn: '9782503624136',
}

test('all DOAB editors replace the single KBART label without changing the saved work', () => {
  const editors = ['Ommundsen, Åslaug', 'Baug, Irene', 'Salonen, Kirsi']
  const work = {...book, contributors: {authors: [], editors}}
  const before = structuredClone(work)
  assert.deepEqual(contributorNames(work), editors)
  assert.deepEqual(credits(work), {authors: [], editors})
  assert.equal(byline(work), 'Ommundsen, Åslaug · Baug, Irene · Salonen, Kirsi (eds.) · 2026')
  assert.equal(citation(work), 'Edited by Ommundsen, Åslaug · Baug, Irene · Salonen, Kirsi. (2026). ' +
    book.title + '. Brepols. ' + book.url)
  const bib = bibTeX([work])
  assert.match(bib, /^@book\{doab188372_1,/)
  assert.ok(bib.includes('  editor = {Ommundsen, Åslaug and Baug, Irene and Salonen, Kirsi}'))
  assert.doesNotMatch(bib, /author = |\(ed\.\)/)
  assert.deepEqual(work, before)
})

test('legacy single editor is a role only on Directory of Open Access Books records', () => {
  assert.deepEqual(credits(book), {authors: [], editors: ['Ommundsen, Åslaug']})
  assert.deepEqual(contributorNames(book), ['Ommundsen, Åslaug'])
  assert.equal(byline(book), 'Ommundsen, Åslaug (ed.) · 2026')
  assert.ok(citation(book).startsWith('Edited by Ommundsen, Åslaug. (2026). '))
  assert.ok(bibTeX([book]).includes('editor = {Ommundsen, Åslaug}'))
  const other = {...book, id: 'ol:42', source: 'Open Library'}
  assert.deepEqual(credits(other), {authors: book.authors, editors: []})
  assert.ok(bibTeX([other]).includes('author = {Ommundsen, Åslaug (ed.)}'))
  assert.deepEqual(credits({...book, authors: ['Sims (ed.) Jr.']}).editors, [])
})

test('DOAB dual-role contributors appear once in results and in each credited role on export', () => {
  // The original record credits the same three people in different orders.
  const authors = ['Gohilot, Avinash', 'Rastogi Gupta, Shikha', 'Gupta, Ashish']
  const editors = [...authors].reverse()
  const work = {...book, id: 'doab:188371', title: 'Digital Detox in Dentistry and Orthodontics',
    authors: [authors[0]], contributors: {authors, editors}}
  assert.deepEqual(contributorNames(work), authors)
  assert.equal(byline(work), authors.join(' · ') + ' · 2026')
  assert.deepEqual(credits(work), {authors, editors})
  assert.ok(citation(work).startsWith(authors.join(' · ') + '. Edited by ' + editors.join(' · ')))
  const bib = bibTeX([work])
  assert.ok(bib.includes('  author = {' + authors.join(' and ') + '}'))
  assert.ok(bib.includes('  editor = {' + editors.join(' and ') + '}'))
})

test('long and mixed credits abbreviate only on cards and keep Unicode identities intact', () => {
  const authors = ['Ángela Ruiz', 'Ángela  Ruiz ', 'S. Patel', 'David Wu', 'Min Kim']
  const editors = ['A\u0301ngela Ruiz', 'Arun Patel', 'arun patel', ' ']
  const work = {...book, contributors: {authors, editors}}
  assert.deepEqual(contributorNames(work), ['Ángela Ruiz', 'S. Patel', 'David Wu', 'Min Kim', 'Arun Patel'])
  assert.equal(byline(work), 'Ángela Ruiz et al. · Arun Patel (ed.) · 2026')
  const bib = bibTeX([work])
  assert.ok(bib.includes('author = {Ángela Ruiz and S. Patel and David Wu and Min Kim}'))
  assert.ok(bib.includes('editor = {A\u0301ngela Ruiz and Arun Patel}'))
  assert.ok(citation(work).includes('David Wu, Min Kim'))
  assert.doesNotMatch(bib, /et al\./)
})

test('BibTeX escapes metadata and preserves institutional names containing and', () => {
  const work = {...book, title: 'Health & {Safety} #2', url: 'javascript:void(0)',
    contributors: {authors: ['Health and Safety Board'], editors: ['Khan, S.', 'Arts and Culture']}}
  const bib = bibTeX([work])
  assert.ok(bib.includes('title = {Health \\& \\{Safety\\} \\#2}'))
  assert.ok(bib.includes('author = {{Health and Safety Board}}'))
  assert.ok(bib.includes('editor = {Khan, S. and {Arts and Culture}}'))
  assert.doesNotMatch(bib, /url = |javascript:/)
})

test('other providers retain their existing author, article, DOI and multiple-record formatting', () => {
  const paper: Work = {id: 'oa:W100', title: 'Trust & safety', authors: ['James Lee', 'Anya M. Brown'],
    year: 2024, source: 'OpenAlex', kind: 'paper', subjects: [], url: 'https://openalex.org/W100',
    open: true, doi: '10.1234/example_x'}
  assert.equal(byline(paper), 'James Lee, Anya M. Brown · 2024')
  assert.equal(citation(paper), 'James Lee, Anya M. Brown. (2024). Trust & safety. https://doi.org/10.1234/example_x')
  const first = [
    '@article{oaW100_1,', '  title = {Trust \\& safety},', '  author = {James Lee and Anya M. Brown},',
    '  year = {2024},', '  doi = {10.1234/example\\_x},', '  url = {https://openalex.org/W100}', '}',
  ].join('\n')
  assert.equal(bibTeX([paper]), first)
  assert.ok(bibTeX([paper, book]).startsWith(first + '\n\n@book{doab188372_2,'))
  const anonymous = {...paper, authors: [], year: undefined}
  assert.equal(byline(anonymous), '')
  assert.doesNotMatch(bibTeX([anonymous]), /author = |editor = /)
})
