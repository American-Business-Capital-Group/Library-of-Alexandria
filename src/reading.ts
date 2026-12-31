// Keep an edition's page numbers on this device. Never include an email,
// title, document ID, PDF bytes or search term in persistent browser storage.
export type Position = {page:number; bookmarks:number[]}
export const start = ():Position=>({page:1,bookmarks:[]})

export type ProgressChange =
  | {type:'visit'; page:number}
  | {type:'bookmark'; page:number; add:boolean}
  | {type:'clear'; expected:Position}

// Apply the user's intent to the most recent device state. A tab can be
// looking at a different page from the shared resume location.
export function changePosition(current:Position,change:ProgressChange):Position|null {
  switch(change.type){
    case 'visit':return {...current,page:change.page}
    case 'bookmark':{
      const pins=new Set(current.bookmarks)
      if(change.add)pins.add(change.page)
      else pins.delete(change.page)
      return {...current,bookmarks:[...pins].sort((a,b)=>a-b)}
    }
    case 'clear':{
      const {page,bookmarks}=change.expected
      return current.page===page && current.bookmarks.length===bookmarks.length &&
        current.bookmarks.every((n,i)=>n===bookmarks[i]) ? null : current
    }
  }
}

export async function positionKey(member:string,hash:string) {
  const bytes=new TextEncoder().encode(JSON.stringify([member.trim().toLowerCase(),hash]))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return 'loa:page:1:'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}

export function restore(value:string|null,pages:number):Position {
  const valid=(n:unknown):n is number=>typeof n==='number' && Number.isInteger(n) && n>=1 && n<=pages
  if(!value)return start()
  try{
    const record=JSON.parse(value)
    const pins:number[]=Array.isArray(record.bookmarks)?record.bookmarks.filter(valid):[]
    return {page:valid(record.page)?record.page:1,bookmarks:[...new Set(pins)].sort((a,b)=>a-b)}
  }catch{return start()}
}

export function pageText(items:({str:string;hasEOL:boolean}|{type:string})[]) {
  return items.map(item=>'str' in item?item.str+(item.hasEOL?'\n':''):'').join('')
    .normalize('NFKC').replace(/\u00AD/g,'')
    .replace(/(\p{L})-\s*\n\s*(?=\p{Ll})/gu,'$1')
    .replace(/\s+/gu,' ').trim()
}

export function literal(term:string) {
  const clean=term.normalize('NFKC').replace(/\s+/gu,' ').trim()
  return new RegExp('('+clean.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+')','iu')
}

// A search runs only on submission and visits at most one full pass. Skip
// the current result on Next/Previous, then wrap back to it if it is unique.
export async function findPage(read:(n:number)=>Promise<string>, pages:number, from:number, step:1|-1,
  term:string, signal:AbortSignal, progress:(n:number)=>void) {
  if(!term.trim())return
  const re=literal(term)
  for(let n=0;n<pages;n++){
    signal.throwIfAborted()
    const page=((from-1+n*step)%pages+pages)%pages+1
    progress(page)
    const text=await read(page)
    signal.throwIfAborted()
    if(re.test(text))return page
  }
}
