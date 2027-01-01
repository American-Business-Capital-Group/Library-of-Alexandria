import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve, dirname, extname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { build as bundle } from 'esbuild'
import { build as vite } from 'vite'
import react from '@vitejs/plugin-react'
import {clientBuild} from '../../scripts/client-build.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const readJSON = async path => JSON.parse(await readFile(path, 'utf8'))
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.zip': 'application/zip',
  '.svg': 'image/svg+xml',
}
async function clientAssets() {
  const assets = {}
  function add(name, bytes) {
    const mime = types[extname(name)]
    if (!mime) throw new Error('Unexpected asset type for ' + name)
    assets['/' + name] = [mime, Buffer.from(bytes).toString(mime.includes('charset=utf-8') ? 'utf8' : 'base64')]
    if (mime === 'video/mp4' || mime === 'application/zip') {
      assets['/' + name].push('"' + createHash('sha256').update(bytes).digest('hex') + '"')
    }
  }
  const result = await vite({
    root, configFile: false, plugins: [react()], envDir: false,
    build: { ...clientBuild, write: false, copyPublicDir: false, sourcemap: false },
  })
  for (const output of result.output) {
    add(output.fileName, output.type === 'chunk' ? output.code : output.source)
  }
  // Only the named public assets and compiled Vite output can enter the Worker.
  for (const file of ['app.webmanifest', 'badge.png', 'reading-room.jpg']) {
    add(file, await readFile(resolve(root, 'public', file)))
  }
  for (const file of [
    'alexandria.jpg', 'alexandria.mp4',
    'downloads/The-Library-of-Alexandria-Mac.zip',
    'downloads/The-Library-of-Alexandria-Windows.zip',
  ]) {
    const source = resolve(root, 'public', file)
    if (existsSync(source)) add(file, await readFile(source))
  }
  if (!assets['/index.html']) throw new Error('Missing Vite entrypoint')
  return assets
}

export async function bundleWorker(assets) {
  const config = await readJSON(resolve(root, 'vercel.json'))
  const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }) => [key, value]))
  const result = await bundle({
    absWorkingDir: root,
    entryPoints: [resolve(here, 'worker.mjs')],
    bundle: true, write: false, minify: true, charset: 'utf8', target: 'es2022',
    format: 'esm', platform: 'neutral', external: ['node:*'],
    mainFields: ['module', 'main'],
    plugins: [{
      name: 'private-d1',
      setup(build) {
        build.onResolve({ filter: /^site-assets$/ }, () => ({ path: 'site-assets', namespace: 'embedded' }))
        build.onLoad({ filter: /.*/, namespace: 'embedded' }, () => ({
          contents: 'export const assets=' + JSON.stringify(assets) + ';export const headers=' + JSON.stringify(headers),
        }))
        build.onResolve({ filter: /^\.\/catalog-db\.js$/ }, () => ({path:resolve(here,'catalog-db.mjs')}))
        build.onResolve({ filter: /^\.\/store\.js$/ }, args => {
          if (args.resolveDir === resolve(root, 'server')) return { path: resolve(here, 'store.mjs') }
        })
        build.onLoad({ filter: /\/server\/(auth|desk)\.ts$/ }, async ({ path }) => {
          let contents = await readFile(path, 'utf8')
          if (path === resolve(root, 'server/auth.ts')) {
            // Retain the source account/session implementation. Fail closed if
            // the password or environment adapter no longer matches that source.
            const derivation = /^const derive=.*scrypt\(.*$/m
            if (!derivation.test(contents) || !contents.includes('process.env.LIBRARY_ADMIN')) {
              throw new Error('Review the Worker adapter for the changed account implementation.')
            }
            contents = contents
              .replace(derivation, "import {derive} from '../extras/site/password.mjs'")
              .replace('process.env.LIBRARY_ADMIN', 'bindings().LIBRARY_ADMIN')
              .replace('process.env.VERCEL', 'true')
            contents = "import {bindings} from '../extras/site/store.mjs'\n" + contents
          }
          return { contents: "import {Buffer} from 'node:buffer'\n" + contents, loader: 'ts' }
        })
      },
    }],
  })
  return result.outputFiles[0].contents
}

async function generate() {
  const local = process.argv[2] === '--check'
  if (process.argv.length > (local ? 3 : 2)) throw new Error('Usage: node extras/site/build.mjs [--check]')
  const checkout = local ? resolve(here, '.check') : root
  const manifestPath = resolve(checkout, '.openai/hosting.json')
  const migrationPath = resolve(checkout, 'drizzle/0000.sql')
  const dist = resolve(checkout, 'dist')
  const template = await readJSON(resolve(here, '.openai/hosting.json'))
  const prior = existsSync(manifestPath) ? await readJSON(manifestPath) : {}
  if (!local && !prior.project_id) throw new Error('Run in the dedicated registered Sites checkout, or use --check.')
  if ('static' in prior || (prior.d1 && prior.d1 !== template.d1) || (prior.r2 && prior.r2 !== template.r2)) {
    throw new Error('Expected a Worker checkout with DB and optional BOOKS bindings.')
  }
  const manifest = JSON.stringify({ ...prior, ...template }, null, 2) + '\n'
  const migration = await readFile(resolve(here, 'drizzle/0000.sql'), 'utf8')
  if (existsSync(migrationPath) && (await readFile(migrationPath,'utf8')) !== migration) {
    throw new Error('Existing migration differs. Preserve migration history.')
  }
  if (existsSync(dist) && !existsSync(resolve(dist, 'server/index.js'))) {
    throw new Error('An unrelated dist directory exists. Use a clean Sites checkout.')
  }
  const worker = await bundleWorker(await clientAssets())
  const module = await import('data:text/javascript;base64,' + Buffer.from(worker).toString('base64'))
  if (typeof module.default?.fetch !== 'function') throw new Error('Invalid Worker entrypoint')
  const entry = resolve(dist, 'server/index.js')
  for (const directory of [dirname(manifestPath), dirname(migrationPath), dirname(entry), resolve(dist, '.openai')]) {
    await mkdir(directory, { recursive: true })
  }
  await writeFile(manifestPath, manifest)
  if (!existsSync(migrationPath)) await writeFile(migrationPath, migration, { flag:'wx' })
  const second = resolve(checkout,'drizzle/0001.sql')
  const schema = await readFile(resolve(here,'drizzle/0001.sql'),'utf8')
  if(!existsSync(second)) await writeFile(second,schema,{flag:'wx'})
  else if(await readFile(second,'utf8')!==schema) throw new Error('Catalog migration differs from original')
  await writeFile(resolve(dist, '.openai/hosting.json'), manifest)
  await writeFile(entry, worker)
  console.log('Worker compiled with embedded Vite assets (' + gzipSync(worker).byteLength + ' bytes gzipped).')
  console.log('D1 migration and hosting manifest staged for the Sites source helper.')
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await generate()
