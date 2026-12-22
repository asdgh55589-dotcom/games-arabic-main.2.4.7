import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, forbidden, internalError, ok, unauthorized } from '@/lib/api-response'
import { logUserAction } from '@/lib/audit'
import { authErrorStatus, requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'

// POST /api/admin/users/[id]/warn — تحذير مستخدم
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const currentUser = await requireAdmin()
    const { id } = await params
    const body = await req.json().catch(() => ({}))

    // تحقق من وجود المستخدم
    const targetUser = await db.user.findUnique({
      where: { id },
      select: { id: true, username: true, role: true },
    })
    if (!targetUser) {
      return fail('NOT_FOUND', 'المستخدم غير موجود', 404)
    }
    // منع تحذير المالك
    if (targetUser.role === 'owner') {
      return fail('FORBIDDEN', 'لا يمكن تحذير المالك', 403)
    }
    // منع تحذير النفس
    if (targetUser.id === currentUser.id) {
      return fail('FORBIDDEN', 'لا يمكن تحذير نفسك', 403)
    }

    const parsed = z.looseObject({ reason: z.string().trim().min(5).max(1000) }).safeParse(body)
    const reason = parsed.success ? parsed.data.reason : ''
    if (!reason) {
      return fail('VALIDATION_ERROR', 'سبب التحذير مطلوب (5 أحرف على الأقل)', 400)
    }

    await logUserAction({
      userId: targetUser.id,
      actorId: currentUser.id,
      actorUsername: currentUser.username,
      action: 'warn',
      reason,
      request: req,
    })

    // إنشاء إشعار للمستخدم (اختياري — لا يفشل الطلب)
    try {
      await db.notification.create({
        data: {
          userId: targetUser.id,
          actorId: currentUser.id,
          type: 'warning',
          title: 'تحذير إداري',
          message: reason,
        },
      })
    } catch {
      // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort user notification
    }

    return ok({ success: true })
  } catch (err) {
    const status = authErrorStatus(err)
    if (status === 401) return unauthorized('سجّل الدخول أولاً')
    if (status === 403) return forbidden('غير مصرح — هذه الصفحة للإداريين فقط')
    logger.error('[admin/users/[id]/warn] failed:', err)
    return internalError('Failed')
  }
}
