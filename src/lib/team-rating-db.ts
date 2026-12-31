import { db } from '@/lib/db'
import {
  RATED_MOD_FILTER,
  summarizeTeamRatings,
  type TeamRatingSummary,
} from '@/lib/team-rating'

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
  // teamId قد يكون null لتعريب غير مرتبط بفريق — يُستبعد بدل أن يُحسب
  const teamByMod = new Map<string, string>()
  for (const mod of mods) {
    if (mod.teamId) teamByMod.set(mod.id, mod.teamId)
  }

  return summarizeTeamRatings(
    perMod.map((row) => ({
      modId: row.modId,
      sum: row._sum.rating ?? 0,
      count: row._count.rating,
    })),
    teamByMod,
  )
}
