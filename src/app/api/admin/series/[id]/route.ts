import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, forbidden, internalError, notFound, ok } from '@/lib/api-response'
import { canDelete, requireModerator } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { slugify, syncSeriesCounts } from '@/lib/series-helpers'

const seriesUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(5000).optional(),
    bannerUrl: z.string().max(2048).optional(),
    logoUrl: z.string().max(2048).optional(),
    color: z.string().max(50).optional(),
    isFeatured: z.boolean().optional(),
    isOfficial: z.boolean().optional(),
    order: z.number().int().min(-10000).max(10000).optional(),
  })
  .strict()

// GET /api/admin/series/[id] — تفاصيل السلسلة
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireModerator()
    const { id } = await params
    const series = await db.series.findUnique({
      where: { id },
      include: {
        mods: {
          select: {
            id: true,
            name: true,
            headline: true,
            slug: true,
            downloads: true,
            endorsements: true,
            thumbnailUrl: true,
          },
          orderBy: { downloads: 'desc' },
        },
        _count: { select: { mods: true } },
      },
    })

    if (!series) {
      return notFound('السلسلة غير موجودة')
    }

    return ok(series)
  } catch (err) {
    logger.error('[admin/series/[id] GET] failed:', err)
    return internalError('Failed')
  }
}

// PUT /api/admin/series/[id] — تعديل السلسلة
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireModerator()
    const { id } = await params
    const parsed = seriesUpdateSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    const body = parsed.data

    const existing = await db.series.findUnique({ where: { id } })
    if (!existing) {
      return notFound('السلسلة غير موجودة')
    }

    const data: Record<string, unknown> = {}
    if (body.name !== undefined) {
      data.name = body.name.trim()
      data.slug = slugify(body.name)
    }
    if (body.description !== undefined) data.description = body.description
    if (body.bannerUrl !== undefined) data.bannerUrl = body.bannerUrl
    if (body.logoUrl !== undefined) data.logoUrl = body.logoUrl
    if (body.color !== undefined) data.color = body.color
    if (body.isFeatured !== undefined) data.isFeatured = body.isFeatured
    if (body.isOfficial !== undefined) data.isOfficial = body.isOfficial
    if (body.order !== undefined) data.order = body.order

    const series = await db.series.update({ where: { id }, data })
    return ok(series)
  } catch (err) {
    logger.error('[admin/series/[id] PUT] failed:', err)
    return internalError('Failed')
  }
}

// DELETE /api/admin/series/[id] — حذف السلسلة (يلغي الربط فقط)
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireModerator()
    if (!canDelete(user)) {
      return forbidden('لا تملك صلاحية الحذف')
    }
    const { id } = await params

    const existing = await db.series.findUnique({ where: { id } })
    if (!existing) {
      return notFound('السلسلة غير موجودة')
    }

    // إلغاء الربط من التعريبات
    await db.mod.updateMany({
      where: { seriesId: id },
      data: { seriesId: null },
    })

    await db.series.delete({ where: { id } })
    return ok({ success: true })
  } catch (err) {
    logger.error('[admin/series/[id] DELETE] failed:', err)
    return internalError('Failed')
  }
}
