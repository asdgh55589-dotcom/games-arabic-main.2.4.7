import type { NextRequest } from 'next/server'
import { setCacheControl, withETag } from '@/lib/api-cache'
import { internalError } from '@/lib/api-response'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { withReadObserveHeaders } from '@/lib/read-observe'
import { buildTrialTeams, type TeamListItem } from '@/lib/team-list'
import { TRIAL_MODE } from '@/lib/trial-data'

/** كم تعريبًا نقرأه لتجميع أغلفة الفرق (الأكثر تحميلًا أولًا). */
const COVER_SCAN = 2000
const COVER_LIMIT = 3

// GET /api/teams — قائمة بكل فرق التعريب مع تقييمها وأغلفة تعريباتها
export async function GET(req: NextRequest) {
  try {
    const headers = new Headers()
    setCacheControl(headers, { type: 'public', maxAge: 300, swr: 600 })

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

    // تقييم الفريق وعدد المراجعات والتحميلات: تجميع على تعريباته.
    const stats = ids.length
      ? await db.mod.groupBy({
          by: ['teamId'],
          where: { teamId: { in: ids } },
          _avg: { rating: true },
          _sum: { ratingCount: true, downloads: true, endorsements: true },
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
      return {
        ...team,
        rating: stat?._avg.rating ?? 0,
        reviews: stat?._sum.ratingCount ?? 0,
        downloads: stat?._sum.downloads ?? 0,
        likes: stat?._sum.endorsements ?? 0,
        covers: coversByTeam.get(team.id) ?? [],
      }
    })

    return withReadObserveHeaders(req, await withETag(req, { data }, { headers }))
  } catch (err) {
    logger.error('[api/teams] failed:', err)
    return internalError('Failed to fetch teams')
  }
}
