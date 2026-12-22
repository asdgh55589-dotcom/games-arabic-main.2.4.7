import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, ok, unauthorized, validationFail } from '@/lib/api-response'
import { getOptionalSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { handlePrismaError } from '@/lib/prisma-errors'

async function requireUser() {
  return getOptionalSession()
}

// DELETE /api/notifications/bulk — حذف عدة إشعارات دفعة واحدة
export async function DELETE(req: NextRequest) {
  try {
    const neonUser = await requireUser()
    if (!neonUser) {
      return unauthorized()
    }

    const parsed = z
      .object({ ids: z.array(z.string().min(1).max(128)).min(1).max(100) })
      .safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      return validationFail('ids array required')
    }
    const { ids } = parsed.data

    const deleted = await db.notification.deleteMany({
      where: {
        id: { in: ids },
        userId: neonUser.id,
      },
    })

    return ok({ deleted: deleted.count })
  } catch (err) {
    logger.error('[notifications bulk DELETE] failed:', err)
    const { message, status, code } = handlePrismaError(err)
    return fail(code, message, status)
  }
}
