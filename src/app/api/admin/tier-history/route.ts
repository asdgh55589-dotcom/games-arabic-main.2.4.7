import { parsePagination } from '@/lib/api-utils'
import type { NextRequest } from 'next/server'
import { internalError, okPaginated } from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'

export async function GET(request: NextRequest) {
  try {
    await requireAdmin()
    const { searchParams } = new URL(request.url)
    const { page, limit } = parsePagination(searchParams.get('page'), searchParams.get('limit'), {
      limit: 50,
      maxLimit: 100,
    })
    const skip = (page - 1) * limit

    const [history, total] = await Promise.all([
      db.tierHistory.findMany({
        include: { user: { select: { username: true, avatarUrl: true } } },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      db.tierHistory.count(),
    ])

    return okPaginated(
      { history },
      { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    )
  } catch (err) {
    return internalError('خطأ في الخادم')
  }
}
