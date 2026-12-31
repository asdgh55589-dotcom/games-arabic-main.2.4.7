import type { NextRequest } from 'next/server'
import { setCacheControl, withETag } from '@/lib/api-cache'
import { internalError } from '@/lib/api-response'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { withReadObserveHeaders } from '@/lib/read-observe'
import { buildTrialTeams, type TeamListItem } from '@/lib/team-list'
import { compareByRating } from '@/lib/team-rating'
import { getTeamRatings } from '@/lib/team-rating-db'
import { TRIAL_MODE } from '@/lib/trial-data'

/** كم تعريبًا نقرأه لتجميع أغلفة الفرق (الأكثر تحميلًا أولًا). */
const COVER_SCAN = 2000
const COVER_LIMIT = 3

// GET /api/teams — قائمة بكل فرق التعريب مع تقييمها وأغلفة تعريباتها
export async function GET(req: NextRequest) {
  try {
    const headers = new Headers()
    // تقييم الفريق يُحسب لحظة الطلب، ولا نخزّنه: max-age=0 يخلي المتصفح يعيد
    // التحقق كل مرة (ETag يرد 304 لو مفيش تغيير) فيظهر التقييم الجديد فورًا.
    setCacheControl(headers, { type: 'public', maxAge: 0, swr: 0 })

    if (TRIAL_MODE) {
      return withReadObserveHeaders(req, await withETag(req, { data: buildTrialTeams() }, { headers }))
    }

    const teams = await db.team.findMany({
      where: { archivedAt: null },
      orderBy: [{ order: 'asc' }, { modCount: 'desc' }],
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        logoUrl: true,
        bannerUrl: true,
        isFeatured: true,
        isOfficial: true,
        modCount: true,
      },
    })

    const ids = teams.map((team) => team.id)

    // تقييم الفريق من التقييمات الفردية على تعريباته (متوسط عادي، لا متوسط متوسطات)،
    // والتحميلات والإعجابات مجموع تعريباته.
    const ratings = await getTeamRatings(ids)
    const stats = ids.length
      ? await db.mod.groupBy({
          by: ['teamId'],
          where: { teamId: { in: ids } },
          _sum: { downloads: true, endorsements: true },
        })
      : []

    // أغلفة أعلى ثلاثة تعريبات لكل فريق: قراءة واحدة مرتّبة بالتحميلات ثم
    // نأخذ أول ثلاثة لكل فريق. الفرق التي لا يظهر لها تعريب داخل هذه القراءة
    // تظهر بلا أغلفة بدل أن نُثقل الصفحة باستعلام لكل فريق.
    const covers = ids.length
      ? await db.mod.findMany({
          where: { teamId: { in: ids } },
          select: { teamId: true, thumbnailUrl: true },
          orderBy: { downloads: 'desc' },
          take: COVER_SCAN,
        })
      : []

    const statByTeam = new Map(stats.map((row) => [row.teamId ?? '', row]))
    const coversByTeam = new Map<string, string[]>()
    for (const cover of covers) {
      if (!cover.teamId || !cover.thumbnailUrl) continue
      const list = coversByTeam.get(cover.teamId) ?? []
      if (list.length >= COVER_LIMIT) continue
      list.push(cover.thumbnailUrl)
      coversByTeam.set(cover.teamId, list)
    }

    const data: TeamListItem[] = teams.map((team) => {
      const stat = statByTeam.get(team.id)
      const rating = ratings.get(team.id)
      return {
        ...team,
        rating: rating?.rating ?? 0,
        percent: rating?.percent ?? 0,
        reviews: rating?.reviews ?? 0,
        downloads: stat?._sum.downloads ?? 0,
        likes: stat?._sum.endorsements ?? 0,
        covers: coversByTeam.get(team.id) ?? [],
      }
    })

    // ?sort=rating — الأعلى تقييمًا أولًا، والتعادل لصاحب التقييمات الأكثر، وبلا تقييمات آخرًا
    if (req.nextUrl.searchParams.get('sort') === 'rating') {
      data.sort((a, b) =>
        compareByRating(
          { rating: a.rating, reviews: a.reviews, percent: a.percent },
          { rating: b.rating, reviews: b.reviews, percent: b.percent },
        ),
      )
    }

    return withReadObserveHeaders(req, await withETag(req, { data }, { headers }))
  } catch (err) {
    logger.error('[api/teams] failed:', err)
    return internalError('Failed to fetch teams')
  }
}
