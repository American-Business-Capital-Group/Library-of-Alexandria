// Maximum size of a single, unchanged reviewed edition, in decimal bytes.
export const pdfByteLimit = 24_000_000

// A malformed partial request must not turn into a transfer of the full book.
export function byteRange(value:string, size:number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim())
  if (!match || (!match[1] && !match[2])) return
  const first = Number(match[1]), last = Number(match[2])
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return
  const start = match[1] ? first : Math.max(0, size - last)
  const end = match[1] && match[2] ? Math.min(last, size - 1) : size - 1
  if (start <= end && start < size) return {start, end}
}
