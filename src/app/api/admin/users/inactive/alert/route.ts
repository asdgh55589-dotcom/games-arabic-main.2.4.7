import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getInactiveUsers } from '@/lib/admin/inactive-users'
import { sendInactiveUserAlert } from '@/lib/admin/send-inactive-alert'
import { fail, internalError, ok } from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth'

const inactiveAlertSchema = z
  .object({
    daysThreshold: z.number().int().min(1).max(3650).optional().default(30),
  })
  .strict()

export async function POST(request: NextRequest) {
  try {
    await requireAdmin()

    const parsed = inactiveAlertSchema.safeParse(await request.json().catch(() => ({})))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    const { daysThreshold } = parsed.data

    const inactiveUsers = await getInactiveUsers({
      daysThreshold,
      includeWithNoActivity: false,
    })

    if (inactiveUsers.length === 0) {
      return ok({ message: 'لا يوجد مستخدمون خاملون' })
    }

    await sendInactiveUserAlert({
      inactiveUsers,
      daysThreshold,
    })

    return ok({
      message: `تم إرسال تنبيه لـ ${inactiveUsers.length} مستخدم خامل`,
    })
  } catch (err) {
    return internalError('خطأ في الخادم')
  }
}
