import {
  type CsrfLogOnlyInput,
  createSecurityEventRateLimiter,
  csrfLogOnlyObservation,
  evaluateCsrfLogOnly,
  routePattern,
  type SecurityLogEvent,
  tvMissingObservation,
} from '@/lib/security-logonly'

const base: CsrfLogOnlyInput = {
  method: 'POST',
  pathname: '/api/admin/mods/123',
  origin: 'https://example.com',
  referer: null,
  host: 'example.com',
  protocol: 'https:',
  bearerPresent: false,
  allowedOrigins: [],
  nodeEnv: 'production',
}

describe('evaluateCsrfLogOnly (S5 phase 1, log-only)', () => {
  it('passes exact scheme+host Origin', () => {
    expect(evaluateCsrfLogOnly(base)).toEqual({ wouldBlock: false })
  })

  it('passes exact ALLOWED_ORIGINS entry', () => {
    expect(
      evaluateCsrfLogOnly({
        ...base,
        origin: 'https://trusted.example',
        allowedOrigins: ['https://trusted.example'],
      }),
    ).toEqual({ wouldBlock: false })
  })

  it('flags origin_missing when neither Origin nor Referer', () => {
    expect(evaluateCsrfLogOnly({ ...base, origin: null })).toEqual({
      wouldBlock: true,
      signal: 'origin_missing',
    })
  })

  it('flags origin_mismatch for cross-origin and for scheme downgrade in production', () => {
    expect(evaluateCsrfLogOnly({ ...base, origin: 'https://evil.example' }).signal).toBe(
      'origin_mismatch',
    )
    expect(evaluateCsrfLogOnly({ ...base, origin: 'http://example.com' }).signal).toBe(
      'origin_mismatch',
    )
    expect(evaluateCsrfLogOnly({ ...base, origin: 'not-a-url' }).signal).toBe('origin_mismatch')
  })

  it('allows http Origin outside production (localhost dev)', () => {
    expect(
      evaluateCsrfLogOnly({
        ...base,
        origin: 'http://localhost:3000',
        host: 'localhost:3000',
        protocol: 'http:',
        nodeEnv: 'development',
      }),
    ).toEqual({ wouldBlock: false })
  })

  it('flags referer_only when only an exact-origin Referer is present', () => {
    expect(
      evaluateCsrfLogOnly({ ...base, origin: null, referer: 'https://example.com/admin' }),
    ).toEqual({ wouldBlock: true, signal: 'referer_only' })
  })

  it('flags origin_mismatch when Referer is cross-origin', () => {
    expect(
      evaluateCsrfLogOnly({ ...base, origin: null, referer: 'https://evil.example/x' }).signal,
    ).toBe('origin_mismatch')
  })

  it('flags bearer_unverified: Edge cannot verify the credential', () => {
    expect(evaluateCsrfLogOnly({ ...base, origin: null, bearerPresent: true })).toEqual({
      wouldBlock: true,
      signal: 'bearer_unverified',
    })
  })

  it.each([
    ['safe method', { method: 'GET', origin: null }],
    ['non-api path', { pathname: '/admin/mods', origin: null }],
    ['covered creator route', { pathname: '/api/creator/mods', origin: null }],
    ['telegram webhook', { pathname: '/api/auth/telegram/webhook', origin: null }],
    ['telegram bridge', { pathname: '/api/auth/telegram-bridge', origin: null }],
    ['cron', { pathname: '/api/cron/publish-digest', origin: null, bearerPresent: true }],
    ['internal telemetry self-post', { pathname: '/api/telemetry/edge-error', origin: null }],
    ['internal utm self-post', { pathname: '/api/utm/track', origin: null }],
    ['tracking GET', { method: 'GET', pathname: '/api/notifications/track', origin: null }],
  ])('exempts %s', (_name, patch) => {
    const verdict = evaluateCsrfLogOnly({ ...base, ...patch })
    expect(verdict.wouldBlock).toBe(false)
    expect(verdict.exempt).toBeTruthy()
  })
})

