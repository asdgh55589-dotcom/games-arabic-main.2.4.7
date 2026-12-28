import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { fail, forbidden, internalError, unauthorized } from '@/lib/api-response'
import { logAction } from '@/lib/audit'
import { requireManager } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { CHANNEL_ORDER } from '@/lib/notifications/admin-labels'
import { sendNotification } from '@/lib/notifications/service'
import {
  BROADCAST_IDEMPOTENCY_KEY_RE,
  BROADCAST_TIMEOUT_RETRY_AFTER_SECONDS,
  broadcastDatabaseTimeoutPgCode,
  type NotificationChannel,
  NotificationType,
} from '@/lib/notifications/types'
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
    // Optional broadcast identity for safe retry after a partial
    // fan-out (see sendNotification). Also accepted as the
    // `Idempotency-Key` header, mirroring /api/reports; unlike that
    // fail-open response cache, an invalid key here is a 422 — silently
    // ignoring it would reintroduce the duplicate-on-retry hazard the
    // caller explicitly asked to avoid. When the caller supplies no
    // key the route mints one (see below) and returns it, so a retry
    // that reuses the returned key resumes instead of duplicating
    // committed chunks; a retry that does not reuse it is still a new
    // broadcast.
    idempotencyKey: z.string().regex(BROADCAST_IDEMPOTENCY_KEY_RE).optional(),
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
  // Set only once the send is about to start (partial commit possible
  // from that point). Echoed on post-send failures so the caller can
  // retry with the same key and resume instead of duplicating chunks
  // that already committed. Stays undefined for auth/validation
  // failures, where nothing was sent and no key is needed.
  let retryIdempotencyKey: string | undefined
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
      if (flat.fieldErrors.idempotencyKey) {
        return validationError(req, 'مفتاح منع التكرار غير صالح', flat)
      }
      return validationError(req, 'بيانات الإشعار غير صالحة', flat)
    }

    const { target, role, userIds, type, title, message, channels, idempotencyKey } = parsed.data

    const headerKey = req.headers.get('Idempotency-Key')?.trim() || undefined
    if (headerKey !== undefined && !BROADCAST_IDEMPOTENCY_KEY_RE.test(headerKey)) {
      return validationError(req, 'مفتاح منع التكرار غير صالح', {
        formErrors: ['مفتاح منع التكرار غير صالح'],
        fieldErrors: {},
      })
    }
    if (headerKey !== undefined && idempotencyKey !== undefined && headerKey !== idempotencyKey) {
      return validationError(req, 'مفتاح منع التكرار في الترويسة يختلف عن الجسم', {
        formErrors: ['مفتاح منع التكرار في الترويسة يختلف عن الجسم'],
        fieldErrors: {},
      })
    }
    // Server-minted fallback: an unkeyed request still gets a durable
    // broadcast identity, returned in the `Idempotency-Key` header and
    // `data.idempotencyKey` (and on post-send 500s, in
    // `error.details.idempotencyKey`). Retrying with that key resumes;
    // retrying without it mints a fresh key, i.e. a genuinely new
    // broadcast — the pre-existing unkeyed semantics, so intentional
    // identical repeats are never suppressed. This cannot help when
    // the response itself is lost (timeout/process death): the minted
    // key never reaches the caller, so callers that retry blindly
    // must still supply their own key up front.
    const clientIdempotencyKey = idempotencyKey ?? headerKey
    const effectiveIdempotencyKey = clientIdempotencyKey ?? crypto.randomUUID()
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
    // Explicit ids that match no user: reported as failures below
    // instead of vanishing silently from the counts.
    let missingExplicitIds: string[] = []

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
      const requestedIds = [...new Set(userIds)]
      recipients = await db.user.findMany({
        where: { id: { in: requestedIds } },
        select: { id: true },
      })
      const foundIds = new Set(recipients.map((r) => r.id))
      missingExplicitIds = requestedIds.filter((id) => !foundIds.has(id))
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
        {
          formErrors: ['لا يوجد مستلمون'],
          fieldErrors: {},
          ...(missingExplicitIds.length > 0 ? { missingUserIds: missingExplicitIds } : {}),
        },
        undefined,
        req.nextUrl.pathname,
      )
    }

    retryIdempotencyKey = effectiveIdempotencyKey
    const result = await sendNotification({
      type: type || NotificationType.SystemAlert,
      title,
      message,
      recipients: recipients.map((r) => ({ userId: r.id, channels: effectiveChannels })),
      actorId: admin.id,
      data: { sentBy: admin.username, target },
      idempotencyKey: effectiveIdempotencyKey,
    })

    const failures = [
      ...missingExplicitIds.map((userId) => ({ userId, reason: 'recipient_not_found' })),
      ...(result.failures ?? []),
    ]
    const failedCount = missingExplicitIds.length + (result.failed ?? 0)

    await logAction({
      userId: admin.id,
      username: admin.username,
      action: 'NOTIFICATION_SENT',
      entity: 'notification',
      details: JSON.stringify({
        target,
        role: role || null,
        recipientsCount: recipients.length + missingExplicitIds.length,
        createdCount: result.created,
        skippedCount: result.skipped,
        queuedCount: result.queued,
        deduplicatedCount: result.deduplicated,
        alreadyDeliveredCount: result.alreadyDelivered ?? 0,
        failedCount,
        broadcastId: result.broadcastId ?? null,
        actorDropped: result.actorDropped ?? false,
        channels: effectiveChannels,
        title,
      }),
      request: req,
    })

    // `sent` كان دائماً يساوي عدد المستلمين المطابقين، أي رقم لا علاقة له بما حدث فعلاً.
    // نُرجع ما أُنشئ وما تخطّي وما دخل الطابور بانتظار عامل التصريف (cron)
    // وما استبعدته نافذة منع التكرار.
    const response = NextResponse.json({
      data: {
        created: result.created,
        skipped: result.skipped,
        queued: result.queued,
        deduplicated: result.deduplicated,
        alreadyDelivered: result.alreadyDelivered ?? 0,
        failed: failedCount,
        failures,
        failuresTruncated: result.failuresTruncated ?? false,
        broadcastId: result.broadcastId ?? null,
        actorDropped: result.actorDropped ?? false,
        channels: effectiveChannels,
        // Additive: the key this broadcast ran under. Reuse it to
        // retry/resume this exact broadcast; omit it (or mint a new
        // one) for a genuinely new broadcast.
        idempotencyKey: effectiveIdempotencyKey,
        idempotencyKeyGenerated: clientIdempotencyKey === undefined,
      },
    })
    response.headers.set('Idempotency-Key', effectiveIdempotencyKey)
    return response
  } catch (error) {
    const status = (error as { status?: number })?.status
    if (status === 401) return unauthorized('سجّل الدخول أولاً')
    if (status === 403) return forbidden('غير مصرح — هذه الصفحة للمديرين فقط')
    // Same key, different payload/channels: the caller must pick a
    // new key for a genuinely new broadcast. Sequential reuse writes
    // nothing (whole-broadcast preflight); the one exception is the
    // concurrent mixed-channel residual — a loser whose contested
    // recipients sit in a later chunk may already have committed
    // earlier fresh chunks before this 409 (see
    // docs/backend/notifications.md, "Later-chunk 409").
    if ((error as { code?: string })?.code === 'IDEMPOTENCY_CONFLICT') {
      const response = fail(
        'IDEMPOTENCY_CONFLICT',
        'مفتاح منع التكرار مستعمل أصلاً لبثّ مختلف — استعمل مفتاحاً جديداً لبثّ جديد',
        409,
        retryIdempotencyKey ? { idempotencyKey: retryIdempotencyKey } : undefined,
        undefined,
        req.nextUrl.pathname,
      )
      if (retryIdempotencyKey) response.headers.set('Idempotency-Key', retryIdempotencyKey)
      return response
    }
    // Bounded database waiting expired inside a chunk transaction
    // (55P03 lock timeout / 57014 statement timeout): that chunk
    // rolled back atomically, earlier chunks stay committed, and a
    // same-key retry resumes without duplicates. Predictable 503 +
    // Retry-After instead of a generic 500, with the key echoed so
    // even a server-minted-key caller can resume. Also covers a
    // role-level statement_timeout cancelling a pre-send read (no key
    // echoed then — nothing was sent, retry the whole request).
    const timeoutPgCode = broadcastDatabaseTimeoutPgCode(error)
    if (timeoutPgCode) {
      logger.warn(
        { pgCode: timeoutPgCode, route: 'POST /api/admin/notifications/send' },
        'Broadcast chunk aborted on bounded database wait; same-key retry resumes',
      )
      const response = fail(
        'BROADCAST_DATABASE_TIMEOUT',
        'قاعدة البيانات مشغولة حالياً — أعد المحاولة بعد قليل بنفس مفتاح منع التكرار',
        503,
        {
          ...(retryIdempotencyKey
            ? { idempotencyKey: retryIdempotencyKey, retryWithSameIdempotencyKey: true }
            : {}),
          retryAfterSeconds: BROADCAST_TIMEOUT_RETRY_AFTER_SECONDS,
        },
        undefined,
        req.nextUrl.pathname,
      )
      response.headers.set('Retry-After', String(BROADCAST_TIMEOUT_RETRY_AFTER_SECONDS))
      if (retryIdempotencyKey) response.headers.set('Idempotency-Key', retryIdempotencyKey)
      return response
    }
    if ((error as { code?: string })?.code === 'INVALID_IDEMPOTENCY_KEY') {
      return validationError(req, 'مفتاح منع التكرار غير صالح', {
        formErrors: ['مفتاح منع التكرار غير صالح'],
        fieldErrors: {},
      })
    }
    logger.error(
      { err: error, route: 'POST /api/admin/notifications/send' },
      'Failed to send notification',
    )
    if (retryIdempotencyKey) {
      // Earlier chunks may already have committed (or the send may
      // have succeeded and only the audit write failed). Returning
      // the key lets an unkeyed caller retry as a resume instead of
      // duplicating what committed. Generic message, no raw error.
      const response = fail(
        'INTERNAL_ERROR',
        'فشل إرسال الإشعار',
        500,
        { idempotencyKey: retryIdempotencyKey, retryWithSameIdempotencyKey: true },
        undefined,
        req.nextUrl.pathname,
      )
      response.headers.set('Idempotency-Key', retryIdempotencyKey)
      return response
    }
    return internalError('فشل إرسال الإشعار')
  }
}
