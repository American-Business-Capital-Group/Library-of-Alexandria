import {useRef} from 'react'
import {BookOpen, FileText, LibraryBig, X} from 'lucide-react'
import type {Kind} from './types'

export type Coverage={
  index?:{count:number;version:string;complete:boolean};copies:number;records:number
  counts:{doab?:number;otl:number;stax:number};pages:number;bytes:number
}
type Sort='relevance'|'newest'
type Props={data:Coverage;browse:(source:string,category:Kind|undefined,sort:Sort)=>void}
export function Collections({data,browse}:Props){
  const panel=useRef<HTMLDialogElement>(null)
  function row(label:string,source:string,category:Kind|undefined,value?:number,sort:Sort='relevance'){
    return <button type="button" className="la-collection-row" onClick={()=>{
      panel.current?.close()
      browse(source,category,sort)
    }}>
      <span>{label}</span>
      <strong>{value===undefined?'Live':value.toLocaleString()}</strong>
    </button>
  }
  return <>
    <button type="button" aria-haspopup="dialog" onClick={()=>panel.current?.showModal()}>
      <LibraryBig />Collections
    </button>
    <dialog className="la-dialog la-collections" aria-labelledby="collection-title" ref={panel}
      onClick={e=>{if(e.target===panel.current)panel.current.close()}}>
      <div className="la-detail">
        <div className="la-detail-top">
          <span>Collections</span>
          <button className="la-icon" type="button" aria-label="Close collections" onClick={()=>panel.current?.close()}><X/></button>
        </div>
        <h2 id="collection-title">{data.records.toLocaleString()} book records</h2>
        <p>Choose a collection to browse. One title can have several editions or appear in more than one catalog.</p>
        {data.index && row('OpenAlex · '+data.index.version+(data.index.complete?'':' · Importing'),'OpenAlex','nonfiction',data.index.count)}
        {data.counts.doab && row('Directory of Open Access Books','Directory of Open Access Books','nonfiction',data.counts.doab)}
        {row('Open Textbook Library','Open Textbook Library','textbook',data.counts.otl)}
        {row('OpenStax','OpenStax','textbook',data.counts.stax)}
        {data.copies>0 && <>
          <h3><BookOpen/> Read here</h3>
          <p>{data.pages.toLocaleString()} pages in complete editions. Search inside a book, save pages and resume on this device.</p>
          {row('Hosted PDFs','Hosted books',undefined,data.copies)}
        </>}
        <h3><FileText/> Live catalogs</h3>
        <p>Browse recent publications directly from the sources. Availability and access vary by publisher.</p>
        {row('OpenAlex books','OpenAlex','nonfiction',undefined,'newest')}
        {row('OpenAlex papers','OpenAlex','paper',undefined,'newest')}
        {row('PubMed Central','PubMed Central','paper')}
        {row('arXiv','arXiv','paper')}
      </div>
    </dialog>
  </>
}
