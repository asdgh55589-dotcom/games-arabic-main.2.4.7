import {
  ALLOWED_UPLOAD_TYPES,
  canonicalUploadMime,
  INVALID_UPLOAD_TYPE_MESSAGE,
  resolveUploadRule,
  scanUploadForViruses,
  UPLOAD_HEAD_BYTES,
  validateUploadContent,
  validateUploadMeta,
} from '@/lib/upload-validation'

function head(bytes: number[], size = 64): Buffer {
  const buf = Buffer.alloc(Math.max(size, bytes.length))
  Buffer.from(bytes).copy(buf)
  return buf
}

function asciiHead(text: string, offset = 0, size = 64): Buffer {
  const buf = Buffer.alloc(Math.max(size, offset + text.length))
  buf.write(text, offset, 'ascii')
  return buf
}

const MAGIC: Record<string, Buffer> = {
  zip: head([0x50, 0x4b, 0x03, 0x04]),
  rar: Buffer.concat([Buffer.from('Rar!', 'ascii'), Buffer.from([0x1a, 0x07, 0x01, 0x00])]),
  '7z': head([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]),
  tar: asciiHead('ustar', 257, 512),
  gzip: head([0x1f, 0x8b, 0x08]),
  bzip2: asciiHead('BZh9'),
  xz: head([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]),
  iso: asciiHead('CD001', 32769, 40000),
  pdf: asciiHead('%PDF-1.7'),
  jpeg: head([0xff, 0xd8, 0xff, 0xe0]),
  png: head([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  webp: Buffer.concat([asciiHead('RIFF', 0, 12), Buffer.alloc(0)]),
  gif: asciiHead('GIF89a'),
}
// WebP needs the WEBP tag at offset 8.
MAGIC.webp.write('WEBP', 8, 'ascii')

describe('validateUploadMeta / resolveUploadRule', () => {
  it('accepts every allowlisted type by MIME and extension', () => {
    for (const rule of ALLOWED_UPLOAD_TYPES) {
      const result = validateUploadMeta(rule.mimes[0], `file.${rule.extensions[0]}`)
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.rule.id).toBe(rule.id)
        expect(result.mime).toBe(rule.mimes[0])
      }
    }
  })

  it('infers the rule from the extension for empty or octet-stream MIME', () => {
    for (const mime of ['', 'application/octet-stream']) {
      const result = validateUploadMeta(mime, 'archive.zip')
      expect(result.ok).toBe(true)
      if (result.ok) expect(result.mime).toBe('application/zip')
    }
  })

  it('normalizes MIME case and parameters and filename case', () => {
    const result = validateUploadMeta('IMAGE/PNG; charset=binary', 'Photo.PNG')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.mime).toBe('image/png')
  })

  it('rejects MIME/extension mismatches', () => {
    expect(validateUploadMeta('image/png', 'photo.jpg').ok).toBe(false)
    expect(validateUploadMeta('application/zip', 'archive.rar').ok).toBe(false)
    expect(validateUploadMeta('text/html', 'page.zip').ok).toBe(false)
  })

  it('rejects disallowed types and missing or trailing extensions', () => {
    for (const name of ['evil.exe', 'page.html', 'image.svg', 'noext', 'trailing.', '.zip']) {
      const result = validateUploadMeta('application/octet-stream', name)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toBe(INVALID_UPLOAD_TYPE_MESSAGE)
    }
    expect(resolveUploadRule('application/zip', 'archive.zip.exe')).toBeNull()
  })

  it('accepts alternate extensions for the same rule', () => {
    expect(resolveUploadRule('application/gzip', 'backup.tgz')?.id).toBe('gzip')
    expect(resolveUploadRule('image/jpeg', 'photo.jpeg')?.id).toBe('jpeg')
    expect(resolveUploadRule('application/x-bzip2', 'backup.tbz2')?.id).toBe('bzip2')
  })

  it('canonicalUploadMime keeps an allowed declared MIME and replaces generic ones', () => {
    const zip = resolveUploadRule('application/zip', 'a.zip')
    expect(zip).not.toBeNull()
    if (!zip) return
    expect(canonicalUploadMime(zip, 'application/x-zip-compressed')).toBe(
      'application/x-zip-compressed',
    )
    expect(canonicalUploadMime(zip, 'application/octet-stream')).toBe('application/zip')
    expect(canonicalUploadMime(zip, '')).toBe('application/zip')
  })
})

