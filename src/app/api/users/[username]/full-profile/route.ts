import type { NextRequest } from 'next/server'
import { internalError, notFound, ok } from '@/lib/api-response'
import { parsePagination } from '@/lib/api-utils'
import { getOptionalSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { withRequestLogger } from '@/lib/request-logger'
import { calculateUserTier } from '@/lib/tier-engine'

interface RouteParams {
  params: Promise<{ username: string }>
}

export const GET = withRequestLogger(async (req: NextRequest, { params }: RouteParams, log) => {
  try {
    const { username } = await params
    const { searchParams } = new URL(req.url)
    const { limit } = parsePagination(null, searchParams.get('limit'), { limit: 10, maxLimit: 10 })

    const viewer = await getOptionalSession()

    const user = await db.user.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
      select: {
        id: true,
        username: true,
        displayName: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        bannerUrl: true,
        bio: true,
        websiteUrl: true,
        twitterUrl: true,
        instagramUrl: true,
        tiktokUrl: true,
        youtubeUrl: true,
        githubUrl: true,
        accentColor: true,
        profileVisibility: true,
        hideJoinDate: true,
        role: true,
        tier: true,
        qualityScore: true,
        specialRoles: true,
        joinedAt: true,
        lastLoginAt: true,
        mods: {
          take: limit,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            name: true,
            headline: true,
            slug: true,
            thumbnailUrl: true,
            downloads: true,
            endorsements: true,
            views: true,
            createdAt: true,
            updatedAt: true,
            // شارات التمييز/الرائج/الشائع تعتمد على التواريخ + حقول Until
            featuredLevel: true,
            featuredUntil: true,
            trendingUntil: true,
            popularUntil: true,
            hiddenBadges: true,
            // حقول تقرأها بطاقة التعريب (ModCard) — بدونها كانت تعرض
            // «—» للمشاهدات و«N/A» للمنصة و«Invalid Date» للتاريخ.
            workflowStatus: true,
            scheduledAt: true,
            isOriginalWork: true,
            originalAuthor: true,
            translationTeam: true,
            series: true,
            game: { select: { platform: true, name: true } },
            author: { select: { username: true, avatarUrl: true } },
          },
        },
        _count: {
          select: {
            mods: true,
            endorsements: true,
          },
        },
      },
    })

    if (!user) {
      return notFound()
    }

    const viewerPromise = Promise.resolve(viewer ? { id: viewer.id } : null)

    // FIX: Use aggregate for accurate stats (not capped at 10) — Critical #1, #2
    const agg = await db.mod.aggregate({
      where: { authorId: user.id },
      _sum: { endorsements: true, downloads: true, views: true },
      _count: true,
    })
    const modCount = agg._count
    const totalEndorsements = agg._sum.endorsements || 0
    const totalDownloads = agg._sum.downloads || 0
    const totalViews = agg._sum.views || 0

    // XP calculation (like profile/route.ts) — Critical #3
    const xpPoints = totalDownloads + totalEndorsements
    const xpLevels = [
      { name: 'مبتدئ', nameEn: 'Beginner', max: 100 },
      { name: 'متعلم', nameEn: 'Learner', max: 300 },
      { name: 'ماهر', nameEn: 'Skilled', max: 600 },
      { name: 'محترف', nameEn: 'Professional', max: 1000 },
      { name: 'خبير', nameEn: 'Expert', max: Infinity },
    ]
    const levelIndex = xpLevels.findIndex((l) => xpPoints <= l.max)
    const xpLevel = {
      level: levelIndex + 1,
      name: xpLevels[levelIndex].name,
      nameEn: xpLevels[levelIndex].nameEn,
      points: xpPoints,
    }
    const prevMax = levelIndex > 0 ? xpLevels[levelIndex - 1].max : 0
    const currMax = xpLevels[levelIndex].max
    const xpProgress =
      currMax === Infinity ? 100 : Math.round(((xpPoints - prevMax) / (currMax - prevMax)) * 100)
    const xp = { ...xpLevel, progress: xpProgress }

    const countsPromise = Promise.all([
      db.follow.count({ where: { followingId: user.id } }),
      db.follow.count({ where: { followerId: user.id } }),
      db.modComment.findMany({
        where: {
          OR: [{ userId: user.id }, { parent: { userId: user.id } }],
        },
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          text: true,
          createdAt: true,
          guestName: true,
          parentId: true,
          user: { select: { username: true, avatarUrl: true } },
          mod: { select: { name: true, headline: true, slug: true } },
        },
      }),
    ])

    const resolvedViewer = await viewerPromise

    const followPromise = resolvedViewer
      ? db.follow.findFirst({
          where: {
            followerId: resolvedViewer.id,
            followingId: user.id,
          },
          select: { id: true },
        })
      : Promise.resolve(null)

    const [[followersCount, followingCount, commentsOnMods], follow, tierProgress] =
      await Promise.all([
        countsPromise,
        followPromise,
        // Single comprehensive call: tier progress rides along for eligible
        // roles instead of a second client round-trip.
        ['creator', 'publisher', 'moderator'].includes(user.role)
          ? calculateUserTier(user.id).catch(() => null)
          : Promise.resolve(null),
      ])

    const isFollowing = Boolean(follow)

    const now = new Date()

    // 15 دقيقة بدل 5 لتجنب الظهور offline أثناء التصفح
    const onlineStatus =
      user.lastLoginAt && now.getTime() - user.lastLoginAt.getTime() < 15 * 60 * 1000
        ? 'online'
        : 'offline'

    const badges = [
      {
        id: 'first_mod',
        name: 'مترجم مبتدئ',
        description: 'نشر أول تعريب',
        icon: '🌱',
        earned: modCount >= 1,
      },
      {
        id: 'active_translator',
        name: 'مترجم نشط',
        description: 'نشر 5 تعريبات',
        icon: '⭐',
        earned: modCount >= 5,
      },
      {
        id: 'pro_translator',
        name: 'مترجم محترف',
        description: 'نشر 10 تعريبات',
        icon: '🏆',
        earned: modCount >= 10,
      },
      {
        id: 'endorsement_star',
        name: 'شهادة التميز',
        description: 'حصل على 100 تأييد',
        icon: '🏅',
        earned: totalEndorsements >= 100,
      },
      {
        id: 'top_downloads',
        name: 'الأكثر تحميلاً',
        description: 'حصل على 1000+ تحميل',
        icon: '🚀',
        earned: totalDownloads >= 1000,
      },
    ]

    const response = ok(
      {
        profile: {
          ...user,
          onlineStatus,
          xp,
          stats: {
            mods: agg._count,
            totalDownloads,
            totalEndorsements,
            totalViews,
            followersCount,
            followingCount,
          },
        },
        activity: {
          comments: commentsOnMods,
          mods: user.mods,
        },
        badges,
        follow: {
          isFollowing,
        },
        tierProgress,
      },
      {
        headers: {
          'Cache-Control': 'public, max-age=10, stale-while-revalidate=60',
        },
      },
    )

    return response
  } catch (error) {
    log.error({ err: error }, '[full-profile GET] failed')
    logger.error({ err: error }, '[full-profile GET] failed')
    return internalError('Failed')
  }
}, 'GET /api/users/[username]/full-profile')
