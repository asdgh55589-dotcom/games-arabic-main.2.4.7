/**
 * S2 Part 2e + owner amendment: bounded multipart intake.
 * T1 declared over cap -> reject, body never read/parsed.
 * T2 absent Content-Length, small valid image -> success.
 * T3 absent Content-Length, oversized -> reject, bytes <= cap + one chunk.
 * T4 understated Content-Length, oversized -> reject.
 */
import {
  contentLengthWithinLimit,
  MULTIPART_OVERHEAD_BYTES,
  readBoundedFormData,
} from '@/lib/upload-limits'

function reqWithLength(value?: string): Request {
  const headers = new Headers()
  if (value !== undefined) headers.set('content-length', value)
  return new Request('https://example.com/upload', { method: 'POST', headers })
}

describe('contentLengthWithinLimit', () => {
  const MAX = 5 * 1024 * 1024
  it('allows within cap plus overhead', () => {
    expect(contentLengthWithinLimit(reqWithLength(String(MAX)), MAX)).toBe(true)
    expect(
      contentLengthWithinLimit(reqWithLength(String(MAX + MULTIPART_OVERHEAD_BYTES)), MAX),
    ).toBe(true)
  })
  it('rejects declared oversized', () => {
    expect(
      contentLengthWithinLimit(reqWithLength(String(MAX + MULTIPART_OVERHEAD_BYTES + 1)), MAX),
    ).toBe(false)
  })
  it('absent/invalid length defers to streaming counter', () => {
    expect(contentLengthWithinLimit(reqWithLength(), MAX)).toBe(true)
    expect(contentLengthWithinLimit(reqWithLength('abc'), MAX)).toBe(true)
  })
})

const BOUNDARY = '----testboundary1234'
function multipartBody(fileBytes: number): Uint8Array {
  const head = `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`
  const tail = `\r\n--${BOUNDARY}--\r\n`
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const body = new Uint8Array(head.length + fileBytes + tail.length)
  body.set(new TextEncoder().encode(head), 0)
  body.set(png.subarray(0, Math.min(8, fileBytes)), head.length)
  body.set(new TextEncoder().encode(tail), head.length + fileBytes)
  return body
}
function streamReq(body: Uint8Array, chunkSize: number, contentLength?: string) {
  let offset = 0
  let pulled = 0
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (offset >= body.length) {
          controller.close()
          return
        }
        const chunk = body.subarray(offset, offset + chunkSize)
        offset += chunk.length
        pulled += chunk.length
        controller.enqueue(chunk)
      },
    },
    { highWaterMark: 0 },
  )
  const headers = new Headers({ 'content-type': `multipart/form-data; boundary=${BOUNDARY}` })
  if (contentLength !== undefined) headers.set('content-length', contentLength)
  const req = new Request('https://example.com/upload', {
    method: 'POST',
    headers,
    body: stream,
    duplex: 'half',
  } as RequestInit)
  return { req, pulled: () => pulled }
}

describe('readBoundedFormData T1-T4', () => {
  const CAP_FILE = 1024
  const CAP = CAP_FILE + 512 // overhead passed explicitly

  it('T1 declared over cap rejects before reading body', async () => {
    const { req, pulled } = streamReq(multipartBody(100), 64, String(CAP + 1))
    const res = await readBoundedFormData(req, CAP_FILE, 512)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.reason).toBe('too-large')
    expect(res.bytesRead).toBe(0)
    expect(pulled()).toBe(0)
  })

  it('T2 absent Content-Length small valid image succeeds', async () => {
    const { req } = streamReq(multipartBody(100), 64)
    const res = await readBoundedFormData(req, CAP_FILE, 512)
    expect(res.ok).toBe(true)
    if (res.ok) {
      const file = res.formData.get('file') as File
      expect(file.name).toBe('a.png')
      expect(file.size).toBe(100)
    }
  })

  it('T3 absent Content-Length oversized rejects within cap + one chunk', async () => {
    const chunk = 256
    const { req, pulled } = streamReq(multipartBody(100000), chunk)
    const res = await readBoundedFormData(req, CAP_FILE, 512)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.reason).toBe('too-large')
    expect(res.bytesRead).toBeLessThanOrEqual(CAP + chunk)
    expect(pulled()).toBeLessThanOrEqual(CAP + chunk)
  })

  it('T4 understated Content-Length oversized rejects', async () => {
    const { req } = streamReq(multipartBody(100000), 256, '10')
    const res = await readBoundedFormData(req, CAP_FILE, 512)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.reason).toBe('too-large')
    expect(res.bytesRead).toBeLessThanOrEqual(CAP + 256)
  })
})
