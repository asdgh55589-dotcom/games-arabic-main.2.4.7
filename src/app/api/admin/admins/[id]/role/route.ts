import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, forbidden, internalError, notFound, ok, unauthorized } from '@/lib/api-response'
import { logUserAction } from '@/lib/audit'
import { authErrorStatus, invalidateUserSessions, requireOwner } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { canAssignRole } from '@/lib/permissions'
import { ROLE_ORDER } from '@/lib/roles'

interface Params {
  params: Promise<{ id: string }>
}

// PUT /api/admin/admins/[id]/role — ترقية/تنزيل
export async function PUT(req: NextRequest, { params }: Params) {
  try {
    const currentUser = await requireOwner()
    const { id } = await params
    const parsed = z
      .object({ newRole: z.string().max(50).optional(), role: z.string().max(50).optional() })
      .safeParse(await req.json().catch(() => null))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'الدور غير صالح', 422)
    const newRole = parsed.data.newRole || parsed.data.role

    if (!newRole) {
      return fail('VALIDATION_ERROR', 'الدور الجديد مطلوب', 400)
    }

    if (!(ROLE_ORDER as readonly string[]).includes(newRole)) {
      return fail('VALIDATION_ERROR', 'الدور غير صالح', 422)
    }

    if (id === currentUser.id) {
      return forbidden('لا يمكنك تغيير دورك الخاص')
    }

    const target = await db.user.findUnique({ where: { id } })
    if (!target) return notFound('المستخدم غير موجود')

    if (target.role === 'owner' && currentUser.role !== 'owner') {
      return forbidden('فقط المالك يمكنه تعديل مالك آخر')
    }

    if (!canAssignRole(currentUser.role, newRole)) {
      return forbidden(`لا تملك صلاحية تعيين هذا الدور: ${newRole}`)
    }

    if (target.role === newRole) {
      return fail('VALIDATION_ERROR', 'المستخدم لديه نفس الدور بالفعل', 400)
    }

    await db.user.update({
      where: { id },
      data: { role: newRole },
    })

    await invalidateUserSessions(id)

    const action = getRoleAction(target.role, newRole)
    await logUserAction({
      userId: id,
      actorId: currentUser.id,
      actorUsername: currentUser.username,
      action,
      reason: `تغيير الدور من ${target.role} إلى ${newRole}`,
      request: req,
    })

    return ok({ success: true, message: `تم تغيير الدور إلى ${newRole}` })
  } catch (err) {
    const status = authErrorStatus(err)
    if (status === 401) return unauthorized('سجّل الدخول أولاً')
    if (status === 403) return forbidden('غير مصرح — هذه الصفحة للمالك فقط')
    logger.error('[admins role PUT] failed:', err)
    return internalError('فشل تغيير الدور')
  }
}

function getRoleAction(oldRole: string, newRole: string): string {
  const order = ['member', 'creator', 'publisher', 'moderator', 'admin', 'manager', 'owner']
  const oldIdx = order.indexOf(oldRole)
  const newIdx = order.indexOf(newRole)
  if (newIdx > oldIdx) return 'PROMOTED'
  if (newIdx < oldIdx) return 'DEMOTED'
  return 'ROLE_CHANGED'
}
