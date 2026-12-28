/**
 * lib/notifications/service.ts — خدمة الإشعارات متعددة القنوات
 *
 * الكاتب الوحيد للإشعارات (unified writer): ينشئ صف `Notification` +
 * مهمة `NotificationJob` لكل قناة + سجل `NotificationLog` لكل قناة،
 * بعد تطبيق التفضيلات ومنع التكرار. الإرسال الفعلي (بريد/Telegram)
 * يتم لاحقاً في عامل التصريف drain.ts عبر مسار cron — راجعه هناك.
 *
 * تدعم الإشعارات عبر: داخل التطبيق، البريد الإلكتروني، Telegram
 */

import { db } from '../db'
import {
  buildVariables,
  dedupCutoff,
  dedupWindowMinutes,
  isChannelEnabled,
  type NotificationContentSource,
} from './pipeline'
import {
  loadNotificationContentRenderer,
  type NotificationContentRenderer,
} from './template-renderer'
import { type NotificationEvent, NotificationType } from './types'

/**
 * ملخص ما تم فعله فعلياً — يُرجع بدلاً من `void` حتى لا يظن المستدعي أن كل
 * المستلمين استلموا الإشعار.
 */
export interface SendNotificationResult {
  /** عدد إشعارات `Notification` التي أُنشئت فعلياً في قاعدة البيانات */
  created: number
  /** عدد المستلمين الذين لم يُنشأ لهم إشعار (لا قناة قابلة للتوصيل) */
  skipped: number
  /** عدد مهام البريد/Telegram المنشأة بانتظار عامل التصريف (cron) */
  queued: number
  /** عدد المستلمين المستبعدين لأن إشعاراً مماثلاً موجود داخل نافذة المنع */
  deduplicated: number
}

interface RecipientRow {
  id: string
  username: string
  displayName: string | null
  telegramUrl: string | null
}

/**
 * حجم دفعة البث الواحدة. البثّ all/role غير محدود العدد عمداً (PR #111:
 * حدّ صامت يغيّر من يصله الإشعار)، لذا يُقسَّم هنا بدل تقييده:
 * - الذاكرة: التفضيلات/المستخدمون/الخرائط/صفوف الكتابة بحجم الدفعة لا N.
 * - الاستعلامات: 3 كتابات مجمّعة لكل دفعة بدل (1 + 2×قنوات) لكل مستلم.
 * - التجمع (pool): الدفعات متسلسلة عمداً — التوازي على المستلمين كان
 *   سيحجز وصلات التجمع الخمس كلها (connection_limit=5 في lib/db.ts)
 *   ويجوّع بقية التطبيق حتى P2024. أقصى تزامن هنا استعلاما القراءة.
 * 500 تطابق حدّ المستلمين الصريحين في PR #111 وتبقى معاملات الإدخال
 * المجمّع (500×~13 عموداً، و1500 صف مهام/سجلات كحد أقصى) دون حدّ
 * PostgreSQL البالغ 65535 معاملاً بهامش واسع.
 */
export const NOTIFICATION_FANOUT_CHUNK_SIZE = 500

interface DeliverableRecipient {
  userId: string
  channels: NotificationEvent['recipients'][number]['channels']
  username: string
  displayName: string | null
}

/**
 * إرسال إشعار عبر القنوات المتاحة
 */
