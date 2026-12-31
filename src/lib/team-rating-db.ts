import { db } from '@/lib/db'
import { RATED_MOD_FILTER, type TeamRatingSummary } from '@/lib/team-rating'

/**
 * تقييم فريق واحد أو أكثر في استعلامين: مجموع نجوم كل تعريب وعدد تقييماته،
 * ثم ربط كل تعريب بفريقه. المجموع يُقسم على العدد الكلي، فلا يحدث متوسط متوسطات.
 */
export async function getTeamRatings(
  teamIds: string[],
): Promise<Map<string, TeamRatingSummary>> {
  const result = new Map<string, TeamRatingSummary>()
  if (teamIds.length === 0) return result

  const perMod = await db.modRating.groupBy({
    by: ['modId'],
    where: { mod: { teamId: { in: teamIds }, ...RATED_MOD_FILTER } },
    _sum: { rating: true },
    _count: { rating: true },
  })
  if (perMod.length === 0) return result

  const mods = await db.mod.findMany({
    where: { id: { in: perMod.map((row) => row.modId) } },
    select: { id: true, teamId: true },
  })
  const teamByMod = new Map(mods.map((mod) => [mod.id, mod.teamId]))

  const totals = new Map<string, { sum: number; count: number }>()
  for (const row of perMod) {
    const teamId = teamByMod.get(row.modId)
    if (!teamId) continue
    const current = totals.get(teamId) ?? { sum: 0, count: 0 }
    current.sum += row._sum.rating ?? 0
    current.count += row._count.rating
    totals.set(teamId, current)
  }

  for (const [teamId, value] of totals) {
    const rating = value.count > 0 ? value.sum / value.count : 0
    result.set(teamId, {
      rating,
      reviews: value.count,
      percent: Math.round((rating / 5) * 100),
    })
  }
  return result
}
