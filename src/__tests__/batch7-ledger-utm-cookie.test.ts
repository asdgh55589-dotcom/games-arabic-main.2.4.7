/**
 * Batch 7 Scope B — credential narrowing in proxy self-fetches.
 *
 * 1) Ledger liveness: the ga_session_ledger token must never travel in the
 *    /api/auth/ledger-check URL query (query strings land in platform/access
 *    logs). The proxy already sends it as the single cookie header; the route
 *    now accepts ONLY that cookie and ignores any ?token= value.
 * 2) UTM tracking: the proxy must not forward the browser's full Cookie
 *    header (Supabase session + ga_session_ledger included) to
 *    /api/utm/track. The route's only cookie consumer,
 *    getUserIdFromRequestCookies, reads ga_admin_role for attribution, so
 *    exactly that one cookie is forwarded and behavior is preserved.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'

const mockIsSessionActive = jest.fn()
jest.mock('@/lib/session-ledger', () => ({
  isSessionActive: (...a: Array<never>) => mockIsSessionActive(...a),
}))

jest.mock('@/lib/db', () => ({
  db: { uTMTracking: { create: jest.fn(async () => ({})) } },
}))
jest.mock('@/lib/rate-limit', () => ({
  rateLimitMiddleware: jest.fn(async () => null),
}))
jest.mock('@/lib/counters', () => ({ getClientIP: jest.fn(() => '127.0.0.1') }))
// Mirror the real consumer contract: userId comes from ga_admin_role only.
jest.mock('@/lib/auth', () => ({
  getUserIdFromRequestCookies: jest.fn(async (req: Request) => {
    const match = (req.headers.get('cookie') || '').match(/(?:^|;\s*)ga_admin_role=([^;]+)/)
    return match?.[1] === 'role-jwt' ? 'user-7' : null
  }),
}))

import { GET as ledgerCheck } from '@/app/api/auth/ledger-check/route'
import { POST as utmTrack } from '@/app/api/utm/track/route'
import { db } from '@/lib/db'

const mockUtmCreate = db.uTMTracking.create as jest.Mock

const { NextRequest } = jest.requireActual('next/server') as typeof import('next/server')

const ROOT = path.resolve(__dirname, '..', '..')
const proxySrc = fs.readFileSync(path.join(ROOT, 'src', 'proxy.ts'), 'utf8')
const ledgerRouteSrc = fs.readFileSync(
  path.join(ROOT, 'src', 'app', 'api', 'auth', 'ledger-check', 'route.ts'),
  'utf8',
)
const authSrc = fs.readFileSync(path.join(ROOT, 'src', 'lib', 'auth.ts'), 'utf8')

function sliceBetween(src: string, start: string, end: string): string {
  const a = src.indexOf(start)
  const b = src.indexOf(end, a)
  expect(a).toBeGreaterThanOrEqual(0)
  expect(b).toBeGreaterThan(a)
  return src.slice(a, b)
}

beforeEach(() => {
  jest.clearAllMocks()
  mockIsSessionActive.mockResolvedValue(true)
})

describe('batch7: ledger token never in URL query', () => {
  it('proxy calls ledger-check with no query string and only the ledger cookie', () => {
    const block = sliceBetween(proxySrc, 'Session ledger check', 'IP ban check')
    expect(block).toContain('/api/auth/ledger-check`')
    expect(block).not.toContain('ledger-check?')
    expect(block).not.toMatch(/token=\$\{/)
    expect(block).toContain('cookie: `ga_session_ledger=${ledgerToken}`')
    expect(proxySrc).not.toContain("headers.get('cookie')")
  })

  it('route source reads no searchParams token', () => {
    expect(ledgerRouteSrc).not.toContain('searchParams')
    expect(ledgerRouteSrc).toContain("req.cookies.get('ga_session_ledger')")
  })

  it('cookie token is checked (sole-caller behavior preserved)', async () => {
    const req = new NextRequest('http://x/api/auth/ledger-check', {
      headers: { cookie: 'ga_session_ledger=tok-cookie' },
    })
    const res = await ledgerCheck(req)
    expect(await res.json()).toEqual({ active: true })
    expect(mockIsSessionActive).toHaveBeenCalledWith('tok-cookie')
  })

  it('query-only token is ignored: inactive, never checked downstream', async () => {
    const req = new NextRequest('http://x/api/auth/ledger-check?token=tok-query')
    const res = await ledgerCheck(req)
    expect(await res.json()).toEqual({ active: false })
    expect(mockIsSessionActive).not.toHaveBeenCalled()
  })

  it('cookie wins over a conflicting query token', async () => {
    const req = new NextRequest('http://x/api/auth/ledger-check?token=tok-query', {
      headers: { cookie: 'ga_session_ledger=tok-cookie' },
    })
    await ledgerCheck(req)
    expect(mockIsSessionActive).toHaveBeenCalledWith('tok-cookie')
  })

  it('no token at all stays inactive', async () => {
    const res = await ledgerCheck(new NextRequest('http://x/api/auth/ledger-check'))
    expect(await res.json()).toEqual({ active: false })
    expect(mockIsSessionActive).not.toHaveBeenCalled()
  })
})

describe('batch7: UTM self-fetch forwards only the required cookie', () => {
  it('proxy UTM block forwards only ga_admin_role, never session/auth cookies', () => {
    const block = sliceBetween(proxySrc, 'UTM Tracking', 'Supabase session refresh')
    expect(block).toContain('req.cookies.get(ROLE_COOKIE_NAME)')
    expect(block).toContain('cookie: `${ROLE_COOKIE_NAME}=${roleCookie}`')
    expect(block).not.toContain("headers.get('cookie')")
    expect(block).not.toContain('ga_session_ledger=')
    expect(block).not.toMatch(/sb-[a-z-]*auth/)
  })

  it('downstream consumer reads only ga_admin_role from the cookie header', () => {
    const fn = sliceBetween(
      authSrc,
      'export async function getUserIdFromRequestCookies',
      'Supabase Auth admin helpers',
    )
    expect(fn).toContain('ga_admin_role=')
    expect(fn).not.toContain('ga_session_ledger')
    expect(fn).not.toMatch(/sb-/)
  })

  it('attribution preserved when only the role cookie arrives', async () => {
    const req = new NextRequest('http://x/api/utm/track', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'ga_admin_role=role-jwt' },
      body: JSON.stringify({ source: 'fb', medium: 'post', campaign: 'launch' }),
    })
    const res = await utmTrack(req)
    expect(await res.json()).toEqual({ data: { tracked: true } })
    expect(mockUtmCreate).toHaveBeenCalledWith({
      data: {
        source: 'fb',
        medium: 'post',
        campaign: 'launch',
        userId: 'user-7',
        ipAddress: '127.0.0.1',
      },
    })
  })

  it('anonymous tracking still works with no cookie header at all', async () => {
    const req = new NextRequest('http://x/api/utm/track', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'fb' }),
    })
    const res = await utmTrack(req)
    expect(await res.json()).toEqual({ data: { tracked: true } })
    expect(mockUtmCreate).toHaveBeenCalledWith({
      data: { source: 'fb', medium: null, campaign: null, userId: null, ipAddress: '127.0.0.1' },
    })
  })
})
