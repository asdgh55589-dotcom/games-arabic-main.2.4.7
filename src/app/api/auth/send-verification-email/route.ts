import type { NextRequest } from 'next/server'
import { ok, rateLimited, validationFail } from '@/lib/api-response'
import { reportError } from '@/lib/error-reporting'
import { logger } from '@/lib/logger'
import { rateLimit } from '@/lib/rate-limit'
import { EmailSchema } from '@/lib/schemas'
import { createClient } from '@/lib/supabase/server'

// POST /api/auth/send-verification-email — public resend entry point.
// Abuse controls: per-IP cap plus per-recipient cap (so rotating IPs cannot
// flood one inbox), generic accepted response (no registration oracle, and
// no false claim of delivery), and a minimum response floor to blunt timing
// differences between registered/unregistered addresses.
const MIN_RESPONSE_MS = 400

async function floor(startedAt: number): Promise<void> {
  const remaining = MIN_RESPONSE_MS - (Date.now() - startedAt)
  if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining))
}

export async function POST(req: NextRequest) {
  const startedAt = Date.now()
  try {
    const rl = await rateLimit(req, { limit: 5, window: 600, keyPrefix: 'auth:resend-verify' })
    if (!rl.success) {
      return rateLimited()
    }
  } catch {
    // rate limit fail-open
  }

  try {
    const body = await req.json().catch(() => null)
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
    if (!email || EmailSchema.safeParse(email).success === false) {
      return validationFail({ email: 'البريد الإلكتروني غير صحيح' })
    }

    // Per-recipient cap: counts attempts for any address, registered or not,
    // so the 429 itself reveals nothing about registration state.
    try {
      const rl = await rateLimit(req, {
        limit: 3,
        window: 3600,
        keyPrefix: 'auth:resend-verify-recipient',
        identifier: email,
      })
      if (!rl.success) {
        return rateLimited()
      }
    } catch {
      // rate limit fail-open
    }

    const supabase = await createClient()
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: '/verify-email' },
    })
    if (error) {
      // Generic response: distinguishing resend success/failure would let an
      // unauthenticated caller probe whether an address is registered.
      // Failure stays visible internally: structured log + Sentry (deduped,
      // no email attached).
      logger.error(
        {
          err: error,
          event: 'verification_email_resend_failed',
          route: 'POST /api/auth/send-verification-email',
        },
        'Verification email resend failed',
      )
      reportError(error, { route: 'POST /api/auth/send-verification-email', action: 'resend' })
    }
    await floor(startedAt)
    return ok({ accepted: true })
  } catch (err) {
    logger.error(
      {
        err,
        event: 'verification_email_resend_failed',
        route: 'POST /api/auth/send-verification-email',
      },
      'Verification email resend failed',
    )
    reportError(err, { route: 'POST /api/auth/send-verification-email', action: 'resend' })
    await floor(startedAt)
    return ok({ accepted: true })
  }
}
