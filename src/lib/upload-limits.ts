/**
 * Pre-parse multipart size gate: reject by Content-Length BEFORE
 * req.formData() buffers the whole body in memory. A missing or invalid
 * Content-Length (e.g. chunked encoding) is rejected, since the size
 * cannot be bounded before parsing.
 */
export const MULTIPART_OVERHEAD_BYTES = 1024 * 1024

export function contentLengthWithinLimit(
  req: Request,
  maxFileBytes: number,
  overheadBytes: number = MULTIPART_OVERHEAD_BYTES,
): boolean {
  const raw = req.headers.get('content-length')
  if (!raw) return false
  const length = Number(raw)
  if (!Number.isFinite(length) || length <= 0) return false
  return length <= maxFileBytes + overheadBytes
}
