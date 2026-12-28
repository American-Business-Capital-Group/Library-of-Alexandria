// Refresh the opening pages with metadata only. A failure never overwrites a working index.
import {writeFile,rename} from 'node:fs/promises'
import {browseProviders, type Page} from '../server/catalog.js'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'

const opening:Record<string, Page[]>={}
for (const [name,load] of Object.entries(browseProviders)) {
  if(['OpenStax','Open Textbook Library','Directory of Open Access Books'].includes(name)) continue // included separately as a full metadata index
  const pages:Page[]=[]
  for(let page=1;page<=4;page++) {
    const result=await load({q:'',key:{type:'text',value:''},page})
    assert(!result.warning && result.items.length && result.more, name+' page '+page+' failed verification')
    const items=result.items.map(({description:_description,cover:_cover,...w})=>{
      assert(w.url.startsWith('https://') && w.title && w.id)
      return {...w,authors:w.authors.slice(0,8)}
    })
    console.log(name,page,items.length,result.total,items[0].title.slice(0,70))
    pages.push({items,more:true,total:result.total})
    await delay(name==='PubMed Central'?650:160)
  }
  opening[name]=pages
}
if(process.argv.includes('--write')){
  const file=new URL('../server/browse-data.ts',import.meta.url)
  const tmp=new URL('../server/browse-data.tmp',import.meta.url)
  const output="import type {Page} from './catalog.js'\n// Bibliographic metadata. Refresh with node --import tsx scripts/refresh-browse.ts --write\nexport const opening:Record<string, Page[]>="+JSON.stringify(opening).replaceAll('},{"id":','},\n{"id":')+"\n"
  await writeFile(tmp,output)
  await rename(tmp,file)
}
