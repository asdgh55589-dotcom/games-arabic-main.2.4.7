import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { internalError, ok, validationFail } from '@/lib/api-response'
import { requireManager, requireModerator } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'

// GET /api/admin/settings — قراءة الإعدادات
export async function GET() {
  try {
    await requireModerator()
    const settings = await db.siteSetting.findMany({ take: 200 })
    const grouped: Record<string, Record<string, string>> = {}
    for (const s of settings) {
      if (!grouped[s.group]) grouped[s.group] = {}
      grouped[s.group][s.key] = s.value
    }
    return ok({ settings: grouped })
  } catch (err) {
    logger.error('[admin/settings GET] failed:', err)
    return internalError('Failed')
  }
}

const PutSchema = z.object({
  settings: z
    .record(
      z.string().regex(/^[a-zA-Z0-9_.-]{1,64}$/),
      z.record(
        z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/),
        z.union([z.string().max(10000), z.number(), z.boolean()]),
      ),
    )
    .refine((s) => Object.keys(s).length <= 20, 'too many groups')
    .refine(
      (s) => Object.values(s).reduce((n, g) => n + Object.keys(g).length, 0) <= 100,
      'too many keys',
    ),
})

// PUT /api/admin/settings — تحديث الإعدادات (manager+ فقط)
export async function PUT(req: NextRequest) {
  try {
    await requireManager()
    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 30,
        window: 60,
        keyPrefix: 'admin:settings-put',
      })
      if (limited) return limited
    } catch {
      // rate limit fail-open
    }
    const parsed = PutSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      return validationFail({ error: 'Invalid data' })
    }
    const { settings } = parsed.data

    //Upsert كل إعداد
    for (const [group, entries] of Object.entries(settings)) {
      for (const [key, value] of Object.entries(entries)) {
        await db.siteSetting.upsert({
          where: { key },
          create: { key, value: String(value), group },
          update: { value: String(value), group },
        })
      }
    }

    return ok({ success: true })
  } catch (err) {
    logger.error('[admin/settings PUT] failed:', err)
    return internalError('Failed')
  }
}
