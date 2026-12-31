import { TRIAL_ALL } from '@/lib/trial-data'

/**
 * شكل صف الفريق في صفحة «فرق التعريب».
 *
 * الحقول الإضافية (rating / reviews / downloads / covers) مشتقة من تعريبات
 * الفريق نفسه، لأن جدول Team لا يحمل تقييمًا مستقلًا: التقييم متوسط تقييمات
 * تعريبات الفريق مرجّحًا بعدد المقيّمين، والمراجعات مجموع عدد المقيّمين،
 * والأغلفة أعلى ثلاثة تعريبات للفريق حسب التحميلات.
 */
export interface TeamListItem {
  id: string
  slug: string
  name: string
  description: string
  logoUrl: string
  bannerUrl: string
  isFeatured: boolean
  isOfficial: boolean
  modCount: number
  /** متوسط تقييم تعريبات الفريق (0-5) — صفر يعني لا تقييمات بعد */
  rating: number
  /** النسبة المئوية محسوبة من المتوسط قبل التقريب */
  percent: number
  /** مجموع عدد المقيّمين على تعريبات الفريق */
  reviews: number
  /** مجموع تحميلات تعريبات الفريق */
  downloads: number
  /** مجموع إعجابات (endorsements) تعريبات الفريق */
  likes: number
  /** حتى ثلاثة أغلفة لتعريبات الفريق */
  covers: string[]
}

const COVER_LIMIT = 3

/**
 * أغلفة المعاينة: صور من أصول المشروع نفسه (public/cards) لأن صور بيانات
 * التجربة (public/trial/real) غير موجودة في المستودع. تُستخدم في المعاينة فقط،
 * وفي الإنتاج تأتي الأغلفة من أغلفة تعريبات الفريق الحقيقية.
 */
export const TRIAL_COVERS = [
  '/cards/assassins-creed-syndicate-2015.webp',
  '/cards/bioshock-infinite-2013.webp',
  '/cards/life-is-strange-2015.webp',
  '/cards/assassins-creed-syndicate-2015-mvnmxv6o.webp',
  '/cards/bioshock-infinite-2013-mvy477iq.webp',
  '/cards/bioshock-infinite-2013-mvy47upx.webp',
]

/**
 * بوستر وشعار الفريق في المعاينة: صور أفقية للبوستر (نسبة قريبة من بانر صفحة
 * الفريق) وصور رأسية للشعار (الصندوق الرأسي أعلى الصفحة)، وكلها من public/cards.
 * في الإنتاج تأتي القيم من Team.bannerUrl و Team.logoUrl.
 */
export const TRIAL_TEAM_BANNERS = [
  '/cards/bioshock-infinite-2013.webp',
  '/cards/life-is-strange-2015.webp',
  '/cards/assassins-creed-syndicate-2015-mvnmxv6o.webp',
]

export const TRIAL_TEAM_LOGOS = [
  '/cards/assassins-creed-syndicate-2015.webp',
  '/cards/bioshock-infinite-2013-mvy477iq.webp',
  '/cards/bioshock-infinite-2013-mvy47upx.webp',
]

/**
 * نسخة المعاينة (TRIAL_MODE): تبني الفرق من بيانات التعريبات التجريبية نفسها
 * بدل قاعدة البيانات، فلا يُختلق اسم فريق ولا رقم من خارج البيانات.
 * تعطي الفرق الخمسة الموجودة في العيّنة فقط، وليست قائمة الإنتاج.
 */
export function buildTrialTeams(): TeamListItem[] {
  const byTeam = new Map<string, typeof TRIAL_ALL>()
  for (const mod of TRIAL_ALL) {
    const key = mod.translationTeam || 'مترجم مستقل'
    const list = byTeam.get(key) ?? []
    list.push(mod)
    byTeam.set(key, list)
  }

  return [...byTeam.entries()].map(([name, mods], index) => {
    const rated = mods.filter((m) => m.rating > 0 && m.ratingCount > 0)
    const reviews = rated.reduce((sum, m) => sum + m.ratingCount, 0)
    const weighted = rated.reduce((sum, m) => sum + m.rating * m.ratingCount, 0)

    return {
      id: `trial-team-${index}`,
      slug: `trial-team-${index}`,
      name,
      description: '',
      logoUrl: TRIAL_TEAM_LOGOS[index % TRIAL_TEAM_LOGOS.length],
      bannerUrl: TRIAL_TEAM_BANNERS[index % TRIAL_TEAM_BANNERS.length],
      isFeatured: index === 0,
      isOfficial: mods.some((m) => m.translationType === 'official'),
      modCount: mods.length,
      rating: reviews > 0 ? weighted / reviews : 0,
      percent: reviews > 0 ? Math.round((weighted / reviews / 5) * 100) : 0,
      reviews,
      downloads: mods.reduce((sum, m) => sum + m.downloads, 0),
      likes: mods.reduce((sum, m) => sum + m.endorsements, 0),
      covers: [0, 1, 2].map(
        (offset) => TRIAL_COVERS[(index + offset) % TRIAL_COVERS.length],
      ),
    }
  })
}
