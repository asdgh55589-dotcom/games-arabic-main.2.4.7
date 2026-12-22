import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { getUseCases } from '@/application/use-cases/factory'
import { fail, forbidden, internalError, notFound, ok, validationFail } from '@/lib/api-response'
import { logUserAction } from '@/lib/audit'
import { getClientIp, invalidateUserSessions, requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { deleteIpBanCache, setIpBanCache } from '@/lib/ip-ban-cache'
import { logger } from '@/lib/logger'

// POST /api/admin/users/[id]/ban — حظر مستخدم (مؤقت/دائم + خيار حظر IP)
//
// Body: {
//   type: 'temp' | 'perm',
//   days?: number,          // لـ temp
//   reason?: string,
//   banIp?: boolean,        // حظر عنوان IP أيضاً
// }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const currentUser = await requireAdmin()
    const { id } = await params
    const body = await req.json().catch(() => ({}))

    const target = await db.user.findUnique({
      where: { id },
      select: { id: true, role: true, username: true },
    })
    if (!target) return notFound('User not found')
    if (target.role === 'owner') return forbidden('لا يمكن حظر المالك')
    if (id === currentUser.id) return forbidden('لا يمكنك حظر نفسك')

    // التحقق من نوع الحظر (B4)
    const typeRaw = body.type
    if (!typeRaw) {
      return fail('VALIDATION_ERROR', 'نوع الحظر مطلوب (temp أو perm)', 422)
    }
    if (!['temp', 'perm'].includes(typeRaw)) {
      return fail('VALIDATION_ERROR', 'نوع الحظر غير صالح', 422)
    }
    const type: 'temp' | 'perm' = typeRaw
    const parsed = z
      .looseObject({
        days: z.union([z.number(), z.string()]).optional(),
        reason: z.string().max(1000).optional(),
        banIp: z.boolean().optional(),
        ipAddress: z.string().max(45).optional(),
      })
      .safeParse(body)
    if (!parsed.success) {
      return fail('VALIDATION_ERROR', 'بيانات الحظر غير صالحة', 422)
    }
    if (
      type === 'temp' &&
      (!body.days ||
        !Number.isFinite(Number(body.days)) ||
        Number(body.days) <= 0 ||
        Number(body.days) > 3650)
    ) {
      return fail('VALIDATION_ERROR', 'عدد الأيام مطلوب للحظر المؤقت', 422)
    }
    let bannedUntil: Date | null = null
    let banStatus: string

    if (type === 'temp') {
      const days = Math.max(1, Number(body.days) || 7)
      bannedUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
      banStatus = 'banned_temp'
    } else {
      // دائم — نستخدم تاريخ بعيد جداً للأمان (للأكواد التي تفحص bannedUntil فقط)
      bannedUntil = new Date(Date.now() + 100 * 365 * 24 * 60 * 60 * 1000)
      banStatus = 'banned_perm'
    }

    const reason = body.reason?.trim() || null

    // تحديث حالة المستخدم
    await db.user.update({
      where: { id },
      data: {
        bannedUntil,
        banStatus,
        banReason: reason,
        bannedBy: currentUser.id,
        bannedAt: new Date(),
      },
    })

    // إبطال كل جلسات المستخدم فوراً (يمنعه من الدخول بكوكيز قديم)
    await invalidateUserSessions(id)

    // حظر IP اختياري
    let ipBanned = false
    let ipBanExpiresAt: Date | null = null
    if (body.banIp) {
      // نحاول نعرف IP المستخدم من آخر نشاط مسجّل (UserAction)
      const lastAction = await db.userAction.findFirst({
        where: { userId: id, ipAddress: { not: null } },
        orderBy: { createdAt: 'desc' },
        select: { ipAddress: true },
      })
      const ip = body.ipAddress || lastAction?.ipAddress || getClientIp(req)
      if (ip && ip !== 'unknown') {
        const ipExpires = type === 'temp' ? bannedUntil : null
        await db.ipBan.upsert({
          where: { ipAddress: ip },
          create: {
            ipAddress: ip,
            reason: reason || `حظر مرتبط بالمستخدم ${target.username}`,
            bannedBy: currentUser.id,
            bannedByUsername: currentUser.username,
            expiresAt: ipExpires,
          },
          update: {
            reason: reason || `حظر مرتبط بالمستخدم ${target.username}`,
            bannedBy: currentUser.id,
            bannedByUsername: currentUser.username,
            expiresAt: ipExpires,
          },
        })
        // تحديث الـ cache في Upstash للـ middleware
        const cacheWritten = await setIpBanCache(ip, { banned: true, expiresAt: ipExpires })
        if (!cacheWritten) {
          logger.error(
            { event: 'ip_ban_cache_write_failed', ipHash: 'redacted' },
            'IP ban saved to DB but Redis cache write failed — Edge fast path may be stale',
          )
        }
        ipBanned = true
        ipBanExpiresAt = ipExpires
      }
    }

    // تسجيل النشاط في AuditLog + UserAction
    await logUserAction({
      userId: id,
      actorId: currentUser.id,
      actorUsername: currentUser.username,
      action: 'ban',
      reason,
      expiresAt: bannedUntil,
      metadata: JSON.stringify({
        type,
        days: type === 'temp' ? Number(body.days) || 7 : null,
        banIp: ipBanned,
      }),
      request: req,
    })

    // إشعار المستخدم بالحظر
    try {
      const useCases = getUseCases()
      await useCases.sendAutoBan.execute({
        targetUserId: id,
        reportId: 'manual',
        banType: type === 'temp' ? 'temp_ban' : 'perm_ban',
        durationDays: type === 'temp' ? Number(body.days) || 7 : undefined,
      })
    } catch {
      // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort ban notification
    }

    return ok({
      success: true,
      bannedUntil,
      banStatus,
      banReason: reason,
      ipBanned,
      ipBanExpiresAt,
    })
  } catch (err) {
    logger.error('[admin/users/[id]/ban] failed:', err)
    return internalError('Failed')
  }
}

// DELETE /api/admin/users/[id]/ban — إزالة حظر IP فقط (استخدام نادر)
// الحظر الكامل للمستخدم يُزال عبر /unban
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const currentUser = await requireAdmin()
    const { id } = await params
    const { searchParams } = new URL(req.url)
    const ip = searchParams.get('ip')

    if (!ip) {
      return validationFail({ message: 'ip required' })
    }

    const target = await db.user.findUnique({ where: { id }, select: { id: true } })
    if (!target) return notFound('User not found')

    await db.ipBan.delete({ where: { ipAddress: ip } })
    await deleteIpBanCache(ip)

    await logUserAction({
      userId: id,
      actorId: currentUser.id,
      actorUsername: currentUser.username,
      action: 'unban',
      reason: `إزالة حظر IP: ${ip}`,
      metadata: JSON.stringify({ clearedIp: ip }),
      request: req,
    })

    return ok({ success: true })
  } catch (err) {
    logger.error('[admin/users/[id]/ban DELETE] failed:', err)
    return internalError('Failed')
  }
}
