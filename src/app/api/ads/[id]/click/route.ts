import type { NextRequest } from 'next/server'
import { internalError, notFound, ok } from '@/lib/api-response'
import { isBot, recordAdClick } from '@/lib/counters'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'

interface RouteParams {
  params: Promise<{ id: string }>
}

// POST /api/ads/[id]/click — تسجيل نقرة إعلان مع deduplication
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 60,
        window: 60,
        keyPrefix: 'ads:click',
      })
      if (limited) return limited
    } catch {
      // rate limit fail-open
    }
    const { id } = await params

    const ad = await db.homepageAd.findUnique({ where: { id }, select: { id: true } })
    if (!ad) return notFound('الإعلان غير موجود')

    if (isBot(req.headers.get('user-agent'))) {
      return ok({ counted: false, clicksCount: 0 })
    }

    const result = await recordAdClick(id, req as unknown as Request, db)
    const freshAd = await db.homepageAd.findUnique({ where: { id }, select: { clicksCount: true } })

    return ok({ counted: result.counted, clicksCount: freshAd?.clicksCount ?? 0 })
  } catch (err) {
    logger.error('[ads click] failed:', err)
    return internalError('Failed')
  }
}
