import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { internalError, ok, validationFail } from '@/lib/api-response'
import { getOptionalSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'

// POST /api/bookmarks/check-batch — التحقق من حالة الحفظ لعدة تعريبات في طلب واحد
const BodySchema = z.object({ modIds: z.array(z.string().max(100)).max(200).optional() })

export async function POST(req: NextRequest) {
  try {
    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 60,
        window: 60,
        keyPrefix: 'bookmarks:check-batch',
      })
      if (limited) return limited
    } catch {
      // rate limit fail-open
    }

    const neonUser = await getOptionalSession()
    if (!neonUser) {
      return ok({ bookmarkedIds: [] })
    }

    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) return validationFail('بيانات غير صالحة')
    const modIds: string[] = parsed.data.modIds ?? []
    if (modIds.length === 0) {
      return ok({ bookmarkedIds: [] })
    }

    // طلب واحد لجلب كل الـ bookmarks
    const bookmarks = await db.bookmark.findMany({
      where: {
        userId: neonUser.id,
        modId: { in: modIds },
      },
      select: { modId: true },
    })

    return ok({ bookmarkedIds: bookmarks.map((b) => b.modId) })
  } catch (err) {
    logger.error('[bookmarks/check-batch POST] failed:', err)
    return internalError('Failed')
  }
}
