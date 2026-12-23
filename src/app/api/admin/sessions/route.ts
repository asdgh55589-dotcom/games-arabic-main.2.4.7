import type { Prisma } from '@prisma/client'
import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { forbidden, internalError, ok, unauthorized, validationFail } from '@/lib/api-response'
import { parsePagination } from '@/lib/api-utils'
import { authErrorStatus, requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'

export async function GET(req: NextRequest) {
  try {
    await requireAdmin()
  } catch (err) {
    const status = authErrorStatus(err)
    if (status === 401) return unauthorized('Unauthorized')
    return forbidden('Forbidden')
  }

  try {
    const { searchParams } = new URL(req.url)
    const { page, limit } = parsePagination(searchParams.get('page'), searchParams.get('limit'), {
      limit: 50,
      maxLimit: 100,
    })
    const search = searchParams.get('search')?.trim() || ''
    const device = searchParams.get('device')?.trim() || ''
    const time = searchParams.get('time')?.trim() || '' // hour|day|week

    const where: Prisma.SessionWhereInput = {
      expiresAt: { gt: new Date() }, // نشط فقط
    }

    if (time === 'hour') {
      where.createdAt = { gte: new Date(Date.now() - 60 * 60 * 1000) }
    } else if (time === 'day') {
      where.createdAt = { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
    } else if (time === 'week') {
      where.createdAt = { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) }
    }

    if (device) {
      // فلترة حسب UA يحتوي كلمة
      where.userAgent = { contains: device, mode: 'insensitive' }
    }

    if (search) {
      // بحث بالمستخدم (username/email) عبر علاقة User
      where.user = {
        OR: [
          { username: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { displayName: { contains: search, mode: 'insensitive' } },
        ],
      }
    }

    const [total, sessions, allForStats] = await Promise.all([
      db.session.count({ where }),
      db.session.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              email: true,
              avatarUrl: true,
              role: true,
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      // إحصائيات عامة (بدون فلترة search/device/time إلا للنشط)
      Promise.all([
        db.session.count({ where: { expiresAt: { gt: new Date() } } }),
        db.session.count({
          where: {
            expiresAt: { gt: new Date() },
            createdAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) },
          },
        }),
        db.session.findMany({
          where: { expiresAt: { gt: new Date() } },
          select: { userAgent: true },
        }),
      ]),
    ])

    const [totalActive, todayCount, allAgents] = allForStats
    const uniqueDevices = new Set(
      allAgents.map((a) => (a.userAgent || '').slice(0, 80)).filter(Boolean),
    ).size

    return ok({
      sessions,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      stats: {
        totalActive,
        todayCount,
        uniqueDevices,
      },
    })
  } catch (err) {
    logger.error('[admin/sessions] GET failed', err)
    return internalError('Failed to load sessions')
  }
}

const RevokeSessionSchema = z.object({
  // Batch 8: لا truthiness هنا — "false"/"true"/1 ليست boolean ولا يجوز أن
  // تتحول إلى طرد كل الجلسات. الطرد الكامل يتطلب all=true حرفياً.
  all: z.boolean().optional(),
  token: z.string().max(512).optional(),
  sessionId: z.string().max(512).optional(),
})

export async function POST(req: NextRequest) {
  try {
    await requireAdmin()
  } catch (err) {
    const status = authErrorStatus(err)
    if (status === 401) return unauthorized('Unauthorized')
    return forbidden('Forbidden')
  }

  try {
    const parsed = RevokeSessionSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      return validationFail('بيانات طرد الجلسة غير صالحة', parsed.error.flatten())
    }
    const { token, sessionId, all } = parsed.data

    if (all === true) {
      // طرد الكل باستثناء جلسة الحالي (لا نعرف الحالية هنا — نحذف الكل)
      // نحذف كل الجلسات المنتهية؟ لا — نحذف النشطة كلها (إجراء خطير، يتطلب تأكيد في الواجهة)
      const deleted = await db.session.deleteMany({ where: { expiresAt: { gt: new Date() } } })
      return ok({ deleted: deleted.count })
    }

    if (token) {
      await db.session.deleteMany({ where: { token } })
      return ok({ success: true })
    }
    if (sessionId) {
      await db.session.delete({ where: { id: sessionId } })
      return ok({ success: true })
    }

    return NextResponse.json({ error: 'token أو sessionId مطلوب' }, { status: 400 })
  } catch (err) {
    logger.error('[admin/sessions] POST failed', err)
    return internalError('Failed to revoke session')
  }
}
