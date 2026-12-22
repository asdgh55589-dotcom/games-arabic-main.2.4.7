import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { internalError, ok } from '@/lib/api-response'
import { getUserIdFromRequestCookies } from '@/lib/auth'
import { getClientIP } from '@/lib/counters'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'

// POST /api/utm/track — تتبع UTM parameters
export async function POST(req: NextRequest) {
  try {
    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 60,
        window: 60,
        keyPrefix: 'utm:track',
      })
      if (limited) return limited
    } catch {
      // rate limit fail-open
    }
    const parsed = z
      .object({
        source: z.string().optional(),
        medium: z.string().optional(),
        campaign: z.string().optional(),
      })
      .passthrough()
      .safeParse(await req.json().catch(() => ({})))
    const body = parsed.success ? parsed.data : {}
    const source = body.source?.trim().slice(0, 100) || null
    const medium = body.medium?.trim().slice(0, 100) || null
    const campaign = body.campaign?.trim().slice(0, 100) || null

    if (!source && !medium && !campaign) {
      return ok({ tracked: false, reason: 'no utm params' })
    }

    const userId = await getUserIdFromRequestCookies(req as unknown as Request).catch(() => null)
    const ip = getClientIP(req as unknown as Request)

    await db.uTMTracking.create({
      data: { source, medium, campaign, userId: userId || null, ipAddress: ip },
    })

    return ok({ tracked: true })
  } catch (err) {
    logger.error('[utm/track] failed:', err)
    return internalError('Failed to track utm')
  }
}
