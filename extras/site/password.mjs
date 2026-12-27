// The hosted runtime caps each PBKDF2 call at 100,000 iterations.
// Six sequential stages have distinct salts. This format is specific to
// this adapter and is not interchangeable with a single invocation.
import { pbkdf2, randomBytes } from 'node:crypto'
import { promisify } from 'node:util'
const stage = promisify(pbkdf2)
export async function derive(password, salt) {
  let value = password
  for (let round = 0; round < 6; round++) {
    value = await stage(value, salt + ':v1:' + round, 100_000, round === 5 ? 64 : 32, 'sha256')
  }
  return value
}
export async function hash(password) {
  const salt = randomBytes(32).toString('hex')
  return salt + '.' + (await derive(password, salt)).toString('hex')
}
