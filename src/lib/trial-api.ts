import { PLATFORMS } from '@/lib/constants'
import { TRIAL_COVERS } from '@/lib/team-list'
import { TRIAL_ALL, TRIAL_BY_PLATFORM, TRIAL_PLATFORM_KEYS, TRIAL_STATS } from '@/lib/trial-data'
import type { GameSummary, ModSummary, SeriesSummary } from '@/lib/types'

/**
 * نسخة المعاينة (TRIAL_MODE): نفس أشكال بيانات الإنتاج لكن من بيانات التجربة،
 * حتى تعمل الصفحة الرئيسية وقوائم الألعاب والسلاسل والأقسام بدون قاعدة بيانات.
 * لا يُستدعى أي شيء هنا إلا عندما يكون TRIAL_MODE مفعّلًا.
 */

const SECTION_ICONS: Record<string, string> = {
  PC: 'Monitor',
  ANDROID: 'Smartphone',
  NS: 'Gamepad2',
  X360: 'Gamepad2',
}

const SECTION_COLORS: Record<string, string> = {
  PC: '#3b82f6',
  X360: '#22c55e',
  NS: '#ef4444',
  PS5: '#6366f1',
  PS4: '#6366f1',
  PS3: '#6366f1',
  PS2: '#6366f1',
  PS1: '#6366f1',
  ANDROID: '#10b981',
}

function trialSlug(value: string): string {
  const base = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || 'trial'
}

/**
 * صور المعاينة: ملفات /trial/real غير موجودة في المستودع، فنستبدل أغلفة
 * التعريبات بأصول المشروع نفسها (public/cards) بنفس ترتيب الكروت.
 */
function withCover(mod: ModSummary, index: number): ModSummary {
  const cover = TRIAL_COVERS[index % TRIAL_COVERS.length]
  return { ...mod, thumbnailUrl: cover, imageUrl: cover }
}

/** أقسام المنصات كما يعرضها الموقع في القائمة والفلترة. */
export function trialSections() {
  return PLATFORMS.map((platform, index) => ({
    id: `trial-section-${platform.key.toLowerCase()}`,
    slug: platform.key.toLowerCase(),
    name: platform.arabicLabel,
    nameEn: platform.label,
    key: platform.key,
    icon: SECTION_ICONS[platform.key] ?? 'Gamepad2',
    color: SECTION_COLORS[platform.key] ?? '#6b7280',
    order: index,
  }))
}

/** كل لعبة في بيانات التجربة، بشكل GameSummary نفسه. */
export function trialGames(): GameSummary[] {
  return TRIAL_ALL.map((mod, index) => ({
    id: `trial-game-${index}`,
    slug: mod.game.slug,
    name: mod.game.name,
    tagline: mod.headline,
    thumbnailUrl: TRIAL_COVERS[index % TRIAL_COVERS.length],
    bannerUrl: TRIAL_COVERS[(index + 2) % TRIAL_COVERS.length],
    logoUrl: null,
    category: mod.category?.name ?? 'Gameplay',
    platform: mod.game.platform,
    releaseYear: 2024 + (index % 3),
    modCount: 1,
    totalDownloads: mod.downloads,
    totalEndorsements: mod.endorsements,
    featured: index % 25 === 2,
    createdAt: mod.createdAt,
    updatedAt: mod.updatedAt,
  }))
}

/** السلاسل مجمّعة من أسماء السلاسل الموجودة في بيانات التجربة نفسها. */
export function trialSeries() {
  const grouped = new Map<string, { count: number; downloads: number; endorsements: number }>()
  for (const mod of TRIAL_ALL) {
    const name = (mod.series || '').trim()
    if (!name) continue
    const current = grouped.get(name) ?? { count: 0, downloads: 0, endorsements: 0 }
    current.count += 1
    current.downloads += mod.downloads
    current.endorsements += mod.endorsements
    grouped.set(name, current)
  }
  return [...grouped.entries()].map(([name, totals], index) => ({
    id: `trial-series-${index}`,
    slug: trialSlug(name),
    name,
    description: `سلسلة ${name} — تعريبات عربية كاملة بمراجعة لغوية قبل النشر.`,
    bannerUrl: TRIAL_COVERS[index % TRIAL_COVERS.length],
    logoUrl: null,
    color: '#38bdf8',
    isFeatured: index < 3,
    isOfficial: false,
    modCount: totals.count,
    totalDownloads: totals.downloads,
    totalEndorsements: totals.endorsements,
  }))
}

/** حمولة الصفحة الرئيسية بنفس مفاتيح HomeData. */
export function trialHomeData() {
  const latestMods: ModSummary[] = []
  for (let round = 0; round < 2; round++) {
    for (const platform of TRIAL_PLATFORM_KEYS) {
      const mod = TRIAL_BY_PLATFORM[platform]?.[round]
      if (mod) latestMods.push(mod)
    }
  }
  const topSeries: SeriesSummary[] = trialSeries()
    .sort((a, b) => b.modCount - a.modCount)
    .slice(0, 6)
    .map((series) => ({
      name: series.name,
      slug: series.slug,
      count: series.modCount,
      downloads: series.totalDownloads,
      endorsements: series.totalEndorsements,
      thumbnailUrl: series.bannerUrl,
    }))

  return {
    stats: {
      games: TRIAL_STATS.games,
      mods: TRIAL_STATS.mods,
      downloads: TRIAL_STATS.downloads,
      endorsements: TRIAL_STATS.endorsements,
      users: 4820,
    },
    featuredGames: trialGames()
      .filter((game) => game.featured)
      .slice(0, 8),
    trendingMods: TRIAL_ALL.filter((mod) => mod.isTrending)
      .slice(0, 10)
      .map(withCover),
    latestMods: latestMods.map(withCover),
    topEndorsed: [...TRIAL_ALL]
      .sort((a, b) => b.endorsements - a.endorsements)
      .slice(0, 10)
      .map(withCover),
    topSeries,
    modsByPlatform: Object.fromEntries(
      TRIAL_PLATFORM_KEYS.map((key) => [
        key,
        (TRIAL_BY_PLATFORM[key] ?? []).map(withCover),
      ]),
    ),
  }
}
