import type { NextRequest } from 'next/server'
import { internalError, notFound, ok } from '@/lib/api-response'
import { recordTeamView } from '@/lib/counters'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { withReadObserveHeaders } from '@/lib/read-observe'
import { buildTrialTeams, TRIAL_COVERS } from '@/lib/team-list'
import { getTeamRatings } from '@/lib/team-rating-db'
import { TRIAL_ALL, TRIAL_BY_PLATFORM, TRIAL_MODE } from '@/lib/trial-data'

// GET /api/teams/[slug] — تفاصيل فريق
export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  try {
    const { slug } = await params

    // نسخة المعاينة: صفحة الفريق تُبنى من بيانات التعريبات التجريبية نفسها
    if (TRIAL_MODE) {
      const trialTeam = buildTrialTeams().find((item) => item.slug === slug || item.name === slug)
      if (!trialTeam) return notFound()

      // عشر تعريبات في كل قسم (منصة) حتى تظهر كل الأقسام كاملة في تبويب التعريبات
      const teamMods = Object.values(TRIAL_BY_PLATFORM)
        .flatMap((pool) => {
          const own = pool.filter(
            (mod) => (mod.translationTeam || 'مترجم مستقل') === trialTeam.name,
          )
          const others = pool.filter(
            (mod) => (mod.translationTeam || 'مترجم مستقل') !== trialTeam.name,
          )
          return [...own, ...others].slice(0, 10)
        })
        .map((mod, index) => ({
          id: mod.id,
          name: mod.name,
          headline: mod.headline,
          slug: mod.slug,
          // صور المعاينة من أصول المشروع نفسها: ملفات /trial/real غير موجودة في المستودع
          thumbnailUrl: TRIAL_COVERS[index % TRIAL_COVERS.length],
          downloads: mod.downloads,
          endorsements: mod.endorsements,
          views: mod.views,
          game: { platform: mod.game.platform, name: mod.game.name },
        }))

      // أعضاء تجريبيون من مؤلفي التعريبات نفسهم حتى تظهر خانة الأعضاء بحجمها الحقيقي
      const authors = [
        ...new Map(TRIAL_ALL.map((mod) => [mod.author.id, mod.author])).values(),
      ].slice(0, 6)
      const memberships = authors.map((author, index) => ({
        id: `trial-member-${index}`,
        role: index === 0 ? 'leader' : 'member',
        joinedAt: author.joinedAt ?? new Date().toISOString(),
        user: {
          id: author.id,
          username: author.username,
          displayName: author.displayName,
          avatarUrl: author.avatarUrl,
        },
      }))

      const platforms: Record<string, number> = {}
      for (const mod of teamMods) {
        platforms[mod.game.platform] = (platforms[mod.game.platform] || 0) + 1
      }

      return withReadObserveHeaders(
        req,
        ok(
          {
            team: {
              ...trialTeam,
              description:
                trialTeam.description ||
                'فريق يعمل على تعريب الألعاب الكبيرة إلى العربية ترجمة كاملة، مع مراجعة لغوية قبل النشر وتحديثات مستمرة بعد كل تحديث للعبة.',
              websiteUrl: 'https://games-arabic.com',
              discordUrl: 'https://discord.gg/gamesarabic',
              telegramUrl: '',
              ownerId: null,
              hiddenTabs: '',
              createdAt: new Date().toISOString(),
              updatedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 3).toISOString(),
              memberships,
              mods: teamMods,
              contactLinks: [
                {
                  id: 'trial-link-1',
                  type: 'telegram',
                  label: 'تيليجرام',
                  url: 'https://t.me/gamesarabic',
                  order: 0,
                },
                {
                  id: 'trial-link-2',
                  type: 'youtube',
                  label: 'يوتيوب',
                  url: 'https://youtube.com/@gamesarabic',
                  order: 1,
                },
                {
                  id: 'trial-link-3',
                  type: 'twitter',
                  label: 'إكس',
                  url: 'https://x.com/gamesarabic',
                  order: 2,
                },
                {
                  id: 'trial-link-4',
                  type: 'facebook',
                  label: 'فيسبوك',
                  url: 'https://facebook.com/gamesarabic',
                  order: 3,
                },
                {
                  id: 'trial-link-5',
                  type: 'instagram',
                  label: 'إنستجرام',
                  url: 'https://instagram.com/gamesarabic',
                  order: 4,
                },
                {
                  id: 'trial-link-6',
                  type: 'mail',
                  label: 'البريد',
                  url: 'mailto:team@games-arabic.com',
                  order: 5,
                },
              ],
              customTabs: [
                {
                  id: 'trial-custom-tab-1',
                  title: 'قواعد الفريق',
                  content:
                    '## قواعد الانضمام\n\n- خبرة سنة على الأقل في تعريب الألعاب\n- مراجعة لغوية كاملة قبل النشر\n- الالتزام بمواعيد التسليم المتفق عليها',
                  order: 0,
                  visible: true,
                },
              ],
              achievements: [
                {
                  id: 'trial-achievement-1',
                  earnedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 40).toISOString(),
                  progress: 100,
                  achievement: {
                    id: 'trial-ach-1',
                    name: 'Team of the Year',
                    nameAr: 'فريق العام',
                    descriptionAr: 'أكثر فريق تحقيقًا للتحميلات خلال العام',
                    icon: 'Trophy',
                    category: 'community',
                    points: 500,
                  },
                },
                {
                  id: 'trial-achievement-2',
                  earnedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 120).toISOString(),
                  progress: 100,
                  achievement: {
                    id: 'trial-ach-2',
                    name: '100 Translations',
                    nameAr: 'مئة تعريب منشور',
                    descriptionAr: 'إتمام مئة تعريب منشور على المنصة',
                    icon: 'Medal',
                    category: 'production',
                    points: 300,
                  },
                },
                {
                  id: 'trial-achievement-3',
                  earnedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 15).toISOString(),
                  progress: 60,
                  achievement: {
                    id: 'trial-ach-3',
                    name: 'Quality Review',
                    nameAr: 'جودة الترجمة',
                    descriptionAr: 'مراجعة لغوية كاملة قبل النشر',
                    icon: 'Award',
                    category: 'quality',
                    points: 200,
                  },
                },
              ],
              points: { points: 1250, level: 4 },
              stats: {
                totalDownloads: teamMods.reduce((sum, mod) => sum + mod.downloads, 0),
                totalEndorsements: teamMods.reduce((sum, mod) => sum + mod.endorsements, 0),
                totalViews: teamMods.reduce((sum, mod) => sum + mod.views, 0),
                profileViews: 48312,
                memberCount: memberships.length,
                modCount: teamMods.length,
                followersCount: 1284,
                platforms,
                roleBreakdown: {},
                rating: trialTeam.rating,
                ratingPercent: trialTeam.percent,
                ratingCount: trialTeam.reviews,
              },
            },
          },
          { headers: { 'Cache-Control': 'public, max-age=0, must-revalidate' } },
        ),
      )
    }
    // fallback بالاسم — روابط قديمة من الرشد/الرئيسية كانت تنشر الاسم مش الslug
    const team = await db.team.findFirst({
      where: { OR: [{ slug }, { name: slug }], archivedAt: null },
      include: {
        memberships: {
          orderBy: { joinedAt: 'desc' },
          include: {
            user: { select: { id: true, username: true, displayName: true, avatarUrl: true } },
          },
        },
        contactLinks: { orderBy: { order: 'asc' } },
        customTabs: { where: { visible: true }, orderBy: { order: 'asc' } },
        achievements: { include: { achievement: true }, orderBy: { earnedAt: 'desc' } },
        points: true,
        mods: {
          // Public team page: PUBLISHED only (GAM-8/A1-F1).
          where: { workflowStatus: 'PUBLISHED' },
          select: {
            id: true,
            name: true,
            headline: true,
            slug: true,
            thumbnailUrl: true,
            downloads: true,
            endorsements: true,
            views: true,
            game: { select: { platform: true, name: true } },
          },
          orderBy: { downloads: 'desc' },
          take: 50,
        },
        _count: { select: { mods: true, memberships: true, follows: true } },
      },
    })

    if (!team) {
      return notFound()
    }

    // Fire-and-forget: مشاهدات صفحة الفريق مع dedup (user 24h / IP+UA 1h، bots مرفوضة)
    recordTeamView(team.id, req, db).catch((err) => {
      logger.error('[api/teams/[slug]] failed to record team view:', err)
    })

    // إعادة القراءة بعد التسجيل قد تكون قديمة بثانية — مقبول لعداد عرض فقط
    const totalDownloads = team.mods.reduce((sum, m) => sum + m.downloads, 0)
    const totalEndorsements = team.mods.reduce((sum, m) => sum + m.endorsements, 0)
    const totalViews = team.mods.reduce((sum, m) => sum + m.views, 0)

    // تقييم الفريق من التقييمات الفردية على تعريباته المنشورة
    const ratingSummary = (await getTeamRatings([team.id])).get(team.id)

    const platforms: Record<string, number> = {}
    for (const mod of team.mods) {
      const p = mod.game?.platform
      if (p) platforms[p] = (platforms[p] || 0) + 1
    }

    const roleBreakdown: Record<string, number> = {}
    for (const m of team.memberships) {
      roleBreakdown[m.role] = (roleBreakdown[m.role] || 0) + 1
    }

    return withReadObserveHeaders(
      req,
      ok(
        {
          team: {
            ...team,
            stats: {
              totalDownloads,
              totalEndorsements,
              totalViews,
              profileViews: team.views, // مشاهدات صفحة الفريق نفسها
              memberCount: team._count.memberships,
              modCount: team._count.mods,
              followersCount: team._count.follows,
              platforms,
              roleBreakdown,
              rating: ratingSummary?.rating ?? 0,
              ratingPercent: ratingSummary?.percent ?? 0,
              ratingCount: ratingSummary?.reviews ?? 0,
            },
          },
        },
        {
          // تقييم الفريق يُحسب لحظة الطلب — لا نخزّنه حتى يظهر أي تعديل فورًا
          headers: {
            'Cache-Control': 'public, max-age=0, must-revalidate',
          },
        },
      ),
    )
  } catch (err) {
    logger.error('[api/teams/[slug]] failed:', err)
    return internalError('Failed')
  }
}
