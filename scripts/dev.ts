import {mkdirSync,existsSync,writeFileSync,readFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {createServer as vite,preview} from 'vite'
import handler from '../api/desk.js'
import {checkCatalogRoot, localReader} from '../server/local-reader.js'
process.umask(0o077)
checkCatalogRoot()
mkdirSync('.private',{recursive:true,mode:0o700})
if(!existsSync('.private/key'))writeFileSync('.private/key',randomBytes(32).toString('hex'),{flag:'wx'})
process.env.LIBRARY_KEY=readFileSync('.private/key','utf8').trim()
if(existsSync('.private/owner'))process.env.LIBRARY_ADMIN=readFileSync('.private/owner','utf8')
const port=Number(process.env.PORT||4173)
const config={host:'127.0.0.1',port,strictPort:true,cors:false as const}
const plugin={name:'library-api',configureServer:hook,configurePreviewServer:hook}
function hook(s:{middlewares:import('vite').Connect.Server}){
 s.middlewares.use((req,res,next)=>{
  if(req.url?.startsWith('/library/files')){
   void localReader(req).then(({status,headers,body})=>res.writeHead(status,headers).end(body))
   return
  }
  if(req.url?.split('?',1)[0]==='/api/desk')return handler(req,res)
  if(req.url?.startsWith('/api/')){res.writeHead(404).end();return}
  next()
 })
}
if(process.argv.includes('--production')){
 const server=await preview({preview:config,plugins:[plugin]});server.printUrls()
}else{
 const server=await vite({server:{...config,fs:{strict:true,allow:[process.cwd()]}},plugins:[plugin]})
 await server.listen();server.printUrls()
}
