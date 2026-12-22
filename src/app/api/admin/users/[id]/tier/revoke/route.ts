import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, internalError, notFound, ok } from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { revokeTier } from '@/lib/tier-engine'

const revokeSchema = z
  .object({
    reason: z.string().trim().min(1).max(1000).optional(),
  })
  .strict()

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin()
    const { id } = await params
    const parsed = revokeSchema.safeParse(await request.json().catch(() => ({})))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    const { reason } = parsed.data

    const user = await db.user.findUnique({ where: { id } })
    if (!user) {
      return notFound('المستخدم غير موجود')
    }

    await revokeTier(id, admin.id, reason)

    return ok({ message: `تم سحب ترقية ${user.username}` })
  } catch (err) {
    return internalError('خطأ في الخادم')
  }
}
