/**
 * تقييم فريق التعريب.
 *
 * جدول Team لا يحمل تقييمًا مستقلًا: تقييم الفريق مشتق من التقييمات الفردية
 * (ModRating) على كل تعريباته المنشورة. الحساب متوسط عادي — مجموع نجوم كل
 * التقييمات ÷ عددها — وليس متوسط متوسطات التعريبات، ولا جمعًا لنسب مئوية.
 *
 * التعريبات المستبعدة: غير المنشورة (workflowStatus != PUBLISHED) والمحذوفة
 * (archivedAt != null).
 */
export interface TeamRatingSummary {
  /** متوسط النجوم قبل التقريب (0-5). صفر يعني لا توجد تقييمات. */
  rating: number
  /** عدد التقييمات الفردية */
  reviews: number
  /** النسبة المئوية محسوبة من المتوسط قبل التقريب */
  percent: number
}

export const EMPTY_TEAM_RATING: TeamRatingSummary = { rating: 0, reviews: 0, percent: 0 }

/** شرط التعريب المحتسب: منشور وغير محذوف */
export const RATED_MOD_FILTER = { workflowStatus: 'PUBLISHED', archivedAt: null } as const

/**
 * متوسط عادي من قائمة تقييمات فردية.
 * تعريب عليه تقييمان (5 و4) وتعريب عليه تقييم واحد (3) ← 12 ÷ 3 = 4.
 */
export function summarizeRatings(ratings: number[]): TeamRatingSummary {
  if (ratings.length === 0) return EMPTY_TEAM_RATING
  const total = ratings.reduce((sum, value) => sum + value, 0)
  const rating = total / ratings.length
  return { rating, reviews: ratings.length, percent: Math.round((rating / 5) * 100) }
}

/** النجوم معروضة بمنزلة عشرية واحدة */
export function roundedStars(summary: TeamRatingSummary): number {
  return Math.round(summary.rating * 10) / 10
}

/** النسبة تُحسب من المتوسط قبل التقريب، وتُعرض كعدد صحيح */
export function ratingPercent(summary: TeamRatingSummary): number {
  return summary.percent
}

/** ترتيب الفرق بالتقييم: الأعلى أولًا، والتعادل لصاحب التقييمات الأكثر، وبلا تقييمات في الآخر */
export function compareByRating(a: TeamRatingSummary, b: TeamRatingSummary): number {
  if (a.reviews === 0 && b.reviews === 0) return 0
  if (a.reviews === 0) return 1
  if (b.reviews === 0) return -1
  if (b.rating !== a.rating) return b.rating - a.rating
  return b.reviews - a.reviews
}

/** مجموع نجوم تعريب واحد وعدد تقييماته، كما يرجعه استعلام التجميع */
export interface ModRatingTotals {
  modId: string
  sum: number
  count: number
}

/**
 * يجمع تقييمات التعريبات في تقييم لكل فريق.
 *
 * يُستدعى بعد استعلامين: مجموع نجوم كل تعريب، وخريطة تعريب ← فريق. الجمع يتم
 * على مستوى التقييم الفردي (مجموع النجوم ÷ عدد التقييمات)، فأي تعديل أو حذف
 * لتقييم، أو نقل تعريب إلى فريق آخر، ينعكس في القراءة التالية تلقائيًا.
 */
export function summarizeTeamRatings(
  perMod: ModRatingTotals[],
  teamByMod: Map<string, string>,
): Map<string, TeamRatingSummary> {
  const totals = new Map<string, { sum: number; count: number }>()
  for (const row of perMod) {
    const teamId = teamByMod.get(row.modId)
    if (!teamId) continue
    const current = totals.get(teamId) ?? { sum: 0, count: 0 }
    current.sum += row.sum
    current.count += row.count
    totals.set(teamId, current)
  }

  const result = new Map<string, TeamRatingSummary>()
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
