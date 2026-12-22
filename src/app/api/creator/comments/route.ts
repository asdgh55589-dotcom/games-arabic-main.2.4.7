import type { NextRequest } from 'next/server'
import { ok, validationFail } from '@/lib/api-response'
import { parsePagination } from '@/lib/api-utils'
import { requireCreatorStudio } from '@/lib/auth'
import { creatorListComments } from '@/lib/comments/repository'
import { CommentFilterSchema, parseFilterParam } from '@/lib/creator-query'
import { rateLimitMiddleware } from '@/lib/rate-limit'

export async function GET(req: NextRequest) {
  const { user, error } = await requireCreatorStudio(req)
  if (error) return error
  if (!user) return error!

  const limited = await rateLimitMiddleware(req, {
    limit: 60,
    window: 60,
    keyPrefix: `creator:comments:${user.id}`,
  })
  if (limited) return limited

  const { searchParams } = new URL(req.url)
  const { page, limit } = parsePagination(searchParams.get('page'), searchParams.get('limit'), {
    limit: 20,
    maxLimit: 50,
  })

  const filterParsed = parseFilterParam(searchParams, 'filter', CommentFilterSchema, 'all')
  if (!filterParsed.ok) {
    return validationFail('الفلتر غير صالح')
  }
  const filter = filterParsed.value

  const sort = searchParams.get('sort') || 'newest'
  if (!['newest', 'oldest', 'popular'].includes(sort)) {
    return validationFail('الترتيب غير صالح')
  }

  const { comments, total } = await creatorListComments(user.id, { filter, page, limit, sort })

  return ok(
    {
      comments,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    },
    { headers: { 'Cache-Control': 'private, max-age=30' } },
  )
}
