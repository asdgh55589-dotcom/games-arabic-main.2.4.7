/**
 * S5 phase 1 - log-only measurement for CSRF + token-version (tv).
 *
 * Nothing in this module may reject a request. It evaluates the proposed
 * CSRF rule from the S4 audit for routes NOT covered by validateCsrf today
 * and emits sanitized, rate-limited events so the owner can decide when
 * enforcement is safe (see docs/SECURITY.md). Edge-safe: no Node-only APIs,
 * no Prisma, no imports at all.
 */

export type CsrfWouldBlockSignal =
  | 'origin_missing'
  | 'origin_mismatch'
  | 'referer_only'
  | 'bearer_unverified'

export interface CsrfLogOnlyInput {
  method: string
  pathname: string
  origin: string | null
  referer: string | null
  host: string | null
  /** Request protocol including colon, e.g. 'https:' (req.nextUrl.protocol). */
  protocol: string
  /** True when an Authorization Bearer header is present. Presence only -
   * the Edge proxy cannot verify API keys (DB), so it is never trusted here. */
  bearerPresent: boolean
  allowedOrigins: string[]
  nodeEnv: string | undefined
  requestId?: string
}

export interface CsrfLogOnlyVerdict {
  wouldBlock: boolean
  signal?: CsrfWouldBlockSignal
  exempt?: string
}

export type SecurityLogEvent =
  | {
      event: 'csrf_would_block'
      method: string
      route: string
      signal: CsrfWouldBlockSignal
      requestId?: string
    }
  | { event: 'tv_missing'; path: string }

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE'])

/** Paths with their own verified-credential defense or internal callers. */
const EXEMPT_EXACT = new Map<string, string>([
  ['/api/auth/telegram/webhook', 'webhook-secret'],
  ['/api/auth/telegram-bridge', 'telegram-bridge-hmac'],
  ['/api/telemetry/edge-error', 'internal-self-post'],
  ['/api/utm/track', 'internal-self-post'],
])

function exemptionFor(method: string, pathname: string): string | null {
  if (SAFE_METHODS.has(method)) return 'safe-method'
  if (!pathname.startsWith('/api/')) return 'non-api'
  if (pathname === '/api/creator' || pathname.startsWith('/api/creator/')) {
    return 'covered-by-validateCsrf'
  }
  if (pathname.startsWith('/api/cron/')) return 'cron-bearer'
  return EXEMPT_EXACT.get(pathname) ?? null
}

function exactOriginMatches(
  value: string,
  host: string | null,
  protocol: string,
  allowedOrigins: string[],
  nodeEnv: string | undefined,
): boolean {
  let origin: string
  try {
    origin = new URL(value).origin
  } catch {
    return false
  }
  if (allowedOrigins.includes(origin)) return true
  if (!host) return false
  // Proposed rule: exact scheme+host. Production requires https; outside
  // production the request protocol is accepted (localhost dev over http).
  const scheme = nodeEnv === 'production' ? 'https:' : protocol
  return origin === `${scheme}//${host}`
}

/**
 * Pure evaluation of the proposed CSRF rule. Never throws, never rejects -
 * the caller only logs when wouldBlock is true.
 */
export function evaluateCsrfLogOnly(input: CsrfLogOnlyInput): CsrfLogOnlyVerdict {
  const method = input.method.toUpperCase()
  const exempt = exemptionFor(method, input.pathname)
  if (exempt) return { wouldBlock: false, exempt }

  const matches = (value: string) =>
    exactOriginMatches(value, input.host, input.protocol, input.allowedOrigins, input.nodeEnv)

  if (input.origin) {
    return matches(input.origin)
      ? { wouldBlock: false }
      : { wouldBlock: true, signal: 'origin_mismatch' }
  }
  if (input.referer) {
    // Referer-only reliance is measured (referer_only) so the fallback can
    // be dropped in phase 5 if the count is zero; cross-origin is mismatch.
    return matches(input.referer)
      ? { wouldBlock: true, signal: 'referer_only' }
      : { wouldBlock: true, signal: 'origin_mismatch' }
  }
  if (input.bearerPresent) {
    // A verified machine credential would pass the proposed rule, but the
    // Edge proxy cannot verify it, so presence alone is only measured.
    return { wouldBlock: true, signal: 'bearer_unverified' }
  }
  return { wouldBlock: true, signal: 'origin_missing' }
}

/** '/api/admin/mods/123' -> '/api/admin/mods/[id]' (no ids/query in logs). */
export function routePattern(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => {
      if (/^\d+$/.test(segment)) return '[id]'
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) {
        return '[id]'
      }
      if (segment.length >= 24 && /^[A-Za-z0-9_-]+$/.test(segment)) return '[id]'
      return segment
    })
    .join('/')
}

export interface SecurityEventRateLimiter {
  shouldEmit(key: string): boolean
}

/** At most one event per key per window, per instance. Bounded memory. */
export function createSecurityEventRateLimiter(opts: {
  windowMs: number
  now?: () => number
  maxKeys?: number
}): SecurityEventRateLimiter {
  const now = opts.now ?? Date.now
  const maxKeys = opts.maxKeys ?? 512
  const lastEmitted = new Map<string, number>()
  return {
    shouldEmit(key: string): boolean {
      const t = now()
      const last = lastEmitted.get(key)
      if (last !== undefined && t - last < opts.windowMs) return false
      if (lastEmitted.size >= maxKeys) {
        for (const [k, v] of lastEmitted) {
          if (t - v >= opts.windowMs) lastEmitted.delete(k)
        }
        if (lastEmitted.size >= maxKeys) return false
      }
      lastEmitted.set(key, t)
      return true
    },
  }
}

/** Shared per-instance limiter: 1 event per route+signal / path per minute. */
export const securityEventRateLimiter = createSecurityEventRateLimiter({ windowMs: 60_000 })

type Emit = (event: SecurityLogEvent) => void

/**
 * Observe one request for CSRF measurement. Always returns null - the proxy
 * ignores the result and passes the request through unchanged. Fail-open:
 * a throwing emitter is swallowed.
 */
export function csrfLogOnlyObservation(
  input: CsrfLogOnlyInput,
  emit: Emit,
  limiter: SecurityEventRateLimiter = securityEventRateLimiter,
): null {
  try {
    const verdict = evaluateCsrfLogOnly(input)
    if (verdict.wouldBlock && verdict.signal) {
      const route = routePattern(input.pathname)
      if (limiter.shouldEmit(`csrf:${input.method.toUpperCase()}:${route}:${verdict.signal}`)) {
        emit({
          event: 'csrf_would_block',
          method: input.method.toUpperCase(),
          route,
          signal: verdict.signal,
          ...(input.requestId ? { requestId: input.requestId } : {}),
        })
      }
    }
  } catch {
    // log-only measurement must never affect the request
  }
  return null
}

/** Record a session/role cookie accepted without a tv claim. Path name only. */
export function tvMissingObservation(
  path: string,
  emit: Emit,
  limiter: SecurityEventRateLimiter = securityEventRateLimiter,
): null {
  try {
    if (limiter.shouldEmit(`tv:${path}`)) {
      emit({ event: 'tv_missing', path })
    }
  } catch {
    // log-only measurement must never affect the request
  }
  return null
}