export async function sendNotification(event: NotificationEvent): Promise<SendNotificationResult> {
  const now = new Date()
  const recipients = event.recipients

  console.log(`[notification-service] Sending ${event.type} to ${recipients.length} recipients`)

  let created = 0
  let skipped = 0
  let queued = 0
  let deduplicated = 0

  if (recipients.length === 0) return { created, skipped, queued, deduplicated }

  const windowMinutes = event.skipDeduplication ? 0 : dedupWindowMinutes(event.type)

  // Batch 6: template fetch+compile hoisted out of the recipient loop
  // (was one findFirst + two Handlebars compiles per recipient). Loaded
  // lazily on first actual send so an all-skipped/deduplicated batch
  // still performs no template query, exactly as before.
  let renderContent: NotificationContentRenderer | null = null

  // مستلمون أُنشئ لهم إشعار في دفعة سابقة من هذا الاستدعاء نفسه: استعلام
  // منع التكرار للدفعة التالية سيرى تلك الصفوف، لكن السلوك السابق كان
  // يلتقط لقطة واحدة قبل الحلقة فيُنشئ للمكرَّر مرة أخرى. نحفظ ذلك.
  // (المسار الإداري لا يمرّر مكرَّرين أصلاً: all/role فريدة من القاعدة
  // وusers تُزال مكرَّراتها في المسار.)
  const createdInThisCall = new Set<string>()

  for (let offset = 0; offset < recipients.length; offset += NOTIFICATION_FANOUT_CHUNK_SIZE) {
    const chunk = recipients.slice(offset, offset + NOTIFICATION_FANOUT_CHUNK_SIZE)
    const userIds = chunk.map((r) => r.userId)

    // استعلامان مجمّعان لكل دفعة بدل استعلام لكل مستلم. التفضيلات
    // تُجلب بالأعمدة التي يقرأها isChannelEnabled فقط، لا الصف كاملاً.
    const [preferences, users] = await Promise.all([
      db.notificationPreference.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, emailEnabled: true, pushEnabled: true, typePreferences: true },
      }),
      db.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, username: true, displayName: true, telegramUrl: true },
      }),
    ])
    const preferencesByUser = new Map(preferences.map((p) => [p.userId, p]))
    const usersById = new Map<string, RecipientRow>(users.map((u) => [u.id, u]))

    // منع التكرار: استعلام واحد لمستلمي الدفعة داخل النافذة الزمنية
    const recentByUser = new Set<string>()
    if (windowMinutes > 0) {
      const recent = await db.notification.groupBy({
        by: ['userId'],
        where: {
          userId: { in: userIds },
          type: event.type,
          createdAt: { gte: dedupCutoff(now, windowMinutes) },
        },
        _count: { _all: true },
      })
      for (const row of recent) recentByUser.add(row.userId)
    }

    const deliverable: DeliverableRecipient[] = []
    for (const recipient of chunk) {
      const recipientPreferences = preferencesByUser.get(recipient.userId) ?? null

      // القنوات التي لم يعطّلها المستخدم (عام + خاص بالنوع) — نفس فحص
      // domain PreferencePolicy.canDeliver. عامل التصريف يعيد الفحص قبل
      // الإرسال، فالتفضيلات التي تتغير بعد الكتابة ما تزال مُحترمة.
      let channels = recipient.channels.filter((c) =>
        isChannelEnabled(recipientPreferences, c, event.type),
      )

      const user = usersById.get(recipient.userId) ?? null

      // Telegram requires telegramUrl — فلترة القناة إذا لم يكن موجوداً
      if (channels.includes('telegram') && !user?.telegramUrl) {
        channels = channels.filter((c) => c !== 'telegram')
      }

      if (channels.length === 0) {
        skipped++
        continue
      }

      // منع التكرار قبل أي كتابة في القاعدة (وبعد فحص القنوات، كما كان:
      // من لا قناة له يُحسب skipped لا deduplicated)
      if (
        windowMinutes > 0 &&
        recentByUser.has(recipient.userId) &&
        !createdInThisCall.has(recipient.userId)
      ) {
        deduplicated++
        continue
      }

      deliverable.push({
        userId: recipient.userId,
        channels,
        username: user?.username ?? '',
        displayName: user?.displayName ?? null,
      })
    }

    if (deliverable.length === 0) continue

    renderContent ??= await loadNotificationContentRenderer(event.type, 'in_app')
    const render = renderContent

    const notificationRows = deliverable.map((recipient) => {
      const variables = buildVariables(
        {
          type: event.type,
          title: event.title,
          message: event.message,
          data: event.data,
          targetUrl: event.targetUrl,
          targetTitle: event.targetTitle,
          targetSlug: event.targetSlug,
          actorUsername: event.actorUsername,
        },
        { username: recipient.username, displayName: recipient.displayName },
      )
      // عرض المحتوى من القالب (in_app) مع fallback
      const content = render(variables, { title: event.title, message: event.message })
      return {
        userId: recipient.userId,
        actorId: event.actorId,
        type: event.type,
        title: content.title,
        message: content.message,
        data: event.data || {},
        targetType: event.targetType || null,
        targetId: event.targetId || null,
        targetSlug: event.targetSlug || null,
        targetTitle: event.targetTitle || null,
        targetUrl: event.targetUrl || null,
        actorUsername: event.actorUsername || null,
        actorAvatarUrl: event.actorAvatarUrl || null,
      }
    })

    // ثلاث كتابات مجمّعة في معاملة واحدة لكل دفعة: إشعارات، ثم مهام،
    // ثم سجلات. فشل الدفعة يلغيها كاملة (لا إشعار يتيم بلا مهمة/سجل
    // كما كان ممكناً بين الإنشاءات المتسلسلة)، والدفعات السابقة تبقى
    // ملتزمة — نفس فئة «بث جزئي عند الفشل» السابقة، بحدود أنظف.
    // maxWait يوافق pool_timeout=15 في lib/db.ts حتى لا تفشل الدفعة
    // تحت ضغط التجمع أبكر مما كانت تفشل الإنشاءات المفردة.
    const sentAt = new Date()
    await db.$transaction(
      async (tx) => {
        const inserted = await tx.notification.createManyAndReturn({
          data: notificationRows,
          select: { id: true, userId: true },
        })

        // ترتيب RETURNING غير مضمون تعاقدياً: نطابق بـ userId. صفوف
        // المستلم المكرَّر متماثلة المحتوى، فأي إسناد داخل طابوره صحيح.
        const idsByUser = new Map<string, string[]>()
        for (const row of inserted) {
          const queue = idsByUser.get(row.userId)
          if (queue) queue.push(row.id)
          else idsByUser.set(row.userId, [row.id])
        }

        const jobRows: Array<{
          notificationId: string
          channel: string
          status: string
          processedAt?: Date
          scheduledFor?: Date
        }> = []
        const logRows: Array<{
          notificationId: string
          channel: string
          status: string
          sentAt?: Date
        }> = []

        for (const recipient of deliverable) {
          const notificationId = idsByUser.get(recipient.userId)?.shift()
          if (!notificationId) {
            // لا يحدث إلا إن أعاد الإدخال المجمّع صفوفاً أقل مما أُرسل؛
            // إلغاء المعاملة كلها أصحّ من مهام تشير لإشعار خاطئ.
            throw new Error('notification fan-out: inserted row missing for recipient')
          }
          for (const channel of recipient.channels) {
            if (channel === 'in_app') {
              // داخل التطبيق: التسليم = وجود الصف، لذا تُغلق المهمة والسجل فوراً.
              jobRows.push({
                notificationId,
                channel: 'in_app',
                status: 'sent',
                processedAt: sentAt,
              })
              logRows.push({ notificationId, channel: 'in_app', status: 'sent', sentAt })
            } else {
              jobRows.push({
                notificationId,
                channel,
                status: 'pending',
                scheduledFor: now,
              })
              // سجل من البداية: عامل التصريف يحدّث هذا الصف بنفسه (logId ثابت
              // يُستخدم كـ requestId/بيكسل في البريد).
              logRows.push({ notificationId, channel, status: 'queued' })
            }
          }
        }

        await tx.notificationJob.createMany({ data: jobRows })
        await tx.notificationLog.createMany({ data: logRows })
      },
      { maxWait: 15_000, timeout: 30_000 },
    )

    created += deliverable.length
    queued += deliverable.reduce(
      (sum, recipient) => sum + recipient.channels.filter((c) => c !== 'in_app').length,
      0,
    )
    for (const recipient of deliverable) createdInThisCall.add(recipient.userId)
  }

  return { created, skipped, queued, deduplicated }
}

