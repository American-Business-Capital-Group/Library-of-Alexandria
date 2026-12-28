import {bindings} from './store.mjs'
export function alexKey(){return bindings().OPENALEX_API_KEY}
export async function bookDatabase(){
  const {DB}=bindings()
  return async (sql,...values)=>{
    const statement=DB.prepare(sql)
    return (await (values.length?statement.bind(...values):statement).all()).results
  }
}
export async function catalogObject(name,offset,length){
  const {BOOKS}=bindings()
  if(!BOOKS) return
  const object=await BOOKS.get('openalex/2026-10-14/'+name,
    offset===undefined ? undefined : {range:{offset,length}})
  if(object) return new Uint8Array(await object.arrayBuffer())
}
