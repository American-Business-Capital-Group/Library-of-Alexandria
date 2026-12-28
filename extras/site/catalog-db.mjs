import {bindings} from './store.mjs'
export function alexKey(){return bindings().OPENALEX_API_KEY}
export async function bookDatabase(){
  const {DB}=bindings()
  return async (sql,...values)=>{
    const statement=DB.prepare(sql)
    return (await (values.length?statement.bind(...values):statement).all()).results
  }
}
