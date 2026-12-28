import type {DatabaseSync} from 'node:sqlite'
export type Statement = (sql:string, ...values:(string|number)[])=>Promise<Record<string,unknown>[]>
let db:DatabaseSync|undefined
export async function bookDatabase():Promise<Statement|undefined>{
  if(process.env.VERCEL) return
  const path=process.env.LIBRARY_BOOKS_DB||'.private/doab.sqlite'
  if(!db) {
    if(!(await import('node:fs')).existsSync(path)) return
    const {DatabaseSync}=await import('node:sqlite')
    db=new DatabaseSync(path,{readOnly:true})
  }
  return async (sql,...values)=>db!.prepare(sql).all(...values)
}
export function alexKey(){return process.env.OPENALEX_API_KEY}
