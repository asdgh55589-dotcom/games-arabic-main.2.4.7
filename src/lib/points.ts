import { logAction } from './audit'
import { db } from './db'

export const MAX_POINTS_AWARD = 10000

export class InvalidPointsAmountError extends Error {
  constructor(amount: number) {
    super(`Invalid points amount: ${amount}`)
    this.name = 'InvalidPointsAmountError'
  }
}

/** Single source of truth for team point levels (levels 1-6). */
export const LEVEL_TABLE = [
  { level: 1, name: 'Beginner', nameAr: 'مبتدئ', minPoints: 0 },
  { level: 2, name: 'Translator', nameAr: 'مترجم', minPoints: 500 },
  { level: 3, name: 'Professional', nameAr: 'محترف', minPoints: 1500 },
  { level: 4, name: 'Expert', nameAr: 'خبير', minPoints: 3000 },
  { level: 5, name: 'Master', nameAr: 'مشرف', minPoints: 5000 },
  { level: 6, name: 'Legend', nameAr: 'أسطورة', minPoints: 8000 },
] as const

export function calculateLevel(points: number): number {
  if (!Number.isFinite(points) || points <= 0) return 1
  let level = 1
  for (const entry of LEVEL_TABLE) {
    if (points >= entry.minPoints) level = entry.level
  }
  return level
}

export function getLevelInfo(level: number): {
  name: string
  nameAr: string
  minPoints: number
  nextPoints: number
} {
  const safeLevel = Number.isFinite(level)
    ? Math.min(Math.max(1, Math.floor(level)), LEVEL_TABLE.length)
    : 1
  const current = LEVEL_TABLE[safeLevel - 1]
  const next = LEVEL_TABLE[Math.min(safeLevel, LEVEL_TABLE.length - 1)]
  return {
    name: current.name,
    nameAr: current.nameAr,
    minPoints: current.minPoints,
    nextPoints: next.minPoints,
  }
}

export async function awardPoints(
  teamId: string,
  points: number,
  reason: string,
  referenceType?: string,
  referenceId?: string,
): Promise<{ newTotal: number; newLevel: number; leveledUp: boolean }> {
  if (!Number.isFinite(points) || points <= 0 || points > MAX_POINTS_AWARD) {
    throw new InvalidPointsAmountError(points)
  }
  return db.$transaction(async (tx) => {
    const row = await tx.teamPoints.upsert({
      where: { teamId },
      create: { teamId, points, level: calculateLevel(points) },
      update: { points: { increment: points }, lastUpdated: new Date() },
    })
    const newTotal = row.points
    const newLevel = calculateLevel(newTotal)
    const oldLevel = calculateLevel(newTotal - points)
    if (row.level !== newLevel) {
      await tx.teamPoints.update({
        where: { teamId },
        data: { level: newLevel, lastUpdated: new Date() },
      })
    }
    await tx.pointsTransaction.create({
      data: {
        teamId,
        points,
        reason,
        referenceType: referenceType || null,
        referenceId: referenceId || null,
      },
    })
    return { newTotal, newLevel, leveledUp: newLevel > oldLevel }
  })
}

export async function deductPoints(
  teamId: string,
  points: number,
  reason: string,
  referenceType?: string,
  referenceId?: string,
): Promise<{ newTotal: number; newLevel: number }> {
  return db.$transaction(async (tx) => {
    const existing = await tx.teamPoints.findUnique({ where: { teamId } })
    const balance = existing?.points || 0
    const actual = Math.min(points, Math.max(0, balance))
    const newTotal = Math.max(0, balance - actual)
    const newLevel = calculateLevel(newTotal)
    if (existing) {
      await tx.teamPoints.update({
        where: { teamId },
        data: {
          points: { decrement: actual },
          level: newLevel,
          lastUpdated: new Date(),
        },
      })
    }
    await tx.pointsTransaction.create({
      data: {
        teamId,
        points: actual === 0 ? 0 : -actual,
        reason,
        referenceType: referenceType || null,
        referenceId: referenceId || null,
      },
    })
    return { newTotal, newLevel }
  })
}

export async function getTeamPoints(teamId: string) {
  const points = await db.teamPoints.findUnique({ where: { teamId } })
  if (!points) {
    return {
      points: 0,
      level: 1,
      ...getLevelInfo(1),
      progress: 0,
      transactions: [],
    }
  }

  // Level is derived from points; the stored column is never trusted.
  const level = calculateLevel(points.points)
  const levelInfo = getLevelInfo(level)
  const rawProgress =
    level >= LEVEL_TABLE.length
      ? 100
      : ((points.points - levelInfo.minPoints) /
          (levelInfo.nextPoints - levelInfo.minPoints)) *
        100
  const progress = Math.min(100, Math.max(0, rawProgress))

  const transactions = await db.pointsTransaction.findMany({
    where: { teamId },
    orderBy: { createdAt: 'desc' },
    take: 20,
  })

  return {
    ...points,
    level,
    ...levelInfo,
    progress,
    transactions,
  }
}