describe('validateUploadContent (magic bytes)', () => {
  it('accepts the correct signature for every allowlisted type', () => {
    for (const rule of ALLOWED_UPLOAD_TYPES) {
      expect(MAGIC[rule.id]).toBeDefined()
      expect(validateUploadContent(MAGIC[rule.id], rule)).toBe(true)
    }
  })

  it('rejects content that does not match the declared type', () => {
    const png = resolveUploadRule('image/png', 'a.png')
    const zip = resolveUploadRule('application/zip', 'a.zip')
    expect(png).not.toBeNull()
    expect(zip).not.toBeNull()
    if (!png || !zip) return
    // A ZIP renamed to .png and a PNG renamed to .zip both fail gate 2.
    expect(validateUploadContent(MAGIC.zip, png)).toBe(false)
    expect(validateUploadContent(MAGIC.png, zip)).toBe(false)
    expect(validateUploadContent(asciiHead('<html>'), png)).toBe(false)
    expect(validateUploadContent(Buffer.alloc(0), zip)).toBe(false)
  })

  it('rejects truncated signatures', () => {
    const png = resolveUploadRule('image/png', 'a.png')
    const tar = resolveUploadRule('application/x-tar', 'a.tar')
    const iso = resolveUploadRule('application/x-iso9660-image', 'a.iso')
    if (!png || !tar || !iso) throw new Error('rules missing')
    expect(validateUploadContent(Buffer.from([0x89, 0x50]), png)).toBe(false)
    expect(validateUploadContent(asciiHead('ustar', 257, 260), tar)).toBe(true)
    expect(validateUploadContent(Buffer.alloc(300), tar)).toBe(false)
    expect(validateUploadContent(Buffer.alloc(1024), iso)).toBe(false)
  })

  it('accepts empty and spanned ZIP signatures and both GIF versions', () => {
    const zip = resolveUploadRule('application/zip', 'a.zip')
    const gif = resolveUploadRule('image/gif', 'a.gif')
    if (!zip || !gif) throw new Error('rules missing')
    expect(validateUploadContent(head([0x50, 0x4b, 0x05, 0x06]), zip)).toBe(true)
    expect(validateUploadContent(head([0x50, 0x4b, 0x07, 0x08]), zip)).toBe(true)
    expect(validateUploadContent(asciiHead('GIF87a'), gif)).toBe(true)
    expect(validateUploadContent(asciiHead('GIF00a'), gif)).toBe(false)
  })

  it('requires the WEBP tag, not just a RIFF container', () => {
    const webp = resolveUploadRule('image/webp', 'a.webp')
    if (!webp) throw new Error('rule missing')
    const wave = asciiHead('RIFF', 0, 12)
    wave.write('WAVE', 8, 'ascii')
    expect(validateUploadContent(wave, webp)).toBe(false)
  })

  it('exposes a head size covering the ISO signature offset', () => {
    expect(UPLOAD_HEAD_BYTES).toBe(64 * 1024)
    expect(UPLOAD_HEAD_BYTES).toBeGreaterThan(36865 + 5)
  })
})

describe('scanUploadForViruses placeholder', () => {
  it('reports clean but explicitly not scanned', async () => {
    await expect(
      scanUploadForViruses({ head: MAGIC.zip, filename: 'a.zip', mime: 'application/zip' }),
    ).resolves.toEqual({ clean: true, scanned: false })
  })

  it('rejects the EICAR anti-malware test signature in head bytes', async () => {
    const eicar = Buffer.from(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
    )
    await expect(
      scanUploadForViruses({ head: eicar, filename: 'eicar.zip', mime: 'application/zip' }),
    ).resolves.toEqual({ clean: false, scanned: false })
  })
})
