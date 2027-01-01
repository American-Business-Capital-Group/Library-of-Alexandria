import {existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {defineConfig, type Connect} from 'vite'
import react from '@vitejs/plugin-react'
import {clientBuild} from './scripts/client-build.ts'

// Restrict HTML fallbacks to application pages. Missing media must remain a 404.
function pages(middlewares:Connect.Server,assetDir:string){
  middlewares.use((req,res,next)=>{
    if((req.method==='GET'||req.method==='HEAD') && req.url){
      req.url=req.url.replace(/^\/(?:sign-in|create-account|library|about|download)\/?(?=\?|$)/,'/index.html')
      const download=/^\/downloads\/(The-Library-of-Alexandria-(?:Mac|Windows)\.zip)(?=\?|$)/.exec(req.url)
      if(download && existsSync(resolve(assetDir,'downloads',download[1]))){
        res.setHeader('Content-Type','application/zip')
        res.setHeader('Content-Disposition','attachment; filename="'+download[1]+'"')
      }
    }
    next()
  })
}
export default defineConfig({
  appType:'mpa',
  build:clientBuild,
  plugins:[react(),{
    name:'library-pages',
    configureServer({middlewares,config}){pages(middlewares,config.publicDir)},
    configurePreviewServer({middlewares,config}){pages(middlewares,resolve(config.root,config.build.outDir))},
  }],
  server:{fs:{deny:['**/.private/**','**/.env*','**/*.sqlite*','**/.git/**','**/.vercel/**','**/*.pem',
    '**/*.key','**/*.pt','**/*.pth','**/*.ckpt','**/*.safetensors','**/*.gguf','**/*.zim','**/model/MedlinePlus-Pilot/**']}}
})
