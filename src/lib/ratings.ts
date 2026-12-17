import { db } from '@/lib/db'
import { updateModQualityScore } from '@/lib/quality-score'

/**
 * Recompute a mod's rating aggregates from its ModRating rows.
 * Shared by the public rating route and the admin ratings route so both use
 * the same arithmetic and write the same five fields plus the quality score.
 */
export async function recomputeModRatings(modId: string): Promise<void> {
  const allRatings = await db.modRating.findMany({
    where: { modId },
    select: { rating: true },
  })

  const total = allRatings.reduce((sum, r) => sum + r.rating, 0)
  const count = allRatings.length
  const average = count > 0 ? total / count : 0

  await db.mod.update({
    where: { id: modId },
    data: {
      qualityRatingsCount: count,
      qualityRatingsTotal: total,
      qualityRating: Math.round(average * 10) / 10,
      rating: Math.round(average * 10) / 10,
      ratingCount: count,
    },
  })

  await updateModQualityScore(modId)
}
