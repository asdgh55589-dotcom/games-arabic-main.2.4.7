/**
 * S2 Part 2a: SSRF guard for /api/fetch-url-meta.
 */
import { assertPublicHttpUrl, isBlockedIp } from '@/lib/ssrf-guard'

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]
const privateLookup = async () => [{ address: '10.0.0.5', family: 4 }]

describe('isBlockedIp', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ])('blocks %s', (ip) => {
    expect(isBlockedIp(ip)).toBe(true)
  })

  it.each(['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:2800:220:1:248:1893:25c8:1946'])(
    'allows public %s',
    (ip) => {
      expect(isBlockedIp(ip)).toBe(false)
    },
  )
})

describe('assertPublicHttpUrl', () => {
  it('allows a public https URL', async () => {
    await expect(
      assertPublicHttpUrl('https://example.com/page', publicLookup),
    ).resolves.toBeInstanceOf(URL)
  })

  it('rejects non-http schemes, credentials, odd ports, localhost', async () => {
    await expect(assertPublicHttpUrl('file:///etc/passwd', publicLookup)).rejects.toThrow()
    await expect(
      assertPublicHttpUrl('https://user:pass@example.com/', publicLookup),
    ).rejects.toThrow()
    await expect(assertPublicHttpUrl('http://example.com:8080/', publicLookup)).rejects.toThrow()
    await expect(assertPublicHttpUrl('http://localhost/admin', publicLookup)).rejects.toThrow()
  })

  it('rejects literal private IPs without DNS', async () => {
    await expect(
      assertPublicHttpUrl('http://169.254.169.254/latest/', publicLookup),
    ).rejects.toThrow()
    await expect(assertPublicHttpUrl('http://[::1]/', publicLookup)).rejects.toThrow()
  })

  it('rejects hostnames resolving to private addresses (redirect-to-private case)', async () => {
    // The route re-runs this validation on every redirect hop, so a public
    // URL redirecting to a host that resolves privately is rejected here.
    await expect(
      assertPublicHttpUrl('https://internal.example.com/', privateLookup),
    ).rejects.toThrow()
  })

  it('rejects when any one resolved address is private', async () => {
    const mixed = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '192.168.0.1', family: 4 },
    ]
    await expect(assertPublicHttpUrl('https://example.com/', mixed)).rejects.toThrow()
  })
})
