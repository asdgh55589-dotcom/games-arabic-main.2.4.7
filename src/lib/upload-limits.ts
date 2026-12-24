/**
 * Bounded multipart intake.
 *
 * Owner amendment (rescue of #95): absent Content-Length must NOT
 * hard-reject. Policy:
 * - Content-Length present and over the cap: reject immediately, before
 *   reading or parsing the body (early-reject optimization).
 * - Content-Length absent (chunked) or understated (lying header): read
 *   the body while counting bytes; abort the moment the count exceeds
 *   the cap. The streaming counter is the authoritative limit.
 * Memory is bounded: at most cap + one chunk is ever held, and the read
 * stops as soon as the cap is exceeded instead of draining the body.
 */
export const MULTIPART_OVERHEAD_BYTES = 1024 * 1024

export function contentLengthWithinLimit(
  req: Request,
  maxFileBytes: number,
  overheadBytes: number = MULTIPART_OVERHEAD_BYTES,
): boolean {
  const raw = req.headers.get('content-length')
  if (!raw) return true // absent: streaming counter decides
  const length = Number(raw)
  if (!Number.isFinite(length) || length <= 0) return true
  return length <= maxFileBytes + overheadBytes
}

export type BoundedFormDataResult =
  | { ok: true; formData: FormData; bytesRead: number }
  | { ok: false; reason: 'too-large' | 'parse'; bytesRead: number }

/**
 * Read and parse a multipart body under a hard byte cap.
 * Guard order for callers: auth, rate limit, then this (early
 * Content-Length reject -> bounded streaming read -> multipart parse),
 * then declared MIME, magic bytes, EICAR.
 */
export async function readBoundedFormData(
  req: Request,
  maxFileBytes: number,
  overheadBytes: number = MULTIPART_OVERHEAD_BYTES,
): Promise<BoundedFormDataResult> {
  const cap = maxFileBytes + overheadBytes

  // Early reject: declared length over cap, body never read or parsed.
  const raw = req.headers.get('content-length')
  if (raw) {
    const declared = Number(raw)
    if (Number.isFinite(declared) && declared > cap) {
      return { ok: false, reason: 'too-large', bytesRead: 0 }
    }
  }

  // Authoritative streaming counter (covers absent/understated length).
  const chunks: Uint8Array[] = []
  let bytesRead = 0
  const body = req.body
  if (body) {
    const reader = body.getReader()
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        bytesRead += value.byteLength
        if (bytesRead > cap) {
          await reader.cancel().catch(() => undefined)
          return { ok: false, reason: 'too-large', bytesRead }
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
  }

  // Reconstruct for the parser, preserving Content-Type (including the
  // multipart boundary) byte for byte; drop the now-stale Content-Length.
  const headers = new Headers(req.headers)
  headers.delete('content-length')
  const buffered = Buffer.concat(chunks.map((c) => Buffer.from(c)))
  try {
    const replay = new Request(req.url, { method: 'POST', headers, body: buffered })
    const formData = await replay.formData()
    return { ok: true, formData, bytesRead }
  } catch {
    return { ok: false, reason: 'parse', bytesRead }
  }
}
