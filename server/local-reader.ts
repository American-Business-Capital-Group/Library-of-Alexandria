import {createHash} from 'node:crypto'
import {constants, existsSync, realpathSync} from 'node:fs'
import {lstat, open} from 'node:fs/promises'
import type {IncomingMessage} from 'node:http'
import {isAbsolute, join, relative, resolve, sep} from 'node:path'
import {session} from './auth.js'
import {editions, invalidateEditions} from './editions.js'

const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; object-src 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
}
const fileLimit = 14_000_000 // Same maximum as the publication endpoint.
type Reply = {status: number; headers: Record<string,string>; body?: Buffer}
const fail = (status:number, headers:Record<string,string> = {}):Reply =>
  ({status, headers: {...privateHeaders, ...headers}})

// Check both the configured path and its physical destination, including
// symlinks that would expose a private directory through public/ or dist/.
export function checkCatalogRoot(base = process.env.OPENALEX_DIRECTORY, project = process.cwd()) {
  if (!base) return
  function check(root:string, path:string) {
    const name = relative(root, path)
    if (isAbsolute(name) || name === '..' || name.startsWith('..' + sep) ||
        name === '.private' || name.startsWith('.private' + sep)) return
    throw Error('OPENALEX_DIRECTORY must be under .private or outside the application directory.')
  }
  check(resolve(project), resolve(base))
  if (existsSync(base)) check(realpathSync(project), realpathSync(base))
}

// Verify a bounded snapshot before sending any part of it, even for HEAD.
// A file replacement between verification and the response cannot change it.
async function verifiedPdf(path:string, hash:string, bytes:number) {
  if (bytes > fileLimit || !(await lstat(path)).isFile()) throw Error('Unavailable PDF')
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size !== bytes) throw Error('Wrong PDF size')
    const data = Buffer.alloc(bytes)
    for (let offset = 0; offset < bytes;) {
      const {bytesRead} = await file.read(data, offset, bytes - offset, offset)
      if (!bytesRead) throw Error('Short PDF')
      offset += bytesRead
    }
    if (data.subarray(0,5).toString() !== '%PDF-' || !data.subarray(-65536).includes('%%EOF') ||
        createHash('sha256').update(data).digest('hex') !== hash) throw Error('Invalid PDF')
    return data
  } finally {
    await file.close()
  }
}

function byteRange(value:string, size:number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim())
  if (!match || (!match[1] && !match[2])) return
  const first = Number(match[1]), last = Number(match[2])
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return
  const start = match[1] ? first : Math.max(0, size - last)
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1
  if (start <= end && start < size) return {start, end}
}

export async function localReader(req:Pick<IncomingMessage,'url'|'method'|'headers'>):Promise<Reply> {
  const {host, origin, cookie, range} = req.headers
  const site = req.headers['sec-fetch-site']
  if (!host || !/^(localhost|127\.0\.0\.1):\d+$/.test(host) ||
      (origin && origin !== 'http://' + host) ||
      (site && site !== 'none' && site !== 'same-origin')) return fail(403)
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, {Allow: 'GET, HEAD'})
  const hash = /^\/library\/files\/([a-f0-9]{64})\.pdf$/.exec(req.url || '')?.[1]
  if (!hash) return fail(404)
  try {
    const token = cookie?.split(/;\s*/).find(s => s.startsWith('desk='))?.slice(5)
    if (!token || !await session(token)) return fail(401)
    const base = process.env.OPENALEX_DIRECTORY
    if (!base) return fail(404)
    checkCatalogRoot(base)
    const dir = join(base, 'fulltext')
    if (!(await lstat(dir)).isDirectory() || !(await lstat(join(dir, 'catalog.json'))).isFile()) return fail(503)
    // Local manifests can be replaced between requests. Honor removals
    // immediately, including publication holds enforced by editions().
    invalidateEditions()
    const record = Array.from((await editions()).values()).find(w => w.copy?.sha256 === hash)
    if (!record?.copy) return fail(404)
    const data = await verifiedPdf(join(dir, hash + '.pdf'), hash, record.copy.bytes)
    const size = data.length, etag = '"' + hash + '"'
    const headers:Record<string,string> = {...privateHeaders, 'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="Alexandria-' + hash.slice(0,16) + '.pdf"',
      'Content-Length': String(size), 'Accept-Ranges': 'bytes', ETag: etag}
    if (req.method === 'HEAD') return {status:200, headers}
    const validator = req.headers['if-range']
    if (range !== undefined && (!validator || validator === etag)) {
      const part = byteRange(range, size)
      if (!part) return fail(416, {'Content-Range': 'bytes */' + size})
      const {start, end} = part
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
      headers['Content-Length'] = String(end - start + 1)
      return {status:206, headers, body:data.subarray(start, end + 1)}
    }
    return {status:200, headers, body:data}
  } catch {
    // Avoid logging or returning local paths, manifest content or session data.
    return fail(503)
  }
}
