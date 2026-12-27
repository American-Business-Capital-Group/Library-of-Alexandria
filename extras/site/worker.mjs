import { Buffer } from 'node:buffer'
import { desk } from '../../server/desk.ts'
import { withBindings } from './store.mjs'
import { assets, headers } from 'site-assets'

function reply(body, status, extra) {
  return new Response(body, { status, headers: { ...headers, ...extra } })
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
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
    const name = path === '/' ? '/index.html' : path
    if (!Object.hasOwn(assets, name)) return reply('Not found', 404)
    const [mime, data] = assets[name]
    const body = mime.includes('charset=utf-8') ? data : Buffer.from(data, 'base64')
    return reply(request.method === 'HEAD' ? null : body, 200, {
      'Content-Type': mime,
      'Cache-Control': name.startsWith('/assets/') ? 'private, max-age=31536000, immutable' : 'private, no-cache',
    })
  },
}
