import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, forbidden, internalError, notFound, ok } from '@/lib/api-response'
import { canDelete, requireModerator } from '@/lib/auth'
import { revalidateTag } from '@/lib/cache'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'

const adUpdateSchema = z
  .object({
    type: z.string().trim().min(1).max(50).optional(),
    url: z.string().max(10000).optional(),
    title: z.string().max(500).optional(),
    description: z.string().max(5000).optional(),
    link: z.string().max(2048).nullable().optional(),
    size: z.string().trim().min(1).max(50).optional(),
    order: z.coerce.number().int().min(-10000).max(10000).optional(),
    visible: z.boolean().optional(),
  })
  .strict()

interface RouteParams {
  params: Promise<{ id: string }>
}

// PUT /api/admin/ads/[id] — تعديل إعلان
export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    await requireModerator()
    const { id } = await params
    const parsed = adUpdateSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    const body = parsed.data

    const existing = await db.homepageAd.findUnique({ where: { id } })
    if (!existing) {
      return notFound('Ad not found')
    }

    const updateData: Record<string, unknown> = {}
    const allowed = ['type', 'url', 'title', 'description', 'link', 'size', 'order', 'visible']
    for (const field of allowed) {
      if (body[field] !== undefined) {
        if (field === 'visible') {
          updateData[field] = Boolean(body[field])
        } else if (field === 'order') {
          updateData[field] = Number(body[field])
        } else {
          updateData[field] = body[field]
        }
      }
    }

    await db.homepageAd.update({ where: { id }, data: updateData })
    await revalidateTag('ads')

    return ok({ success: true })
  } catch (err) {
    logger.error('[admin/ads/[id] PUT] failed:', err)
    const status = (err as { status?: number })?.status || 500
    return internalError('Failed')
  }
}

// DELETE /api/admin/ads/[id] — حذف إعلان
export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  try {
    const user = await requireModerator()
    if (!canDelete(user)) {
      return forbidden('لا تملك صلاحية الحذف')
    }
    const { id } = await params

    const existing = await db.homepageAd.findUnique({ where: { id } })
    if (!existing) {
      return notFound('Ad not found')
    }

    await db.homepageAd.delete({ where: { id } })
    await revalidateTag('ads')

    return ok({ success: true })
  } catch (err) {
    logger.error('[admin/ads/[id] DELETE] failed:', err)
    const status = (err as { status?: number })?.status || 500
    return internalError('Failed')
  }
}
