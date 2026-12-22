import type { NextRequest } from 'next/server'
import { internalError, ok } from '@/lib/api-response'
import { getUserIdFromRequestCookies } from '@/lib/auth'
import { PLATFORM_KEYS } from '@/lib/constants'
import { getClientIP } from '@/lib/counters'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'

interface RouteParams {
  params: Promise<{ slug: string }>
}

// POST /api/platforms/[slug]/view — تتبع مشاهدات صفحة المنصة
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 120,
        window: 60,
        keyPrefix: 'platforms:view',
      })
      if (limited) return limited
    } catch {
      // rate limit fail-open
    }
    const { slug } = await params
    // Only known platform keys may create analytics rows; arbitrary slugs
    // would let anonymous callers pollute platformView with junk values.
    if (!slug || !PLATFORM_KEYS.includes(slug)) {
      return ok({ tracked: false })
    }

    const userId = await getUserIdFromRequestCookies(req as unknown as Request).catch(() => null)
    const ip = getClientIP(req as unknown as Request)

    await db.platformView.create({
      data: { platform: slug, userId: userId || null, ipAddress: ip },
    })

    return ok({ tracked: true })
  } catch (err) {
    logger.error('[platforms/view] failed:', err)
    return internalError('Failed to track platform view')
  }
}
