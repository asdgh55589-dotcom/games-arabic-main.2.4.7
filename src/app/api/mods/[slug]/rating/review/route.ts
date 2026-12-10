import type { NextRequest } from 'next/server'
import {
  fail,
  forbidden,
  internalError,
  notFound,
  ok,
  rateLimited,
  unauthorized,
} from '@/lib/api-response'
import { getOptionalSession } from '@/lib/auth'
import { deleteCommentSubtree } from '@/lib/comments/repository'
import { db } from '@/lib/db'
import { reportError } from '@/lib/error-reporting'
import { isRequestIpBanned } from '@/lib/ip-ban'
import { logger } from '@/lib/logger'
import { rateLimit } from '@/lib/rate-limit'

interface RouteParams {
  params: Promise<{ slug: string }>
}

// DELETE /api/mods/[slug]/rating/review — remove the written review only.
// The star rating and its counters stay untouched; replies follow the existing
// comment subtree deletion and counter repair.
export async function DELETE(req: NextRequest, { params }: RouteParams) {
  const rl = await rateLimit(req, { limit: 10, window: 60, keyPrefix: 'mods:rate' })
  if (!rl.success) return rateLimited()

  try {
    if (await isRequestIpBanned(req)) {
      return fail('IP_BANNED', 'تم حظر عنوان IP الخاص بك', 403)
    }

    const user = await getOptionalSession()
    if (!user) return unauthorized('يجب تسجيل الدخول لحذف المراجعة')

    const { slug } = await params
    const mod = await db.mod.findUnique({ where: { slug }, select: { id: true } })
    if (!mod) return notFound('التعريب غير موجود')

    const rating = await db.modRating.findUnique({
      where: { modId_userId: { modId: mod.id, userId: user.id } },
      select: { review: { select: { id: true, userId: true } } },
    })
    const review = rating?.review
    if (!review) return notFound('المراجعة غير موجودة')

    const isOwner = review.userId === user.id
    const isStaff = ['owner', 'admin', 'moderator'].includes(user.role)
    if (!isOwner && !isStaff) {
      return forbidden('ليس لديك صلاحية حذف هذه المراجعة')
    }

    const result = await deleteCommentSubtree(review.id, mod.id)
    return ok({ success: true, deletedCount: result.deletedCount, viewerReviewId: null })
  } catch (err) {
    logger.error({ err }, '[rating review DELETE] failed')
    reportError(err, { route: 'DELETE /api/mods/[slug]/rating/review' })
    return internalError('فشل حذف المراجعة')
  }
}
