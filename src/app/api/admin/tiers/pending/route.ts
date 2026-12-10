import type { NextRequest } from 'next/server'
import { forbidden, internalError, okPaginated, unauthorized } from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import type { UserRole } from '@/lib/roles'
import { calculateTierFromStats, computeTierAverageRating } from '@/lib/tier-engine'
import { getTierLabel } from '@/lib/tiers'
import { logger } from '@/lib/logger'

// GET /api/admin/tiers/pending — users whose next tier needs admin approval.
// Two queries total (users with published mods, workflow counts grouped);
// tier math runs in memory, no per-user queries.
export async function GET(req: NextRequest) {
  try {
    await requireAdmin()
  } catch (err: any) {
    const status = err?.status || 401
    if (status === 401) return unauthorized('Unauthorized')
    return forbidden('Forbidden')
  }

  try {
    const { searchParams } = new URL(req.url)
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
    const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '50', 10) || 50))

    const eligibleRoles: UserRole[] = ['creator', 'publisher', 'moderator']
    const users = await db.user.findMany({
      where: { role: { in: eligibleRoles } },
      select: {
        id: true,
        username: true,
        role: true,
        tier: true,
        joinedAt: true,
        createdAt: true,
        mods: {
          where: { workflowStatus: 'PUBLISHED' },
          select: { rating: true, ratingCount: true },
        },
      },
    })
    const reviewCounts = await db.workflowEntry.groupBy({
      by: ['changedBy'],
      where: { changedBy: { in: users.map((u) => u.id) } },
      _count: { _all: true },
    })
    const reviewsByUser = new Map(reviewCounts.map((r) => [r.changedBy, r._count._all]))

    const pending: Array<{
      id: string
      username: string
      role: string
      currentTier: number
      autoTier: number
      pendingApprovalTier: number
      pendingTierLabel: string
      progress: {
        publishedCount: number
        averageRating: number
        reviewsCount: number
        monthsActive: number
      }
    }> = []
    for (const user of users) {
      const monthsActive = Math.floor(
        (Date.now() - new Date(user.joinedAt || user.createdAt).getTime()) /
          (1000 * 60 * 60 * 24 * 30),
      )
      const result = calculateTierFromStats({
        role: user.role as UserRole,
        currentTier: user.tier,
        publishedCount: user.mods.length,
        averageRating: computeTierAverageRating(user.mods),
        reviewsCount: reviewsByUser.get(user.id) || 0,
        monthsActive,
      })
      if (result.pendingApprovalTier !== null) {
        pending.push({
          id: user.id,
          username: user.username,
          role: user.role,
          currentTier: result.currentTier,
          autoTier: result.autoTier,
          pendingApprovalTier: result.pendingApprovalTier,
          pendingTierLabel: getTierLabel(user.role, result.pendingApprovalTier),
          progress: result.progress,
        })
      }
    }

    const total = pending.length
    const start = (page - 1) * limit
    return okPaginated(pending.slice(start, start + limit), {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    })
  } catch (err) {
    logger.error('[admin tiers pending GET] failed:', err)
    return internalError('Failed to load pending tier approvals')
  }
}
