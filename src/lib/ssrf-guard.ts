/**
 * SSRF guard for server-side fetching of user-supplied URLs.
 * Validates scheme/credentials/port, resolves the hostname, and blocks
 * private, loopback, link-local, metadata and other reserved ranges.
 * Callers must re-validate every redirect hop (see fetch-url-meta route).
 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export type LookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>

const defaultLookup: LookupFn = async (hostname) => lookup(hostname, { all: true, verbatim: true })

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let n = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const v = Number(part)
    if (v > 255) return null
    n = n * 256 + v
  }
  return n
}

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local incl. cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved incl. 255.255.255.255
]

export function isBlockedIp(ip: string): boolean {
  const version = isIP(ip)
  if (version === 4) {
    const n = ipv4ToInt(ip)
    if (n === null) return true
    return BLOCKED_V4.some(([base, bits]) => {
      const b = ipv4ToInt(base) as number
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
      return (n & mask) >>> 0 === (b & mask) >>> 0
    })
  }
  if (version === 6) {
    const lower = ip.toLowerCase()
    // IPv4-mapped / compatible forms: check the embedded IPv4.
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isBlockedIp(mapped[1])
    if (lower === '::1' || lower === '::') return true
    const firstHextet = Number.parseInt(lower.split(':')[0] || '0', 16)
    if ((firstHextet & 0xffc0) === 0xfe80) return true // fe80::/10 link-local
    if ((firstHextet & 0xfe00) === 0xfc00) return true // fc00::/7 unique local
    if ((firstHextet & 0xff00) === 0xff00) return true // ff00::/8 multicast
    if (lower.startsWith('2001:db8:') || lower === '2001:db8::') return true // documentation
    return false
  }
  return true
}

/**
 * Throws on any URL that must not be fetched server-side. Resolves DNS and
 * blocks if ANY resolved address is in a blocked range (rebinding-safe at
 * validation time; the fetch itself still resolves again, which is the
 * standard residual TOCTOU noted in the PR).
 */
export async function assertPublicHttpUrl(
  rawUrl: string,
  lookupFn: LookupFn = defaultLookup,
): Promise<URL> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('invalid url')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('protocol not allowed')
  }
  if (parsed.username || parsed.password) throw new Error('credentials not allowed')
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('port not allowed')
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '')
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new Error('host not allowed')
  }
  if (isIP(hostname)) {
    if (isBlockedIp(hostname)) throw new Error('blocked ip')
    return parsed
  }
  const addresses = await lookupFn(hostname)
  if (!addresses.length) throw new Error('dns resolution failed')
  for (const { address } of addresses) {
    if (isBlockedIp(address)) throw new Error('blocked ip')
  }
  return parsed
}
