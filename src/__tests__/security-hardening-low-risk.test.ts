/**
 * S2 Part 1 (security/hardening-low-risk) unit tests:
 * JSON-LD serialization, sanitizeUrl protocol-relative rejection,
 * analytics ID validation.
 */
import { isValidClarityId, isValidGaMeasurementId } from '@/lib/analytics-ids'
import { sanitizeUrl } from '@/lib/sanitize'
import { serializeJsonLd } from '@/lib/seo/structured-data'

describe('serializeJsonLd', () => {
  it('cannot break out of the script tag', () => {
    const out = serializeJsonLd({ name: '</script><script>x</script>' })
    expect(out).not.toContain('</script>')
    expect(out).not.toContain('<script>')
    expect(out).not.toContain('<')
    expect(out).not.toContain('>')
  })

  it('escapes &, U+2028 and U+2029 and stays valid JSON', () => {
    const value = { name: 'a & b\u2028c\u2029d' }
    const out = serializeJsonLd(value)
    expect(out).not.toContain('&')
    expect(out).not.toContain('\u2028')
    expect(out).not.toContain('\u2029')
    expect(JSON.parse(out)).toEqual(value)
  })
})

describe('sanitizeUrl protocol-relative rejection', () => {
  it('rejects //host and /\\host prefixes', () => {
    expect(sanitizeUrl('//evil.example/path')).toBeNull()
    expect(sanitizeUrl('/\\evil.example/path')).toBeNull()
    expect(sanitizeUrl('\\\\evil.example/path')).toBeNull()
    expect(sanitizeUrl('  //evil.example')).toBeNull()
  })

  it('still allows relative and safe-scheme URLs', () => {
    expect(sanitizeUrl('/mod/some-slug')).toBe('/mod/some-slug')
    expect(sanitizeUrl('https://example.com/x')).toBe('https://example.com/x')
    expect(sanitizeUrl('#section')).toBe('#section')
  })

  it('still blocks javascript: and data:', () => {
    expect(sanitizeUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeUrl('data:text/html;base64,x')).toBeNull()
  })
})

describe('analytics ID validation', () => {
  it('accepts well-formed Clarity and GA4 IDs', () => {
    expect(isValidClarityId('abc123XYZ')).toBe(true)
    expect(isValidGaMeasurementId('G-ABC123XYZ0')).toBe(true)
  })

  it('rejects injection-shaped IDs', () => {
    expect(isValidClarityId('x";alert(1);//')).toBe(false)
    expect(isValidClarityId('')).toBe(false)
    expect(isValidClarityId(undefined)).toBe(false)
    expect(isValidGaMeasurementId("G-X';alert(1);//")).toBe(false)
    expect(isValidGaMeasurementId('UA-123456-1')).toBe(false)
    expect(isValidGaMeasurementId(null)).toBe(false)
  })
})
