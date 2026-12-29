import {indexSummary} from './book-index.js'
import {editions} from './editions.js'
import {bookDatabase} from './catalog-db.js'
import {otlRows} from './otl-data.js'
import {editions as stax} from './openstax-data.js'

// Report installed source records separately from linked catalogs and files.
// Do not query remote services as a side effect of refreshing a count.
async function directoryCount(){
  const run=await bookDatabase()
  if(!run)return
  const count=Number((await run('SELECT sum(quantity) AS n FROM doab_batches'))[0]?.n)
  if(Number.isSafeInteger(count) && count>0)return count
}
export async function coverage(){
  const [index,files,doab]=await Promise.all([indexSummary(),editions(),directoryCount().catch(()=>undefined)])
  let pages=0,bytes=0
  const licenses:Record<string,number>={}
  for(const {copy} of files.values())if(copy){
    pages+=copy.pages
    bytes+=copy.bytes
    const name=copy.license.split(' (')[0]
    licenses[name]=(licenses[name]??0)+1
  }
  const counts={doab,otl:otlRows.length,stax:stax.length}
  return {index,copies:files.size,pages,bytes,licenses,counts,records:(index?.count||0)+(doab||0)+counts.otl+counts.stax}
}
