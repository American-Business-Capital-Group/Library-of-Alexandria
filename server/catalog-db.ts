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

// The optional OpenAlex edition is separate from member data. The reader
// supplies fixed internal names and byte ranges from the trusted manifest.
export async function catalogObject(name:string,offset?:number,length?:number):Promise<Uint8Array|undefined>{
  const base=process.env.OPENALEX_DIRECTORY
  if(!base || process.env.VERCEL) return
  const {open}=await import('node:fs/promises')
  const {join}=await import('node:path')
  const file=await open(join(base,name),'r').catch(()=>undefined)
  if(!file) return
  try {
    if(offset===undefined || length===undefined) return await file.readFile()
    const bytes=new Uint8Array(length)
    const r=await file.read(bytes,0,length,offset)
    if(r.bytesRead!==length) throw Error('Incomplete catalog file')
    return bytes
  } finally {await file.close()}
}
