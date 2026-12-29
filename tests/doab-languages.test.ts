import {test} from 'node:test'
import assert from 'node:assert/strict'
import {languageData} from '../server/doab-language-data.js'
import {doabLanguages,languageHandles} from '../server/doab-languages.js'
import {withEditions} from '../server/editions.js'
import {languageNames,languages} from '../src/languages.js'
import {language} from '../src/query.js'
import {searchShelf} from '../src/shelf.js'
import type {Entry} from '../src/types.js'

test('all DOAB language filters have a label and decode to exact, unique handles',()=>{
  const seen=new Set<string>()
  let total=0
  for(const code of Object.keys(languageData)){
    assert.ok(languageNames[code])
    assert.equal(language(languages[code]),code)
    const json=languageHandles(code)!
    assert.ok(Buffer.byteLength(json)<2_000_000)
    const handles:string[]=JSON.parse(json)
    assert.equal(handles.length,new Set(handles).size)
    total+=handles.length
    for(const id of handles){
      const work=doabLanguages(id)
      assert.ok(work.language===code || work.otherLanguages?.includes(code))
      seen.add(id)
    }
  }
  assert.equal(Object.keys(languageData).length,65)
  assert.equal(total,107368)
  assert.equal(seen.size,105783)
  assert.equal(languageHandles('constructor'),undefined)
  assert.equal(language('ces'),'cs')
})

test('exact edition handles retain corrections and omit unresolved languages',()=>{
  assert.deepEqual(doabLanguages('71541.2'),{language:'it'})
  assert.deepEqual(doabLanguages('98693.3'),{language:'en'})
  assert.deepEqual(doabLanguages('27573'),{language:'pt'})
  for(const id of ['136779','138051','182853'])assert.deepEqual(doabLanguages(id),{language:'de'})
  for(const id of ['98523','182544','98693.30','098693.3','constructor'])assert.deepEqual(doabLanguages(id),{})
})

test('previously saved multilingual books match either language without changing private entries',async()=>{
  const entry:Entry={notes:'Private note',savedAt:'2026-12-20',status:'Finished',work:{
    id:'doab:188231',source:'Directory of Open Access Books',title:'Sailing from Polis to Empire 2',
    kind:'nonfiction',authors:[],subjects:[],open:true,url:'https://directory.doabooks.org/handle/20.500.12854/188231'}}
  const result=await withEditions([entry])
  assert.equal(result[0].notes,entry.notes)
  assert.equal(entry.work.language,undefined)
  assert.equal(entry.work.otherLanguages,undefined)
  assert.deepEqual(result[0].work.otherLanguages,['fr'])
  for(const code of ['en','fr','de']){
    assert.equal(searchShelf(result,{q:'',language:code}).length,code==='de'?0:1)
  }
})