describe('routePattern', () => {
  it('strips ids, uuids and long tokens, keeps words', () => {
    expect(routePattern('/api/admin/mods/123')).toBe('/api/admin/mods/[id]')
    expect(routePattern('/api/users/550e8400-e29b-41d4-a716-446655440000/avatar')).toBe(
      '/api/users/[id]/avatar',
    )
    expect(routePattern('/api/admin/mods')).toBe('/api/admin/mods')
  })
})

describe('log-only observation never rejects', () => {
  it('csrf: returns null (pass through) and emits one sanitized event', () => {
    const events: SecurityLogEvent[] = []
    const limiter = createSecurityEventRateLimiter({ windowMs: 60_000, now: () => 1_000 })
    const result = csrfLogOnlyObservation(
      { ...base, origin: null, requestId: 'req-1' },
      (e) => events.push(e),
      limiter,
    )
    expect(result).toBeNull()
    expect(events).toEqual([
      {
        event: 'csrf_would_block',
        method: 'POST',
        route: '/api/admin/mods/[id]',
        signal: 'origin_missing',
        requestId: 'req-1',
      },
    ])
  })

  it('csrf: emits nothing when the proposed rule passes', () => {
    const events: SecurityLogEvent[] = []
    const limiter = createSecurityEventRateLimiter({ windowMs: 60_000, now: () => 1_000 })
    expect(csrfLogOnlyObservation(base, (e) => events.push(e), limiter)).toBeNull()
    expect(events).toEqual([])
  })

  it('csrf: a throwing emitter cannot break the request (fail-open)', () => {
    const limiter = createSecurityEventRateLimiter({ windowMs: 60_000, now: () => 1_000 })
    expect(() =>
      csrfLogOnlyObservation(
        { ...base, origin: null },
        () => {
          throw new Error('log sink down')
        },
        limiter,
      ),
    ).not.toThrow()
  })

  it('tv: emits tv_missing with only the code path, returns null', () => {
    const events: SecurityLogEvent[] = []
    const limiter = createSecurityEventRateLimiter({ windowMs: 60_000, now: () => 1_000 })
    expect(
      tvMissingObservation('proxy.getRoleFromCookie', (e) => events.push(e), limiter),
    ).toBeNull()
    expect(events).toEqual([{ event: 'tv_missing', path: 'proxy.getRoleFromCookie' }])
  })

  it('event payloads contain no forbidden fields', () => {
    const events: SecurityLogEvent[] = []
    const limiter = createSecurityEventRateLimiter({ windowMs: 60_000, now: () => 1_000 })
    csrfLogOnlyObservation(
      { ...base, origin: 'https://evil.example', bearerPresent: true },
      (e) => events.push(e),
      limiter,
    )
    tvMissingObservation('getSession.supabase', (e) => events.push(e), limiter)
    const serialized = JSON.stringify(events)
    for (const forbidden of [
      'cookie',
      'token',
      'authorization',
      'ip',
      'userId',
      'evil.example',
      '?',
    ]) {
      expect(serialized.toLowerCase()).not.toContain(forbidden)
    }
    for (const e of events) {
      expect(Object.keys(e).sort()).toEqual(
        e.event === 'csrf_would_block' ? ['event', 'method', 'route', 'signal'] : ['event', 'path'],
      )
    }
  })
})

describe('createSecurityEventRateLimiter', () => {
  it('allows at most one event per key per window', () => {
    let now = 0
    const limiter = createSecurityEventRateLimiter({ windowMs: 60_000, now: () => now })
    expect(limiter.shouldEmit('a')).toBe(true)
    expect(limiter.shouldEmit('a')).toBe(false)
    expect(limiter.shouldEmit('b')).toBe(true)
    now = 59_999
    expect(limiter.shouldEmit('a')).toBe(false)
    now = 60_000
    expect(limiter.shouldEmit('a')).toBe(true)
  })
})
