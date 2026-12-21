import type { Prisma } from '@prisma/client'
import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { internalError, ok, validationFail } from '@/lib/api-response'
import { requireModerator } from '@/lib/auth'
import {
  DEFAULT_FEATURED_TIERS,
  DEFAULT_POPULAR_THRESHOLD,
  DEFAULT_TRENDING_THRESHOLD,
  logBadgeChange,
  normalizeTiers,
  resolveBadgeSettings,
} from '@/lib/badges'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'

// GET /api/admin/badges/settings — الإعدادات الحالية مدمجة مع الافتراضي
export async function GET() {
  try {
    await requireModerator()
    const row = await db.badgeSettings.findUnique({ where: { id: 'default' } })
    const resolved = resolveBadgeSettings(row)
    return ok({
      settings: {
        trendingThreshold: resolved.trendingThreshold,
        popularThreshold: resolved.popularThreshold,
        featuredTiers: resolved.featuredTiers,
        badgesEnabled: resolved.badgesEnabled,
        // للعرض فقط — نظامية ولا تُعدَّل
        newDurationHours: row?.newDurationHours ?? 48,
        updatedDurationHours: row?.updatedDurationHours ?? 24,
      },
      defaults: {
        trendingThreshold: DEFAULT_TRENDING_THRESHOLD,
        popularThreshold: DEFAULT_POPULAR_THRESHOLD,
        featuredTiers: DEFAULT_FEATURED_TIERS,
        newDurationHours: 48,
        updatedDurationHours: 24,
      },
    })
  } catch (err) {
    logger.error('[admin badges settings GET] failed:', err)
    const status = (err as { status?: number })?.status || 500
    if (status === 401 || status === 403) return internalError('Unauthorized or forbidden')
    return internalError('Failed to fetch badge settings')
  }
}

// Same coercion (Math.floor(Number(...))), bounds, messages, and field
// order as the previous hand-rolled checks. Unknown/system fields are
// stripped, so newDurationHours/updatedDurationHours stay ignored.
const threshold = (field: string) =>
  z
    .unknown()
    .transform((v) => Math.floor(Number(v)))
    .pipe(
      z.number().int().min(1, `${field} must be 1-100000`).max(100000, `${field} must be 1-100000`),
    )

const settingsSchema = z.object({
  trendingThreshold: threshold('trendingThreshold').optional(),
  popularThreshold: threshold('popularThreshold').optional(),
  featuredTiers: z
    .array(
      z.object({
        downloads: z
          .unknown()
          .transform((v) => Math.floor(Number(v)))
          .pipe(
            z
              .number()
              .int()
              .min(1, 'each tier needs downloads 1-1000000 and durationDays 1-30')
              .max(1000000, 'each tier needs downloads 1-1000000 and durationDays 1-30'),
          ),
        durationDays: z
          .unknown()
          .transform((v) => Math.floor(Number(v)))
          .pipe(
            z
              .number()
              .int()
              .min(1, 'each tier needs downloads 1-1000000 and durationDays 1-30')
              .max(30, 'each tier needs downloads 1-1000000 and durationDays 1-30'),
          ),
      }),
      { message: 'featuredTiers must be an array of max 10 tiers' },
    )
    .max(10, 'featuredTiers must be an array of max 10 tiers')
    .optional(),
  badgesEnabled: z
    .unknown()
    .transform((v) => Boolean(v))
    .optional(),
})

// PUT /api/admin/badges/settings — تحديث العتبات والمستويات.
// newDurationHours / updatedDurationHours نظامية — أي قيم مرسلة تُتجاهل.
export async function PUT(req: NextRequest) {
  try {
    const user = await requireModerator()
    const rawBody = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = settingsSchema.safeParse(rawBody ?? {})
    if (!parsed.success) {
      return validationFail(parsed.error.issues[0]?.message ?? 'invalid settings')
    }
    const body = parsed.data

    const data: {
      trendingThreshold?: number
      popularThreshold?: number
      featuredTiers?: Prisma.InputJsonValue
      badgesEnabled?: boolean
    } = {}
    if (body.trendingThreshold !== undefined) data.trendingThreshold = body.trendingThreshold
    if (body.popularThreshold !== undefined) data.popularThreshold = body.popularThreshold
    if (body.featuredTiers !== undefined) {
      // normalizeTiers يرتب ويسقط غير الصالح؛ نرفض إن لم يتبقَّ شيء
      const normalized = normalizeTiers(body.featuredTiers)
      if (normalized.length === 0) return validationFail('invalid tiers')
      data.featuredTiers = JSON.parse(JSON.stringify(normalized)) as Prisma.InputJsonValue
    }
    if (body.badgesEnabled !== undefined) data.badgesEnabled = body.badgesEnabled
    if (Object.keys(data).length === 0) return validationFail('nothing to update')

    const before = await db.badgeSettings.findUnique({ where: { id: 'default' } })
    const updated = await db.badgeSettings.upsert({
      where: { id: 'default' },
      create: { id: 'default', ...data },
      update: data,
    })
    await logBadgeChange(db, {
      modId: 'settings',
      action: 'SETTINGS_UPDATE',
      oldValue: before ? JSON.stringify(before) : null,
      newValue: JSON.stringify(updated),
      changedById: user.id,
    })
    return ok({ ok: true })
  } catch (err) {
    logger.error('[admin badges settings PUT] failed:', err)
    const status = (err as { status?: number })?.status || 500
    if (status === 401 || status === 403) return internalError('Unauthorized or forbidden')
    return internalError('Failed to update badge settings')
  }
}
