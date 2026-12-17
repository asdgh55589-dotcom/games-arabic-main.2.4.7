import type { NextRequest } from 'next/server'
import { internalError, notFound, ok } from '@/lib/api-response'
import { isBot, recordNewsView } from '@/lib/counters'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'

interface RouteParams {
  params: Promise<{ id: string }>
}

// POST /api/news/[id]/view — تسجيل مشاهدة خبر
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 120,
        window: 60,
        keyPrefix: 'news:view',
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

    const result = await recordNewsView(id, req as unknown as Request, db)
    return ok({ counted: result.counted })
  } catch (err) {
    logger.error('[news view] failed:', err)
    return internalError('Failed')
  }
}