/**
 * ساعات الهدوء لم تعد تقني القناة هنا: مهمة البريد/Telegram تُنشأ ثم يؤجّلها
 * عامل التصريف (drain.ts) حتى تنتهي نافذة الهدوء بمنطقة المستلم الزمنية،
 * فلا يضيع الإشعار ولا يصل أثناء الهدوء.
 */

/** مصدر المحتوى من صف إشعار جاهز — يُستخدم أيضاً من عامل التصريف. */
export function notificationSource(notification: {
  type: string
  title: string
  message: string
  data?: unknown
  targetUrl?: string | null
  targetTitle?: string | null
  targetSlug?: string | null
  actorUsername?: string | null
}): NotificationContentSource {
  return {
    type: notification.type,
    title: notification.title,
    message: notification.message,
    data: (notification.data ?? {}) as Record<string, unknown>,
    targetUrl: notification.targetUrl,
    targetTitle: notification.targetTitle,
    targetSlug: notification.targetSlug,
    actorUsername: notification.actorUsername,
  }
}

/**
 * إرسال إشعار workflow تغيير (مستدعى عبر sendNotification أعلاه).
 *
 * محفوظ للتوافق: لا يوجد مستدعٍ له حالياً — مسار `/api/admin/mods/[id]/workflow`
 * يستخدم `lib/mod-notifications.notifyWorkflowChange` (نفس المضمون، كاتب واحد).
 */

