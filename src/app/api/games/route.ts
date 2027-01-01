import type { NextRequest } from 'next/server'
import { setCacheControl, withETag } from '@/lib/api-cache'
import { pickSort, serialize } from '@/lib/api-utils'
import { db } from '@/lib/db'
import { trialGames } from '@/lib/trial-api'
import { TRIAL_MODE } from '@/lib/trial-data'

const SORTS = ['popular', 'mods', 'name', 'newest'] as const
type Sort = (typeof SORTS)[number]

const ORDER_BY: Record<Sort, Record<string, 'desc' | 'asc'>> = {
  popular: { totalDownloads: 'desc' },
  mods: { modCount: 'desc' },
  name: { name: 'asc' },
  newest: { createdAt: 'desc' },
}

// GET /api/games - list games, optionally filtered
//
// This endpoint is fetched on every page load (for the navbar dropdown) and
// the data changes rarely, so we cache it for 60 seconds in the browser.
// The `stale-while-revalidate` directive lets the browser serve a cached
// response immediately while fetching a fresh one in the background.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  const featured = searchParams.get('featured')
  const category = searchParams.get('category')
  const platform = searchParams.get('platform')
  const search = searchParams.get('search')?.trim() || null
  const sort = pickSort(searchParams.get('sort'), SORTS, 'popular')

  const where: Record<string, unknown> = {}
  if (featured === 'true') where.featured = true
  if (category) where.category = category
  if (platform) where.platform = platform
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { tagline: { contains: search } },
      { description: { contains: search } },
    ]
  }

  // نسخة المعاينة: قائمة الألعاب من بيانات التجربة بنفس الفلاتر والترتيب
  if (TRIAL_MODE) {
    let trialList = trialGames()
    if (featured === 'true') trialList = trialList.filter((game) => game.featured)
    if (category) trialList = trialList.filter((game) => game.category === category)
    if (platform) trialList = trialList.filter((game) => game.platform === platform)
    if (search) {
      const query = search.toLowerCase()
      trialList = trialList.filter(
        (game) =>
          game.name.toLowerCase().includes(query) ||
          (game.tagline || '').toLowerCase().includes(query),
      )
    }
    if (sort === 'name') trialList.sort((a, b) => a.name.localeCompare(b.name))
    else if (sort === 'newest')
      trialList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    else if (sort === 'mods') trialList.sort((a, b) => b.modCount - a.modCount)
    else trialList.sort((a, b) => b.totalDownloads - a.totalDownloads)

    const trialHeaders = new Headers()
    setCacheControl(trialHeaders, { type: 'public', maxAge: 60, swr: 300 })
    return withETag(req, { data: serialize(trialList) }, { headers: trialHeaders })
  }

  const games = await db.game.findMany({
    where,
    orderBy: ORDER_BY[sort],
    include: { _count: { select: { mods: true } } },
  })

  // Phase 3: ETag + Vary (TTL preserved: 60s fresh, 300s stale).
  // Only apply to non-filtered lists (search/featured/category queries are
  // less cache-friendly since they vary by query string — but the browser
  // keys cache by full URL anyway, so this is safe).
  const headers = new Headers()
  setCacheControl(headers, { type: 'public', maxAge: 60, swr: 300 })
  return withETag(req, { data: serialize(games) }, { headers })
}
