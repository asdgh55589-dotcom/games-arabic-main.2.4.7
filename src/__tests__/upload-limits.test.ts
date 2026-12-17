/**
 * S2 Part 2e: pre-parse Content-Length gate for multipart uploads.
 */
import { contentLengthWithinLimit, MULTIPART_OVERHEAD_BYTES } from '@/lib/upload-limits'

function reqWithLength(value?: string): Request {
  const headers = new Headers()
  if (value !== undefined) headers.set('content-length', value)
  return new Request('https://example.com/upload', { method: 'POST', headers })
}

describe('contentLengthWithinLimit', () => {
  const MAX = 5 * 1024 * 1024

  it('allows requests within file cap plus multipart overhead', () => {
    expect(contentLengthWithinLimit(reqWithLength(String(MAX)), MAX)).toBe(true)
    expect(
      contentLengthWithinLimit(reqWithLength(String(MAX + MULTIPART_OVERHEAD_BYTES)), MAX),
    ).toBe(true)
  })

  it('rejects oversized requests before parsing', () => {
    expect(
      contentLengthWithinLimit(reqWithLength(String(MAX + MULTIPART_OVERHEAD_BYTES + 1)), MAX),
    ).toBe(false)
  })

  it('rejects missing or invalid Content-Length (chunked bodies)', () => {
    expect(contentLengthWithinLimit(reqWithLength(), MAX)).toBe(false)
    expect(contentLengthWithinLimit(reqWithLength('abc'), MAX)).toBe(false)
    expect(contentLengthWithinLimit(reqWithLength('0'), MAX)).toBe(false)
  })
})
