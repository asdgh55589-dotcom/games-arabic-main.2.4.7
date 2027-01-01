import type { NextRequest } from 'next/server'
import { setCacheControl, withETag } from '@/lib/api-cache'
import { internalError } from '@/lib/api-response'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { withReadObserveHeaders } from '@/lib/read-observe'
import { trialSeries } from '@/lib/trial-api'
import { TRIAL_MODE } from '@/lib/trial-data'

// GET /api/series — قائمة بكل السلاسل (من Series model الجديد)
export async function GET(req: NextRequest) {
  try {
    // نسخة المعاينة: السلاسل من بيانات التجربة بدون قاعدة بيانات
    if (TRIAL_MODE) {
      const trialHeaders = new Headers()
      setCacheControl(trialHeaders, { type: 'public', maxAge: 300, swr: 600 })
      return withReadObserveHeaders(
        req,
        await withETag(req, { data: trialSeries() }, { headers: trialHeaders }),
      )
    }

    const series = await db.series.findMany({
      orderBy: [{ order: 'asc' }, { modCount: 'desc' }],
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        bannerUrl: true,
        logoUrl: true,
        color: true,
        isFeatured: true,
        isOfficial: true,
        modCount: true,
        totalDownloads: true,
        totalEndorsements: true,
      },
    })

    // Phase 3: ETag + Vary (TTL preserved: 300s fresh, 600s stale)
    const headers = new Headers()
    setCacheControl(headers, { type: 'public', maxAge: 300, swr: 600 })
    return withReadObserveHeaders(req, await withETag(req, { data: series }, { headers }))
  } catch (err) {
    logger.error('[api/series] failed:', err)
    return internalError('Failed to fetch series')
  }
}
