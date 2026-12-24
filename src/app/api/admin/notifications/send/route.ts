import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { fail, forbidden, internalError, unauthorized } from '@/lib/api-response'
import { logAction } from '@/lib/audit'
import { requireManager } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { CHANNEL_ORDER } from '@/lib/notifications/admin-labels'
import { sendNotification } from '@/lib/notifications/service'
import { type NotificationChannel, NotificationType } from '@/lib/notifications/types'
import { ROLE_ORDER } from '@/lib/roles'

// Batch 8 bounds. Title/message limits match POST /api/notifications
// (500/5000); explicit recipients are capped at 500 ids per request. The
// all/role broadcasts intentionally remain uncapped here — capping them
// would silently change who receives a broadcast. The uncapped fan-out
// is chunked/bulk-written inside sendNotification instead
// (NOTIFICATION_FANOUT_CHUNK_SIZE), so reach is preserved without
// per-recipient queries.
const SendNotificationSchema = z
  .object({
    target: z.enum(['all', 'role', 'users']).optional(),
    role: z
      .union([z.enum(ROLE_ORDER), z.literal('')])
      .nullable()
      .optional(),
    userIds: z.array(z.string().min(1).max(128)).max(500).optional(),
    type: z
      .union([
        z.enum(Object.values(NotificationType) as [NotificationType, ...NotificationType[]]),
        z.literal(''),
      ])
      .nullable()
      .optional(),
    title: z.string().trim().min(1).max(500),
    message: z.string().trim().min(1).max(5000),
    channels: z.array(z.enum(CHANNEL_ORDER)).max(3).nullable().optional(),
  })
  .superRefine((body, ctx) => {
    if (!body.target) {
      ctx.addIssue({ code: 'custom', path: ['target'], message: 'حدد المستلمين بشكل صحيح' })
    } else if (body.target === 'role' && !body.role) {
      ctx.addIssue({ code: 'custom', path: ['role'], message: 'حدد المستلمين بشكل صحيح' })
    } else if (body.target === 'users' && !body.userIds?.length) {
      ctx.addIssue({ code: 'custom', path: ['userIds'], message: 'حدد المستلمين بشكل صحيح' })
    }
  })

function validationError(req: NextRequest, message: string, details: unknown) {
  return fail('VALIDATION_ERROR', message, 422, details, undefined, req.nextUrl.pathname)
}

export async function POST(req: NextRequest) {
  try {
    // P3: الإرسال الجماعي لا يقلّ صلاحيةً عن تحرير القوالب (requireManager).
    // كان requireAdmin — أي أن المدير (admin) كان يُمنع من تعديل القالب لكنه يقدر
    // يبثّ إشعاراً لجميع المستخدمين: انعكاس صلاحيات. نرفع الطرف الأضعف لا نضعف الأقوى.
    const admin = await requireManager()

    const rawBody: unknown = await req.json().catch(() => null)
    const parsed = SendNotificationSchema.safeParse(rawBody)
    if (!parsed.success) {
      const flat = parsed.error.flatten()
      const record =
        rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {}
      const titleMissing = typeof record.title !== 'string' || !record.title.trim()
      const messageMissing = typeof record.message !== 'string' || !record.message.trim()
      if (titleMissing || messageMissing) {
        return validationError(req, 'العنوان والرسالة مطلوبان', {
          formErrors: ['العنوان والرسالة مطلوبان'],
          fieldErrors: {},
        })
      }
      if (flat.fieldErrors.title || flat.fieldErrors.message) {
        return validationError(req, 'العنوان أو الرسالة أطول من الحد المسموح', flat)
      }
      if (flat.fieldErrors.target || flat.fieldErrors.role) {
        return validationError(req, 'حدد المستلمين بشكل صحيح', {
          formErrors: ['حدد المستلمين بشكل صحيح'],
          fieldErrors: {},
        })
      }
      if (flat.fieldErrors.userIds) {
        return validationError(req, 'قائمة المستلمين غير صالحة أو تتجاوز 500 مستخدم', flat)
      }
      return validationError(req, 'بيانات الإشعار غير صالحة', flat)
    }

    const { target, role, userIds, type, title, message, channels } = parsed.data
    if (!target) {
      return validationError(req, 'حدد المستلمين بشكل صحيح', {
        formErrors: ['حدد المستلمين بشكل صحيح'],
        fieldErrors: {},
      })
    }

    const effectiveChannels: NotificationChannel[] = channels?.length
      ? [...new Set(channels)]
      : ['in_app']

    // id فقط: username/displayName كانت تُجلب هنا ثم تُرمى (المسار يستخدم
    // id والعدد فقط) وتُجلب ثانية داخل sendNotification لمتغيرات القالب.
    let recipients: { id: string }[] = []

    if (target === 'all') {
      recipients = await db.user.findMany({
        where: { banStatus: 'active' },
        select: { id: true },
      })
    } else if (target === 'role' && role) {
      recipients = await db.user.findMany({
        where: { role, banStatus: 'active' },
        select: { id: true },
      })
    } else if (target === 'users' && userIds?.length) {
      recipients = await db.user.findMany({
        where: { id: { in: [...new Set(userIds)] } },
        select: { id: true },
      })
    } else {
      return validationError(req, 'حدد المستلمين بشكل صحيح', {
        formErrors: ['حدد المستلمين بشكل صحيح'],
        fieldErrors: {},
      })
    }

    if (recipients.length === 0) {
      return fail(
        'VALIDATION_ERROR',
        'لا يوجد مستلمون',
        422,
        { formErrors: ['لا يوجد مستلمون'], fieldErrors: {} },
        undefined,
        req.nextUrl.pathname,
      )
    }

    const result = await sendNotification({
      type: type || NotificationType.SystemAlert,
      title,
      message,
      recipients: recipients.map((r) => ({ userId: r.id, channels: effectiveChannels })),
      actorId: admin.id,
      data: { sentBy: admin.username, target },
    })

    await logAction({
      userId: admin.id,
      username: admin.username,
      action: 'NOTIFICATION_SENT',
      entity: 'notification',
      details: JSON.stringify({
        target,
        role: role || null,
        recipientsCount: recipients.length,
        createdCount: result.created,
        skippedCount: result.skipped,
        queuedCount: result.queued,
        deduplicatedCount: result.deduplicated,
        channels: effectiveChannels,
        title,
      }),
      request: req,
    })

    // `sent` كان دائماً يساوي عدد المستلمين المطابقين، أي رقم لا علاقة له بما حدث فعلاً.
    // نُرجع ما أُنشئ وما تخطّي وما دخل الطابور بانتظار عامل التصريف (cron)
    // وما استبعدته نافذة منع التكرار.
    return NextResponse.json({
      data: {
        created: result.created,
        skipped: result.skipped,
        queued: result.queued,
        deduplicated: result.deduplicated,
        channels: effectiveChannels,
      },
    })
  } catch (error) {
    const status = (error as { status?: number })?.status
    if (status === 401) return unauthorized('سجّل الدخول أولاً')
    if (status === 403) return forbidden('غير مصرح — هذه الصفحة للمديرين فقط')
    logger.error(
      { err: error, route: 'POST /api/admin/notifications/send' },
      'Failed to send notification',
    )
    return internalError('فشل إرسال الإشعار')
  }
}