export async function notifyWorkflowChange(params: {
  modId: string
  modName: string
  modSlug?: string
  fromStatus: string
  toStatus: string
  actorId: string
  reason?: string
  actorUsername?: string
  actorAvatarUrl?: string
}): Promise<void> {
  const {
    modId,
    modName,
    modSlug,
    fromStatus,
    toStatus,
    actorId,
    reason,
    actorUsername,
    actorAvatarUrl,
  } = params

  // Get mod author
  const mod = await db.mod.findUnique({
    where: { id: modId },
    select: { authorId: true, slug: true, name: true, teamRelation: { select: { name: true } } },
  })

  if (!mod) return

  const STATUS_LABELS: Record<string, string> = {
    DRAFT: 'مسودة',
    IN_REVIEW: 'قيد المراجعة',
    APPROVED: 'معتمد',
    PUBLISHED: 'منشور',
    ARCHIVED: 'مؤرشف',
    REJECTED: 'مرفوض',
  }

  const typeMap: Record<string, NotificationType> = {
    IN_REVIEW: NotificationType.ModSubmitted,
    APPROVED: NotificationType.ModApproved,
    REJECTED: NotificationType.ModRejected,
    PUBLISHED: NotificationType.ModPublished,
  }

  const slug = modSlug || mod.slug
  const targetUrl = slug ? `/mod/${slug}` : undefined

  await sendNotification({
    type: typeMap[toStatus] || NotificationType.AdminAction,
    title: `تحديث حالة: ${modName}`,
    message: `تم تغيير حالة التعريب من "${STATUS_LABELS[fromStatus]}" إلى "${STATUS_LABELS[toStatus]}"${reason ? `\nالسبب: ${reason}` : ''}`,
    data: { modId, modName, fromStatus, toStatus, modSlug: slug },
    recipients: [{ userId: mod.authorId, channels: ['in_app', 'email'] }],
    actorId,
    actorUsername,
    actorAvatarUrl,
    targetType: 'mod',
    targetId: modId,
    targetSlug: slug,
    targetTitle: modName,
    targetUrl,
  })
}
