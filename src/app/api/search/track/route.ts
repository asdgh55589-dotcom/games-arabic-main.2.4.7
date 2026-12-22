import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { internalError, ok } from '@/lib/api-response'
import { getUserIdFromRequestCookies } from '@/lib/auth'
import { getClientIP } from '@/lib/counters'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'

// POST /api/search/track — تتبع استعلامات البحث
export async function POST(req: NextRequest) {
  try {
    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 60,
        window: 60,
        keyPrefix: 'search:track',
      })
      if (limited) return limited
    } catch {
      // rate limit fail-open
    }
    const parsed = z
      .object({ query: z.string().optional() })
      .passthrough()
      .safeParse(await req.json().catch(() => ({})))
    const query = parsed.success ? (parsed.data.query?.trim() ?? '') : ''
    if (!query || query.length < 2) {
      return ok({ tracked: false, reason: 'query too short' })
    }
    if (query.length > 200) {
      return ok({ tracked: false, reason: 'query too long' })
    }

    const userId = await getUserIdFromRequestCookies(req as unknown as Request).catch(() => null)
    const ip = getClientIP(req as unknown as Request)

    await db.searchClick.create({
      data: { query, userId: userId || null, ipAddress: ip },
    })

    return ok({ tracked: true })
  } catch (err) {
    logger.error('[search/track] failed:', err)
    return internalError('Failed to track search')
  }
}
