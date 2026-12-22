import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, internalError, ok } from '@/lib/api-response'
import { requireOwner } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'

const MAINTENANCE_GROUP = 'maintenance'
const MAINTENANCE_ENABLED_KEY = 'enabled'
const MAINTENANCE_MESSAGE_KEY = 'message'
const MAINTENANCE_TITLE_KEY = 'title'

/**
 * قراءة إعدادات الصيانة — ترجع كل الإعدادات تحت مجموعة "maintenance"
 */
async function getMaintenanceSettings() {
  const settings = await db.siteSetting.findMany({
    where: { group: MAINTENANCE_GROUP },
  })

  const result: Record<string, string> = {}
  for (const s of settings) {
    result[s.key] = s.value
  }

  return {
    enabled: result[MAINTENANCE_ENABLED_KEY] === 'true',
    title: result[MAINTENANCE_TITLE_KEY] || 'الموقع تحت الصيانة',
    message: result[MAINTENANCE_MESSAGE_KEY] || 'نعمل حاليًا على تحسين الموقع. نرجع قريبًا!',
  }
}

/**
 * GET /api/admin/maintenance — قراءة إعدادات الصيانة
 */
export async function GET() {
  try {
    await requireOwner()
    const settings = await getMaintenanceSettings()
    return ok({ settings })
  } catch (err) {
    logger.error('[maintenance GET] failed:', err)
    return internalError('Failed')
  }
}

/**
 * PUT /api/admin/maintenance — تحديث إعدادات الصيانة
 */
export async function PUT(req: NextRequest) {
  try {
    await requireOwner()
    const parsed = z
      .object({
        enabled: z.boolean().optional(),
        title: z.string().max(200).optional(),
        message: z.string().max(2000).optional(),
      })
      .safeParse(await req.json().catch(() => null))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    const { enabled, title, message } = parsed.data

    // Upsert كل إعداد
    const updates = [
      { key: MAINTENANCE_ENABLED_KEY, value: enabled ? 'true' : 'false' },
      ...(title !== undefined ? [{ key: MAINTENANCE_TITLE_KEY, value: title }] : []),
      ...(message !== undefined ? [{ key: MAINTENANCE_MESSAGE_KEY, value: message }] : []),
    ]

    await Promise.all(
      updates.map((update) =>
        db.siteSetting.upsert({
          where: { key: `${MAINTENANCE_GROUP}_${update.key}` },
          create: {
            key: `${MAINTENANCE_GROUP}_${update.key}`,
            value: update.value,
            group: MAINTENANCE_GROUP,
          },
          update: { value: update.value },
        }),
      ),
    )

    // إعادة القراءة بعد التحديث
    const settings = await getMaintenanceSettings()
    return ok({ settings, success: true })
  } catch (err) {
    logger.error('[maintenance PUT] failed:', err)
    return internalError('Failed')
  }
}
