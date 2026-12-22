import type { NextRequest } from 'next/server'
import { forbidden, internalError, notFound, ok } from '@/lib/api-response'
import { parsePagination } from '@/lib/api-utils'
import { getOptionalSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { withReadObserveHeaders } from '@/lib/read-observe'

interface RouteParams {
  params: Promise<{ username: string }>
}

// GET /api/users/[username]/activity — آخر النشاطات + إحصائيات شهرية
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { username } = await params
    const viewer = await getOptionalSession()
    const { searchParams } = new URL(req.url)
    const { limit } = parsePagination(null, searchParams.get('limit'), { limit: 20, maxLimit: 50 })

    const user = await db.user.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
      select: { id: true, profileVisibility: true },
    })
    if (!user) {
      return notFound()
    }

    const isOwner = viewer?.id === user.id

    if (!isOwner && user.profileVisibility !== 'everyone') {
      if (user.profileVisibility === 'nobody') {
        return forbidden('Private activity')
      }

      if (!viewer) {
        return forbidden('Followers only')
      }

      const follow = await db.follow.findFirst({
        where: {
          followerId: viewer.id,
          followingId: user.id,
        },
        select: { id: true },
      })

      if (!follow) {
        return forbidden('Followers only')
      }
    }

    // آخر التعليقات — فقط على تعريبات منشورة (GAM-8/A1-F1).
    const comments = await db.modComment.findMany({
      where: { userId: user.id, mod: { workflowStatus: 'PUBLISHED' } },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        text: true,
        createdAt: true,
        mod: { select: { name: true, headline: true, slug: true } },
      },
    })

    // آخر التعريبات — المنشورة فقط (GAM-8/A1-F1).
    const mods = await db.mod.findMany({
      where: { authorId: user.id, workflowStatus: 'PUBLISHED' },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: {
        id: true,
        name: true,
        headline: true,
        slug: true,
        thumbnailUrl: true,
        downloads: true,
        endorsements: true,
        createdAt: true,
      },
    })

    // آخر تعديلات التعريبات — المنشورة فقط (GAM-8/A1-F1).
    const modEdits = await db.mod.findMany({
      where: { authorId: user.id, workflowStatus: 'PUBLISHED' },
      orderBy: { updatedAt: 'desc' },
      take: 5,
      select: {
        id: true,
        name: true,
        headline: true,
        slug: true,
        thumbnailUrl: true,
        updatedAt: true,
      },
    })

    // آخر التوصيات التي قدمها المستخدم — فقط على تعريبات منشورة (GAM-8/A1-F1).
    const endorsements = await db.endorsement.findMany({
      where: { userId: user.id, mod: { workflowStatus: 'PUBLISHED' } },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        value: true,
        createdAt: true,
        mod: { select: { name: true, headline: true, slug: true, thumbnailUrl: true } },
      },
    })

    // إحصائيات شهرية (آخر 6 أشهر)
    const sixMonthsAgo = new Date()
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)

    const [monthlyComments, monthlyMods, monthlyEndorsements] = await Promise.all([
      db.modComment.findMany({
        where: { userId: user.id, createdAt: { gte: sixMonthsAgo } },
        select: { createdAt: true },
      }),
      db.mod.findMany({
        where: { authorId: user.id, createdAt: { gte: sixMonthsAgo } },
        select: { createdAt: true },
      }),
      db.endorsement.findMany({
        where: { userId: user.id, createdAt: { gte: sixMonthsAgo } },
        select: { createdAt: true },
      }),
    ])

    // تجميع البيانات الشهرية
    const monthlyStatsMap: Record<
      string,
      { month: string; comments: number; mods: number; endorsements: number }
    > = {}

    // تهيئة الأشهر последние 6 أشهر
    for (let i = 5; i >= 0; i--) {
      const d = new Date()
      d.setMonth(d.getMonth() - i)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      monthlyStatsMap[key] = { month: key, comments: 0, mods: 0, endorsements: 0 }
    }

    // حساب التعليقات الشهرية
    monthlyComments.forEach((c) => {
      const d = new Date(c.createdAt)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      if (monthlyStatsMap[key]) monthlyStatsMap[key].comments++
    })

    // حساب التعريبات الشهرية
    monthlyMods.forEach((m) => {
      const d = new Date(m.createdAt)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      if (monthlyStatsMap[key]) monthlyStatsMap[key].mods++
    })

    // حساب التأييدات الشهرية
    monthlyEndorsements.forEach((e) => {
      const d = new Date(e.createdAt)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      if (monthlyStatsMap[key]) monthlyStatsMap[key].endorsements++
    })

    const monthlyStats = Object.values(monthlyStatsMap).sort((a, b) =>
      a.month.localeCompare(b.month),
    )

    return withReadObserveHeaders(
      req,
      ok(
        { comments, mods, modEdits, endorsements, monthlyStats },
        { headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' } },
      ),
    )
  } catch (err) {
    logger.error('[activity GET] failed:', err)
    return internalError('Failed')
  }
}
