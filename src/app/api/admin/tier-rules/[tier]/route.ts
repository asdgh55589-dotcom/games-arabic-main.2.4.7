import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, internalError, ok } from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'

const tierRuleSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    nameEn: z.string().trim().min(1).max(100),
    requiredMods: z.number().int().min(0).max(100000),
    requiredDownloads: z.number().int().min(0).max(100000000),
    requiredRating: z.number().min(0).max(5),
    requiredQualityScore: z.number().min(0).max(100),
    badge: z.string().max(100).optional().default(''),
    badgeColor: z.string().max(50).optional().default('#6b7280'),
    features: z.array(z.string().max(200)).max(50).optional().default([]),
  })
  .strict()

interface RouteParams {
  params: Promise<{ tier: string }>
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    await requireAdmin()
    const { tier: tierStr } = await params
    const tier = parseInt(tierStr, 10)
    if (!Number.isInteger(tier) || tier < 0 || tier > 100) {
      return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    }
    const parsed = tierRuleSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    const body = parsed.data

    const rule = await db.tierRule.update({
      where: { tier },
      data: {
        name: body.name,
        nameEn: body.nameEn,
        requiredMods: body.requiredMods,
        requiredDownloads: body.requiredDownloads,
        requiredRating: body.requiredRating,
        requiredQualityScore: body.requiredQualityScore,
        badge: body.badge,
        badgeColor: body.badgeColor,
        features: JSON.stringify(body.features),
      },
    })

    return ok({ rule })
  } catch (err) {
    return internalError('خطأ في الخادم')
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    await requireAdmin()
    const { tier: tierStr } = await params
    const tier = parseInt(tierStr, 10)

    await db.tierRule.delete({ where: { tier } })

    return ok({ message: 'تم الحذف' })
  } catch (err) {
    return internalError('خطأ في الخادم')
  }
}
