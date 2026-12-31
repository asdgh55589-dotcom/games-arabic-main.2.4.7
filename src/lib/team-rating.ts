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
