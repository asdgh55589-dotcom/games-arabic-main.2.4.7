import type { NextRequest } from 'next/server'
import {
  fail,
  forbidden,
  internalError,
  notFound,
  ok,
  unauthorized,
  validationFail,
} from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import type { UserRole } from '@/lib/roles'
import { getMaxTierForRole, getTierFloorForRole } from '@/lib/tiers'
import { logger } from '@/lib/logger'

export async function POST() {
  try {
    await requireAdmin()
  } catch (err: any) {
    const status = err?.status || 401
    if (status === 401) return unauthorized('Unauthorized')
    return forbidden('Forbidden')
  }
  return fail('GONE', 'هذا المسار لم يعد متاحا. استخدم PATCH لتعيين مستوى المستخدم يدويا.', 410)
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdmin()
    const { id } = await params
    const user = await db.user.findUnique({ where: { id } })
    if (!user) return notFound('المستخدم غير موجود')

    const body = await request.json()
    const { tier, reason } = body as { tier?: number; reason?: string }
    const maxTier = getMaxTierForRole(user.role as UserRole)
    const floorTier = getTierFloorForRole(user.role as UserRole)

    if (typeof tier !== 'number' || tier < floorTier || tier > maxTier) {
      return validationFail(
        `المستوى يجب أن يكون بين ${floorTier} و ${maxTier} لهذا الدور (${user.role})`,
      )
    }

    const oldTier = user.tier

    await db.$transaction([
      db.user.update({
        where: { id },
        data: {
          tier,
          lastTierUpgradeAt: new Date(),
          tierUpgradeCount: { increment: tier > oldTier ? 1 : 0 },
        },
      }),
      db.tierHistory.create({
        data: {
          userId: id,
          fromTier: oldTier,
          toTier: tier,
          reason: 'manual',
          triggeredBy: admin.id,
          notes: reason || null,
        },
      }),
    ])

    // سجل تدقيق (اختياري)
    try {
      const { logUserAction } = await import('@/lib/audit')
      await logUserAction({
        userId: id,
        actorId: admin.id,
        action: 'TIER_MANUAL_SET',
        details: JSON.stringify({ oldTier, newTier: tier, reason }),
      } as unknown as Parameters<typeof logUserAction>[0])
    } catch {
      // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort audit logging
    }

    // إشعار المستخدم
    try {
      await db.notification.create({
        data: {
          userId: id,
          actorId: admin.id,
          type: 'tier_upgrade',
          title: tier > oldTier ? '🎉 تم ترقيتك!' : 'ℹ️ تحديث مستواك',
          message: `قامت الإدارة بتحديث مستواك من ${oldTier} إلى ${tier}. ${reason ? `السبب: ${reason}` : ''}`,
          data: { oldTier, newTier: tier, reason: reason || null },
        },
      })
    } catch (e) {
      logger.error('[tier PATCH notify] failed:', e)
    }

    return ok({ success: true, oldTier, newTier: tier })
  } catch (err) {
    const status = (err as { status?: number })?.status
    if (status === 401 || status === 403) return internalError('غير مصرح')
    logger.error('[tier PATCH] failed:', err)
    return internalError('خطأ في الخادم')
  }
}
