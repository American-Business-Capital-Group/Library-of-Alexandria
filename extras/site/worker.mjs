import { Buffer } from 'node:buffer'
import { desk } from '../../server/desk.ts'
import {acquisitions} from './acquisitions.mjs'
import {reader} from './reader.mjs'
import { withBindings } from './store.mjs'
import { assets, headers } from 'site-assets'

function reply(body, status, extra) {
  return new Response(body, { status, headers: { ...headers, ...extra } })
}

function rangedAsset(request, name, mime, data, etag) {
  const download = mime === 'application/zip'
  const size = Buffer.byteLength(data, 'base64')
  const common = {
    'Accept-Ranges': 'bytes', 'Content-Type': mime,
    'Cache-Control': download ? 'public, no-cache' : 'public, max-age=3600', ETag: etag,
  }
  if (download) common['Content-Disposition'] = 'attachment; filename="' + name.split('/').pop() + '"'
  if (request.headers.get('if-none-match') === etag) return reply(null, 304, common)
  const full = { ...common, 'Content-Length': String(size) }
  if (request.method === 'HEAD') return reply(null, 200, full)
  const validator = request.headers.get('if-range')
  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('range') || '')
  // Send the full representation for unsupported multi-ranges and stale validators.
  if (!range || (!range[1] && !range[2]) || (validator && validator !== etag)) {
    return reply(Buffer.from(data, 'base64'), 200, full)
  }
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]))
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start > end || start >= size) {
    return reply(null, 416, { ...common, 'Content-Range': 'bytes */' + size, 'Cache-Control': 'no-store' })
  }
  // Decode only the base64 groups overlapping the requested interval.
  const first = Math.floor(start / 3)
  const bytes = Buffer.from(data.slice(first * 4, Math.ceil((end + 1) / 3) * 4), 'base64')
  return reply(bytes.subarray(start % 3, start % 3 + end - start + 1), 206, {
    ...common, 'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
    'Content-Length': String(end - start + 1),
  })
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    const pdf=/^\/library\/files\/([a-f0-9]{64})\.pdf$/.exec(path)
    if(pdf) return withBindings(env,()=>reader(request,pdf[1]))
    if (path === '/api/acquisitions') return withBindings(env,()=>acquisitions(request,env))
    if (path === '/api/desk') {
      if (Number(request.headers.get('content-length')) > 320000) {
        return Response.json({ error: 'Please shorten your submission.' }, { status: 413 })
      }
      if (!env.DB || !env.LIBRARY_ADMIN || !(env.LIBRARY_KEY?.length >= 40)) {
        return Response.json({ error: 'The library service is not configured.' },
          { status: 503, headers: { 'Cache-Control': 'no-store' } })
      }
      const source = request.headers.get('cf-connecting-ip') ||
        request.headers.get('oai-authenticated-user-id') || 'unknown'
      const result = await withBindings(env, () => desk(request, source))
      for (const [name, value] of Object.entries(headers)) result.headers.set(name, value)
      return result
    }

    if (!['GET','HEAD'].includes(request.method)) return reply(null, 405, { Allow: 'GET, HEAD' })
    const name = path === '/' || /^\/(sign-in|create-account|library|about|download)\/?$/.test(path) ? '/index.html' : path
    // A different release may serve the HTML and the very next asset
    // request. Never let a temporary miss outlive the rollout in a cache.
    if (!Object.hasOwn(assets, name)) return reply('Not found', 404, {'Cache-Control':'no-store'})
    const [mime, data, etag] = assets[name]
    if (mime === 'video/mp4' || mime === 'application/zip') return rangedAsset(request, name, mime, data, etag)
    const body = mime.includes('charset=utf-8') ? data : Buffer.from(data, 'base64')
    return reply(request.method === 'HEAD' ? null : body, 200, {
      'Content-Type': mime,
      'Cache-Control': name.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'private, no-cache',
    })
  },
}
