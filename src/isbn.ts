export const isbnRE = /^(?:97[89]\d{10}|\d{9}[\dX])$/

export function normalizeIsbn(raw: string) {
  return raw.trim().replace(/^isbn(?:[- ‐‑‒–—−]?1[03])?[\s:]+/i, '')
    .replace(/[\s‐‑‒–—−-]/g, '').toUpperCase()
}

// Use the same terms for indexed queries and in-memory results. Retain literal
// catalog values even when mistyped, but never infer an alias from a bad check
// digit. Only the 978 prefix has a ten-digit counterpart.
export function isbnTerms(value: string, suggest = false): string[] {
  if (!isbnRE.test(value)) return suggest && /^\d{3,12}$/.test(value) ? [value] : []
  if (value.length === 13 && !value.startsWith('978')) return [value]
  const body = value.length === 10 ? value.slice(0, 9) : value.slice(3, 12)
  const long = '978' + body
  let sum10 = 0, sum13 = 0
  for (let n = 0; n < body.length; n++) sum10 += Number(body[n]) * (10 - n)
  for (let n = 0; n < long.length; n++) sum13 += Number(long[n]) * (n % 2 ? 3 : 1)
  const ten = body + '0123456789X'[(11 - sum10 % 11) % 11]
  const thirteen = long + (10 - sum13 % 10) % 10
  if (value === ten) return [ten, thirteen]
  if (value === thirteen) return [thirteen, ten]
  return [value]
}

// Prefer the literal requested number when a publisher lists both. Keep the
// publisher's actual identifier on the result, even for an equivalent search.
export function findIsbn(codes: readonly string[], value: string, suggest = false) {
  const terms = isbnTerms(value, suggest)
  for (const term of terms) if (isbnRE.test(term) && codes.includes(term)) return term
  if (suggest && terms.length) return codes.find(code => isbnRE.test(code) && code.startsWith(value))
}
