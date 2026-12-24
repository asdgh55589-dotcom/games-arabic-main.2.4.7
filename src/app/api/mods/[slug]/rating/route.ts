import type { NextRequest } from 'next/server'
import {
  fail,
  forbidden,
  internalError,
  notFound,
  ok,
  rateLimited,
  unauthorized,
  validationFail,
} from '@/lib/api-response'
import { getOptionalSession } from '@/lib/auth'
import { createRatingComment } from '@/lib/comments/repository'
import { db } from '@/lib/db'
import { reportError } from '@/lib/error-reporting'
import { isRequestIpBanned } from '@/lib/ip-ban'
import { logger } from '@/lib/logger'
import { rateLimit } from '@/lib/rate-limit'
import { recomputeModRatings } from '@/lib/ratings'
import { CreateRatingSchema } from '@/lib/schemas'

interface RouteParams {
  params: Promise<{ slug: string }>
}

const RATE_LIMIT = { limit: 10, window: 60, keyPrefix: 'mods:rate' } as const

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === 'P2002'
  )
}

// GET /api/mods/[slug]/rating — public average plus the viewer's own rating/review.
export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { slug } = await params
  const mod = await db.mod.findUnique({
    where: { slug },
    select: { id: true, rating: true, ratingCount: true },
  })
  if (!mod) return notFound('التعريب غير موجود')

  const user = await getOptionalSession()
  if (!user) {
    return ok({
      rating: mod.rating,
      ratingCount: mod.ratingCount,
      viewerRating: null,
      viewerReviewId: null,
    })
  }

  const existing = await db.modRating.findUnique({
    where: { modId_userId: { modId: mod.id, userId: user.id } },
    select: { rating: true, review: { select: { id: true } } },
  })
  return ok({
    rating: mod.rating,
    ratingCount: mod.ratingCount,
    viewerRating: existing?.rating ?? null,
    viewerReviewId: existing?.review?.id ?? null,
  })
}

// POST /api/mods/[slug]/rating — set or change a rating, optionally with a review.
export async function POST(req: NextRequest, { params }: RouteParams) {
  const rl = await rateLimit(req, RATE_LIMIT)
  if (!rl.success) return rateLimited()

  try {
    if (await isRequestIpBanned(req)) {
      return fail('IP_BANNED', 'تم حظر عنوان IP الخاص بك', 403)
    }

    const user = await getOptionalSession()
    if (!user) return unauthorized('يجب تسجيل الدخول للتقييم')

    const { slug } = await params
    const body = await req.json().catch(() => ({}))
    const parsed = CreateRatingSchema.safeParse(body)
    if (!parsed.success) {
      return validationFail(parsed.error.flatten())
    }
    const { stars, review } = parsed.data

    const mod = await db.mod.findUnique({
      where: { slug },
      select: { id: true, authorId: true, workflowStatus: true },
    })
    if (mod?.workflowStatus !== 'PUBLISHED') {
      return notFound('التعريب غير موجود')
    }
    if (mod.authorId === user.id) {
      return forbidden('لا يمكنك تقييم تعريبك الخاص')
    }

    const reviewText = review?.trim() || null
    let reviewId: string | null = null

    try {
      await db.$transaction(async (tx) => {
        const existing = await tx.modRating.findUnique({
          where: { modId_userId: { modId: mod.id, userId: user.id } },
          select: { id: true },
        })

        if (existing) {
          await tx.modRating.update({
            where: { id: existing.id },
            data: { rating: stars },
          })
          const linked = await tx.modComment.findUnique({
            where: { ratingId: existing.id },
            select: { id: true, text: true },
          })
          if (reviewText) {
            if (linked) {
              // Changing stars (or resending the same text) never marks the
              // review as edited; only an actual text change does.
              if (linked.text !== reviewText) {
                await tx.modComment.update({
                  where: { id: linked.id },
                  data: { text: reviewText, isEdited: true },
                })
              }
              reviewId = linked.id
            } else {
              const created = await createRatingComment(tx, {
                modId: mod.id,
                userId: user.id,
                text: reviewText,
                ratingId: existing.id,
              })
              reviewId = created.id
            }
          } else if (linked) {
            // No review text on a change keeps the existing review (owner decision 4).
            reviewId = linked.id
          }
          return
        }

        const createdRating = await tx.modRating.create({
          data: { modId: mod.id, userId: user.id, rating: stars },
        })
        if (reviewText) {
          const created = await createRatingComment(tx, {
            modId: mod.id,
            userId: user.id,
            text: reviewText,
            ratingId: createdRating.id,
          })
          reviewId = created.id
        }
      })
    } catch (err) {
      if (!isUniqueViolation(err)) throw err

      // Concurrent first submission: one row won the unique constraint.
      // Re-read the truth instead of returning a 500 (endorse route pattern).
      const [freshMod, existing] = await Promise.all([
        db.mod.findUnique({
          where: { id: mod.id },
          select: { rating: true, ratingCount: true },
        }),
        db.modRating.findUnique({
          where: { modId_userId: { modId: mod.id, userId: user.id } },
          select: { rating: true, review: { select: { id: true } } },
        }),
      ])
      return ok({
        stars: existing?.rating ?? stars,
        rating: freshMod?.rating ?? 0,
        ratingCount: freshMod?.ratingCount ?? 0,
        viewerRating: existing?.rating ?? null,
        viewerReviewId: existing?.review?.id ?? null,
      })
    }

    await recomputeModRatings(mod.id)
    const fresh = await db.mod.findUnique({
      where: { id: mod.id },
      select: { rating: true, ratingCount: true },
    })
    return ok({
      stars,
      rating: fresh?.rating ?? 0,
      ratingCount: fresh?.ratingCount ?? 0,
      viewerRating: stars,
      viewerReviewId: reviewId,
    })
  } catch (err) {
    logger.error({ err }, '[rating POST] failed')
    reportError(err, { route: 'POST /api/mods/[slug]/rating' })
    return internalError('فشل حفظ التقييم')
  }
}
