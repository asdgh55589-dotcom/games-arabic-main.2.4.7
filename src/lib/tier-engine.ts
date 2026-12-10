import type { Mod } from '@prisma/client'
import { getUseCases } from '@/application/use-cases/factory'
import { db } from '@/lib/db'
import type { UserRole } from '@/lib/roles'
import { getRequirementsForRole, type TierRequirement } from '@/lib/tier-requirements'
import { getMaxTierForRole, getTierFloorForRole } from '@/lib/tiers'

function calculateQualityScore(mods: Mod[]): number {
  if (mods.length === 0) return 0
  const avgRating = mods.reduce((s, m) => s + m.rating, 0) / mods.length
  const avgDownloads = mods.reduce((s, m) => s + m.downloads, 0) / mods.length
  const avgEndorsements = mods.reduce((s, m) => s + m.endorsements, 0) / mods.length
  return avgRating * 20 + Math.log10(avgDownloads + 1) * 10 + avgEndorsements * 0.5
}

export const MIN_RATING_COUNT_FOR_TIER_AVERAGE = 5

export function computeTierAverageRating(
  mods: Array<{ rating: number; ratingCount: number }>,
): number {
  const rated = mods.filter((m) => m.ratingCount >= MIN_RATING_COUNT_FOR_TIER_AVERAGE)
  if (rated.length === 0) return 0
  return rated.reduce((sum, m) => sum + (m.rating || 0), 0) / rated.length
}

export interface TierCalculationResult {
  currentTier: number
  suggestedTier: number
  autoTier: number
  pendingApprovalTier: number | null
  shouldUpgrade: boolean
  requiresAdminApproval: boolean
  progress: {
    publishedCount: number
    averageRating: number
    reviewsCount: number
    monthsActive: number
  }
  nextTierRequirements: TierRequirement | null
}


export function calculateTierFromStats(input: {
  role: UserRole
  currentTier: number
  publishedCount: number
  averageRating: number
  reviewsCount: number
  monthsActive: number
}): TierCalculationResult {
  const { role, currentTier, publishedCount, averageRating, reviewsCount, monthsActive } = input
  const progress = { publishedCount, averageRating, reviewsCount, monthsActive }
  if (role === 'member' || role === 'owner') {
    return {
      currentTier,
      suggestedTier: currentTier,
      autoTier: currentTier,
      pendingApprovalTier: null,
      shouldUpgrade: false,
      requiresAdminApproval: false,
      progress: { publishedCount: 0, averageRating: 0, reviewsCount: 0, monthsActive: 0 },
      nextTierRequirements: null,
    }
  }
  const requirements = getRequirementsForRole(role)
  const maxTier = getMaxTierForRole(role)
  let autoTier = currentTier
  if (autoTier === 0 && requirements.some((r) => r.level === 1)) autoTier = 1
  const gatedQualifying: number[] = []
  for (const req of requirements) {
    if (req.level <= currentTier) continue
    let qualifies = true
    if (req.minPublishedCount !== undefined && publishedCount < req.minPublishedCount) {
      qualifies = false
    }
    if (req.minAverageRating !== undefined && averageRating + 1e-9 < req.minAverageRating) {
      qualifies = false
    }
    if (req.minReviewsCount !== undefined && reviewsCount < req.minReviewsCount) {
      qualifies = false
    }
    if (req.minMonthsActive !== undefined && monthsActive < req.minMonthsActive) {
      qualifies = false
    }
    if (!qualifies) continue
    if (req.requiresAdminApproval) gatedQualifying.push(req.level)
    else if (req.level > autoTier) autoTier = req.level
  }
  autoTier = Math.min(autoTier, maxTier)
  const pendingCandidates = gatedQualifying.filter(
    (level) => level > Math.max(currentTier, autoTier) && level <= maxTier,
  )
  const pendingApprovalTier =
    pendingCandidates.length > 0 ? Math.min(...pendingCandidates) : null
  const nextTier =
    requirements.find((r) => r.level === autoTier + 1) ||
    requirements.find((r) => r.level > currentTier) ||
    null
  return {
    currentTier,
    suggestedTier: autoTier,
    autoTier,
    pendingApprovalTier,
    shouldUpgrade: autoTier > currentTier,
    requiresAdminApproval: pendingApprovalTier !== null,
    progress,
    nextTierRequirements: nextTier,
  }
}

export async function calculateUserTier(userId: string): Promise<TierCalculationResult> {
  const user = await db.user.findUnique({
    where: { id: userId },
    include: {
      mods: {
        where: { workflowStatus: 'PUBLISHED' },
        select: {
          id: true,
          rating: true,
          ratingCount: true,
          downloads: true,
          endorsements: true,
        } as unknown as {
          id: true
          rating: true
          ratingCount: true
          downloads: true
          endorsements: true
        },
      },
    },
  })

  if (!user) {
    return {
      currentTier: 0,
      suggestedTier: 0,
      autoTier: 0,
      pendingApprovalTier: null,
      shouldUpgrade: false,
      requiresAdminApproval: false,
      progress: { publishedCount: 0, averageRating: 0, reviewsCount: 0, monthsActive: 0 },
      nextTierRequirements: null,
    }
  }

  const role = user.role as UserRole
  if (role === 'member' || role === 'owner') {
    return calculateTierFromStats({
      role,
      currentTier: user.tier,
      publishedCount: 0,
      averageRating: 0,
      reviewsCount: 0,
      monthsActive: 0,
    })
  }
  const publishedMods = (
    user as unknown as { mods: Array<{ rating: number; ratingCount: number }> }
  ).mods
  const publishedCount = publishedMods.length
  const averageRating = computeTierAverageRating(publishedMods)
  let reviewsCount = 0
  try {
    reviewsCount = await db.workflowEntry.count({ where: { changedBy: userId } })
  } catch {
    reviewsCount = 0
  }
  const monthsActive = Math.floor(
    (Date.now() -
      new Date(
        (user as unknown as { joinedAt: Date }).joinedAt ||
          (user as unknown as { createdAt: Date }).createdAt,
      ).getTime()) /
      (1000 * 60 * 60 * 24 * 30),
  )
  return calculateTierFromStats({
    role,
    currentTier: user.tier,
    publishedCount,
    averageRating,
    reviewsCount,
    monthsActive,
  })
}

