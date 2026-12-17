import type { NextRequest } from 'next/server'
import { internalError, notFound, ok } from '@/lib/api-response'
import { isBot, recordNewsClick } from '@/lib/counters'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'

interface RouteParams {
  params: Promise<{ id: string }>
}

// POST /api/news/[id]/click — تسجيل نقرة خبر
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 60,
        window: 60,
        keyPrefix: 'news:click',
      })
      if (limited) return limited
    } catch {
      // rate limit fail-open
    }
    const { id } = await params

    const news = await db.news.findUnique({ where: { id }, select: { id: true } })
    if (!news) return notFound('الخبر غير موجود')

    if (isBot(req.headers.get('user-agent'))) {
      return ok({ counted: false })
    }

    const result = await recordNewsClick(id, req as unknown as Request, db)
    const fresh = await db.news.findUnique({ where: { id }, select: { clicksCount: true } })

    return ok({ counted: result.counted, clicksCount: fresh?.clicksCount ?? 0 })
  } catch (err) {
    logger.error('[news click] failed:', err)
    return internalError('Failed')
  }
}
