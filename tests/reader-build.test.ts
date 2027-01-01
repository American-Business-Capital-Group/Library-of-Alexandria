import assert from 'node:assert/strict'
import test from 'node:test'
import {build} from 'vite'

// An open tab can request its first PDF hours after the main script loaded.
// A release replaces all assets at once. Exercise two real bundles in memory.
async function release(revision:string){
  const result=await build({
    logLevel:'error',envDir:false,
    plugins:[{
      name:'test-shell-revision',
      transform(code,id){
        if(id.endsWith('/src/main.tsx'))return code+'\ndocument.title+='+JSON.stringify(revision)
      }
    }],
    build:{write:false,copyPublicDir:false},
  })
  assert(!Array.isArray(result) && 'output' in result)
  const main=result.output.find(file=>file.type==='chunk' && file.isEntry)
  assert(main && main.type==='chunk' && main.code.includes(revision))
  const engine=result.output.find(file=>file.type==='chunk' && file.name==='pdfEngine')
  assert(engine && engine.type==='chunk' && main.dynamicImports.includes(engine.fileName))
  const worker=result.output.find(file=>file.fileName.startsWith('assets/pdf.worker-'))
  assert(worker && engine.code.includes(worker.fileName))
  return {main:main.fileName,engine,worker:worker.fileName}
}

test('a shell-only release preserves the lazy reader, its imports and its PDF worker',async()=>{
  const before=await release('test release one')
  const after=await release('test release two')
  assert.notEqual(before.main,after.main)
  assert(!before.engine.imports.includes(before.main),'Lazy reader depends on a retired entry script')
  assert.equal(before.engine.fileName,after.engine.fileName)
  assert.deepEqual(before.engine.imports,after.engine.imports)
  assert.equal(before.worker,after.worker)
  assert(before.engine.code===after.engine.code)
})
