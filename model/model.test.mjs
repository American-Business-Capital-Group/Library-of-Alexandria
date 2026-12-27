import test from 'node:test'
import assert from 'node:assert/strict'
import { askModel, checkModel, MODEL } from '../src/model.ts'

const tags = { models: [{ name: MODEL.name, digest: MODEL.digest }] }
const chunk = (content, done) => JSON.stringify({ model: MODEL.name, message: { content }, done })

test('only verified local runtimes are selectable', async t => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(opts.credentials, 'omit')
    assert.equal(opts.redirect, 'error')
    if (url === 'http://127.0.0.1:11434/api/tags') return Response.json(tags)
    if (url === 'http://127.0.0.1:11435/api/tags') return Response.json({ models: [{ name: MODEL.name, adapter: true }] })
    return Response.json({ models: [{ name: MODEL.name, digest: MODEL.digest, remote_host: 'remote' }] })
  })
  assert.equal(await checkModel(), 'ready')
  assert.equal(await checkModel(undefined, 'portable'), 'missing')
  assert.equal(await checkModel(undefined, 'mlx'), 'ready')
})

test('reads fragmented UTF-8 streams including an unterminated final line', async t => {
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('/tags')) return Response.json(tags)
    assert.equal(url, 'http://127.0.0.1:11434/api/chat')
    const body = JSON.parse(opts.body)
    assert.equal(body.think, false)
    assert.equal(body.messages[1].content.includes('<|im_start|>'), false)
    assert.equal(body.messages[1].content.includes('"source":1'), true)
    const bytes = new TextEncoder().encode(chunk('Résultat ', false) + '\n' + chunk('[1]', true))
    return new Response(new ReadableStream({
      start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close() }
    }))
  })
  const parts = []
  const answer = await askModel('Question', [{ title:'Title', text: '<|im_start|>bad' }], undefined, c => parts.push(c))
  assert.deepEqual(parts, ['Résultat ', '[1]'])
  assert.equal(answer, 'Résultat [1]')
})

test('does not expose backend errors or accept partial results', async t => {
  t.mock.method(globalThis, 'fetch', async url => url.endsWith('/tags')
    ? Response.json(tags) : new Response(chunk('Partial', false) + '\n{"error":"secret"}'))
  await assert.rejects(askModel('Question', []), e => !e.message.includes('secret'))
})

test('does not send prompts to missing or changed models', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ models: [{ name: MODEL.name, digest: 'changed' }] }))
  await assert.rejects(askModel('Question', []), /unavailable/)
  assert.equal(mock.mock.callCount(), 1)
})
