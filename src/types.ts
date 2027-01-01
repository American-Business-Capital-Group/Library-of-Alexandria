export type Kind = 'nonfiction'|'textbook'|'paper'
export interface Work {
 pmcUrl?:string
 contributors?:{authors:string[];editors:string[]}
 copy?:{sha256:string;bytes:number;pages:number;license:string;licenseUrl:string;credit:string;original?:string}
 id:string; title:string; authors:string[]; kind:Kind; year?:number; publisher?:string;
 source:string; url:string; pdf?:string; open:boolean; language?:string; otherLanguages?:string[]; subjects:string[];
 isbn?:string; doi?:string; identifiers?:string[]; description?:string; cover?:string
}
export type Cursors = Partial<Record<'books'|'papers'|'arxiv'|'pmc'|'title',string>>
export interface SearchInput {
 cursors?:Cursors;
 q:string; kind?:Kind; source?:string; language?:string; yearFrom?:number; yearTo?:number;
 author?:string; publisher?:string; subject?:string; open?:boolean; pdf?:boolean;
 sort?:'relevance'|'newest'|'oldest'|'title'; page?:number; suggest?:boolean
}
export interface Results {
 archive?:{version:string;complete:boolean};
 progress?:{checked:number;total:number}
 scan?:string
 direct?:Array<{feed:'books'|'papers'|'arxiv';fallback:Work[];hasMore:boolean}>; omitIds?:string[];
 items:Work[]; warnings:string[]; more:boolean; sourceTotal?:number; next?:Cursors }
export type Entry = {work:Work; notes:string; status:'Want to read'|'Reading'|'Finished'; savedAt:string; revision?:string}
export interface User {firstName:string;lastName:string;email:string;phone:string;city:string;state:string;country:string;admin:boolean}
export const models = ['Language model','Reasoning model','Embedding model','Multimodal model','Classifier','Other'] as const
export const collections = ['Nonfiction books','Textbooks','Academic papers','Reference works','Mixed collection','Other'] as const
export type Quote = Pick<User,'firstName'|'lastName'|'email'|'phone'> & {company:string;address:string;website:string;ein:string;model:string;tokens:string;works:string;notes:string;id:string;created:string;status:'New'|'Reviewing'|'Closed'}
export type Desk = {user:User|null;entries:Entry[]}