export async function checkAndUpgradeTier(userId: string) {
  // Legacy wrapper — now role-aware via calculateUserTier
  // For creator/publisher/moderator: use new logic
  // For others: fallback to TierRule generic (for backward compat)
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { role: true, tier: true },
  })
  if (!user) return { upgraded: false }

  // Use role-aware for progressive roles
  if (['creator', 'publisher', 'moderator'].includes(user.role)) {
    const result = await calculateUserTier(userId)
    if (result.autoTier > result.currentTier) {
      await upgradeUser(userId, result.autoTier, 'auto')
      return {
        upgraded: true,
        newTier: result.autoTier,
        pendingApprovalTier: result.pendingApprovalTier,
      }
    }
    return { upgraded: false, pendingApprovalTier: result.pendingApprovalTier }
  }

  // Fallback to generic TierRule for other roles (legacy)
  const fullUser = await db.user.findUnique({
    where: { id: userId },
    include: { mods: true },
  })
  if (!fullUser) return { upgraded: false }

  const stats = {
    modCount: fullUser.mods.length,
    totalDownloads: fullUser.mods.reduce((s, m) => s + m.downloads, 0),
    avgRating: computeTierAverageRating(fullUser.mods),
    qualityScore: calculateQualityScore(fullUser.mods),
  }

  const rules = await db.tierRule.findMany({
    orderBy: { tier: 'desc' },
  })

  const role = fullUser.role as UserRole
  const gatedLevels = getRequirementsForRole(role)
    .filter((r) => r.requiresAdminApproval)
    .map((r) => r.level)
  const legacyCap = Math.min(
    getMaxTierForRole(role),
    gatedLevels.length > 0 ? Math.min(...gatedLevels) - 1 : getMaxTierForRole(role),
  )
  for (const rule of rules) {
    if (
      stats.modCount >= rule.requiredMods &&
      stats.totalDownloads >= rule.requiredDownloads &&
      stats.avgRating >= rule.requiredRating &&
      stats.qualityScore >= rule.requiredQualityScore
    ) {
      const targetTier = Math.min(rule.tier, legacyCap)
      if (fullUser.tier < targetTier) {
        await upgradeUser(userId, targetTier, 'auto')
        return { upgraded: true, newTier: targetTier }
      }
      break
    }
  }

  return { upgraded: false }
}

export async function upgradeUser(
  userId: string,
  newTier: number,
  reason: 'auto' | 'manual' | 'admin',
  triggeredBy?: string,
  notes?: string,
) {
  const user = await db.user.findUnique({ where: { id: userId } })
  if (!user) return

  const fromTier = user.tier

  await db.$transaction([
    db.user.update({
      where: { id: userId },
      data: {
        tier: newTier,
        lastTierUpgradeAt: new Date(),
        tierUpgradeCount: { increment: 1 },
      },
    }),
    db.tierHistory.create({
      data: {
        userId,
        fromTier,
        toTier: newTier,
        reason,
        triggeredBy,
        notes,
      },
    }),
  ])

  const tierNames: Record<number, string> = {
    0: 'مبتدئ',
    1: 'مترجم',
    2: 'محترف',
    3: 'خبير',
    4: 'مشرف',
    5: 'مدير',
  }

  try {
    const useCases = getUseCases()
    await useCases.sendTierUpgrade.execute({
      userId,
      fromTier,
      fromTierName: tierNames[fromTier] || `المستوى ${fromTier}`,
      toTier: newTier,
      toTierName: tierNames[newTier] || `المستوى ${newTier}`,
      reason,
    })
  } catch {
      // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort tier calculation
    }
}

export async function revokeTier(userId: string, revokedBy: string, reason?: string) {
  const user = await db.user.findUnique({ where: { id: userId } })
  if (!user) return

  const fromTier = user.tier
  const floorTier = getTierFloorForRole(user.role as UserRole)

  await db.$transaction([
    db.user.update({
      where: { id: userId },
      data: { tier: floorTier },
    }),
    db.tierHistory.create({
      data: {
        userId,
        fromTier,
        toTier: floorTier,
        reason: 'admin',
        triggeredBy: revokedBy,
        notes: reason || 'تم سحب الترقية',
      },
    }),
  ])

  try {
    await db.notification.create({
      data: {
        userId,
        actorId: revokedBy,
        type: 'tier_upgrade',
        title: 'ℹ️ تحديث مستواك',
        message: `${fromTier} -> ${floorTier}${reason ? `: ${reason}` : ''}`,
        data: { oldTier: fromTier, newTier: floorTier, reason: reason || null },
      },
    })
  } catch {
    // best-effort notification, same type as manual PATCH
  }
}
