import type { NextRequest } from 'next/server'
import { setCacheControl, withETag } from '@/lib/api-cache'
import { internalError } from '@/lib/api-response'
import { parsePagination } from '@/lib/api-utils'
import { logger } from '@/lib/logger'
import { getActiveNews } from '@/lib/news-helpers'
import { withReadObserveHeaders } from '@/lib/read-observe'

// GET /api/news?type=ticker|featured — الأخبار النشطة
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url)
    const type = searchParams.get('type') || undefined
    const { limit } = parsePagination(null, searchParams.get('limit'), {
      limit: 20,
      maxLimit: 100,
    })

    const news = await getActiveNews({ type, limit })

    // Phase 3: ETag + Vary (TTL preserved: 30s fresh, 120s stale)
    const headers = new Headers()
    setCacheControl(headers, { type: 'public', maxAge: 30, swr: 120 })
    return withReadObserveHeaders(req, await withETag(req, { data: { news } }, { headers }))
  } catch (err) {
    logger.error('[api/news] failed:', err)
    return internalError('Failed')
  }
}
