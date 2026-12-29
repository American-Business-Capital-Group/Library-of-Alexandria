import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { editionLanguage } from '../server/edition-languages.js'

test('hosted book languages use two-letter codes and exact DOAB handles', () => {
  for (const [id, language] of Object.entries({
    'doab:31206': 'en', 'doab:174275': 'de', 'doab:121401': 'fr',
    'doab:134491': 'it', 'doab:134546': 'es', 'doab:142867': 'sk',
    'doab:97536.3': 'en', 'doab:98693.3': 'en',
  })) assert.equal(editionLanguage(id), language, id)
  for (const id of ['doab:97536', 'doab:97536.30', 'doab:98693.2', 'doab:098693.3',
    'DOAB:31206', 'doab:31206 ', 'otl:803', 'oa:W4211261807', 'toString', ''])
    assert.equal(editionLanguage(id), undefined, id)
})

test('language corrections reflect the reviewed editions', () => {
  assert.equal(editionLanguage('doab:27573'), 'pt')
  for (const id of ['doab:136779', 'doab:138051', 'doab:182853'])
    assert.equal(editionLanguage(id), 'de', id)
})

test('multilingual, missing, conflicting and withheld editions remain unset', () => {
  for (const id of ['doab:134444', 'doab:134498', 'doab:134588', 'doab:98523',
    'doab:182544', 'doab:33076', 'doab:38099'])
    assert.equal(editionLanguage(id), undefined, id)
})

test('the offline importer requires an exact, unique book and DOI and rejects stale corrections', t => {
  const result = spawnSync('python3', ['-B', '-c', `
import runpy
module = runpy.run_path("scripts/edition-languages.py")
lookup = module["lookup"]
editions = {"doab:42.3": ("10.1234/book", "a" * 64)}
row = {"dc.identifier.uri": "https://directory.doabooks.org/handle/20.500.12854/42.3",
       "dc.type": "book", "oapen.identifier.doi": "https://doi.org/10.1234/BOOK", "dc.language": "eng"}
assert lookup([row], editions) == {"doab:42.3": "en"}
assert not lookup([row, row], editions)
for field, value in [("dc.language", "eng;deu"), ("dc.language", ""), ("dc.language", "zzz"),
                     ("dc.type", "chapter"), ("oapen.identifier.doi", "10.1234/book2"),
                     ("dc.identifier.uri", row["dc.identifier.uri"] + "0")]:
    assert not lookup([{**row, field: value}], editions)
row["dc.identifier.uri"] = "https://directory.doabooks.org/handle/20.500.12854/27573"
assert not lookup([row], {"doab:27573": ("10.1234/book", "b" * 64)})
`], { cwd: new URL('../', import.meta.url), encoding: 'utf8' })
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT')
    return t.skip('Python 3 is required for the offline importer')
  assert.equal(result.status, 0, result.stderr)
})
