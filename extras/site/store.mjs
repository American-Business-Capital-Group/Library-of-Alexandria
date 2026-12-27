import { AsyncLocalStorage } from 'node:async_hooks'
import { Buffer } from 'node:buffer'
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

// Each asynchronous request sees only its own runtime bindings.
const context = new AsyncLocalStorage()
export const withBindings = (env, run) => context.run(env, run)
export function bindings() {
  const env = context.getStore()
  if (!env?.DB || !env.LIBRARY_ADMIN || !(env.LIBRARY_KEY?.length >= 40)) {
    throw new Error('Missing private bindings')
  }
  return env
}
export class Conflict extends Error {}

const key = purpose => createHmac('sha256', bindings().LIBRARY_KEY).update(purpose).digest()
export const opaque = input => createHmac('sha256', key('ids-v1')).update(input).digest('hex')

function encrypt(id, value) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key('records-v1'), nonce)
  cipher.setAAD(Buffer.from(id))
  const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(value))), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64')
}

function decrypt(id, body) {
  const encoded = Buffer.from(body, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key('records-v1'), encoded.subarray(0,12))
  decipher.setAAD(Buffer.from(id))
  decipher.setAuthTag(encoded.subarray(12,28))
  return JSON.parse(Buffer.concat([decipher.update(encoded.subarray(28)), decipher.final()]).toString())
}

export async function read(id) {
  const { results } = await bindings().DB.prepare(
    'SELECT r.version, p.body FROM library_records r JOIN library_parts p ON p.id=r.id ' +
    'WHERE r.id=? AND (r.expires IS NULL OR r.expires>?) ORDER BY p.part'
  ).bind(id, Date.now()).all()
  if (!results.length) return undefined
  return { version: results[0].version, value: decrypt(id, results.map(row => row.body).join('')) }
}

export async function write(id, value, version, ttlDays) {
  const { DB } = bindings()
  const now = Date.now()
  const expires = ttlDays ? now + ttlDays * 86400000 : null
  const next = randomBytes(16).toString('hex')
  const body = encrypt(id, value)
  // D1 batches run transactionally. Every part mutation is conditional on the
  // version written in step one so a lost update cannot replace even one part.
  const changes = [
    version
      ? DB.prepare('UPDATE library_records SET version=?, expires=? WHERE id=? AND version=?')
          .bind(next, expires, id, version)
      : DB.prepare('INSERT INTO library_records (id,version,expires) VALUES (?,?,?) ' +
          'ON CONFLICT(id) DO UPDATE SET version=excluded.version, expires=excluded.expires ' +
          'WHERE library_records.expires<=?').bind(id, next, expires, now),
    DB.prepare('DELETE FROM library_parts WHERE id=? AND EXISTS ' +
      '(SELECT 1 FROM library_records WHERE id=? AND version=?)').bind(id, id, next),
  ]
  // A full bookshelf can exceed D1's 2 MB row limit after encryption.
  const size = 750000
  for (let offset=0; offset<body.length; offset+=size) {
    changes.push(DB.prepare('INSERT INTO library_parts (id,part,body) ' +
      'SELECT id,?,? FROM library_records WHERE id=? AND version=?')
      .bind(offset / size, body.slice(offset, offset + size), id, next))
  }
  if (ttlDays) {
    changes.push(DB.prepare('DELETE FROM library_records WHERE id IN ' +
      '(SELECT id FROM library_records WHERE expires<=? LIMIT 32)').bind(now))
  }
  const [first] = await DB.batch(changes)
  if (!first.meta.changes) throw new Conflict()
}

export async function quoteKeys(cursor = '') {
  const { results } = await bindings().DB.prepare(
    "SELECT id FROM library_records WHERE id LIKE 'quotes/%' AND id>? ORDER BY id LIMIT 26"
  ).bind(cursor).all()
  const paths = results.slice(0,25).map(row => row.id)
  return { paths, cursor: results.length > 25 ? paths.at(-1) : undefined }
}
