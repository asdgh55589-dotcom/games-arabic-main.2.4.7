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

import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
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
import {
  BROADCAST_CHUNK_LOCK_TIMEOUT_MS,
  BROADCAST_CHUNK_STATEMENT_TIMEOUT_MS,
  BroadcastDatabaseTimeoutError,
  broadcastDatabaseTimeoutPgCode,
  isValidBroadcastIdempotencyKey,
  type NotificationEvent,
  NotificationType,
} from './types'

export { BroadcastDatabaseTimeoutError } from './types'

/** مستلم واحد فشل صراحةً — لا يُبتلع بصمت ولا يُسقط بقية الدفعة. */
export interface SendNotificationFailure {
  userId: string
  /** سبب ثابت قابل للبرمجة: recipient_not_found | foreign_key_violation | ... */
  reason: string
}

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
  /**
   * مستلمون كان إشعارهم موجوداً أصلاً تحت نفس مفتاح idempotency (محاولة
   * سابقة التزمت جزئياً، أو محاولة متزامنة بنفس المفتاح) — لم يُنشأ لهم
   * صف ولا مهمة ولا سجل جديد. صفر دائماً بلا مفتاح.
   */
  alreadyDelivered: number
  /** مستلمون فشلوا صراحةً (غير موجود، أو صف سامّ عُزل بالتنصيف) */
  failed: number
  /** تفاصيل الفشل، مقصوصة عند NOTIFICATION_FAILURES_REPORT_LIMIT */
  failures: SendNotificationFailure[]
  /** هل قُصّت قائمة failures (العدد failed يبقى دقيقاً دائماً) */
  failuresTruncated: boolean
  /**
   * هوية البث المشتقة من (actorId, idempotencyKey) للتدقيق والربط بين
   * المحاولات، أو null بلا مفتاح. بصمة hash فقط — لا المفتاح الخام.
   */
  broadcastId: string | null
  /** حُذف actorId لأنه لم يعد موجوداً، فأُنشئت الإشعارات بلا فاعل */
  actorDropped: boolean
}

/** سقف تفاصيل الفشل المُعادة؛ بثّ سامّ بالكامل لا يُضخّم الاستجابة بلا حد. */
export const NOTIFICATION_FAILURES_REPORT_LIMIT = 1000

/**
 * نفس مفتاح idempotency بمحتوى أو قنوات مختلفة: رفض صريح (409 في
 * المسار) بدل كتم بثّ شرعي أو خلط محتوَيين تحت هوية واحدة.
 */
export class BroadcastIdempotencyConflictError extends Error {
  readonly code = 'IDEMPOTENCY_CONFLICT'
  readonly status = 409
  constructor() {
    super('idempotency key was already used with a different broadcast payload')
    this.name = 'BroadcastIdempotencyConflictError'
  }
}

export class InvalidBroadcastIdempotencyKeyError extends Error {
  readonly code = 'INVALID_IDEMPOTENCY_KEY'
  readonly status = 422
  constructor() {
    super('idempotency key must be 1-128 characters of [A-Za-z0-9_-]')
    this.name = 'InvalidBroadcastIdempotencyKeyError'
  }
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
  /** القنوات كما طلبها المستدعي قبل فلترة التفضيلات — تُربط ببصمة الصف */
  requestedChannels: NotificationEvent['recipients'][number]['channels']
  username: string
  displayName: string | null
  /** معرّف حتمي عند وجود مفتاح idempotency، وإلا null (cuid افتراضي) */
  notificationId: string | null
  rowHash: string | null
}

interface PreparedItem {
  recipient: DeliverableRecipient
  row: {
    id?: string
    userId: string
    actorId: string | null
    type: string
    title: string
    message: string
    data: Prisma.InputJsonValue
    targetType: string | null
    targetId: string | null
    targetSlug: string | null
    targetTitle: string | null
    targetUrl: string | null
    actorUsername: string | null
    actorAvatarUrl: string | null
  }
  /** المعرّف المُدخل فعلياً (يُسند داخل المعاملة في المسار غير المفتاحي) */
  insertedId: string | null
}

/**
 * هوية البث الحتمية (بلا أي تغيير مخطط):
 * `Notification.id` نصّي `@default(cuid())` بلا قيود فريدة أخرى، فيمكن
 * تمرير معرّف صريح. النطاق = hash(actorId + المفتاح) حتى لا يتصادم
 * مديران يستعملان نفس المفتاح، ومعرّف المستلم =
 * `nb_<scope>_<hash(scope:userId:occurrence)>`. رقم الوقوع يحفظ سلوك
 * المستلم المكرَّر في القائمة نفسها (صفّان شرعيان) ويبقى ثابتاً عند
 * إعادة نفس الطلب. المفتاح الخام لا يُخزَّن أبداً — بصمات hash فقط في
 * `data._broadcast` (تظهر للمستلم عبر API القائمة، فلا سرّ فيها).
 * NotificationBatch/batchId موجودان في المخطط لكن لا كاتب لهما هنا،
 * وربطهما كان سيتطلب إنشاء صف دفعة لكل بثّ وتغيير دلالات totalJobs —
 * المعرّف الحتمي وحده يكفي للاستئناف الآمن بلا مخطط جديد.
 */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex')
}

function broadcastScope(actorId: string | undefined, key: string): string {
  return sha256Hex(`broadcast:v1:${actorId ?? ''}:${key}`).slice(0, 32)
}

function deterministicNotificationId(scope: string, userId: string, occurrence: number): string {
  return `nb_${scope}_${sha256Hex(`${scope}:${userId}:${occurrence}`).slice(0, 32)}`
}

/** مدى المفتاح الأساسي لكل صفوف نطاق بثّ واحد: [prefix, upper). */
function broadcastScopeRange(scope: string): { gte: string; lt: string } {
  const prefix = `nb_${scope}_`
  const upper = prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)
  return { gte: prefix, lt: upper }
}

/** JSON قانوني بمفاتيح مرتبة — بصمة المحتوى لا تعتمد على ترتيب الإدخال. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

/**
 * بصمة محتوى البث: النوع/العنوان/الرسالة/البيانات/الهدف/الفاعل.
 * قائمة المستلمين خارجها عمداً: إعادة محاولة بثّ all/role بعد انضمام
 * مستخدم جديد يجب أن تستأنف وتوصّل للجدد، لا أن تُرفض 409. القنوات
 * تُربط لكل صف على حدة (rowHash) لأنها قد تختلف بين المستلمين.
 */
function broadcastPayloadHash(event: NotificationEvent): string {
  const { _broadcast: _ignored, ...data } = event.data ?? {}
  return sha256Hex(
    canonicalJson({
      type: event.type,
      title: event.title,
      message: event.message,
      data,
      actorId: event.actorId ?? null,
      actorUsername: event.actorUsername ?? null,
      actorAvatarUrl: event.actorAvatarUrl ?? null,
      targetType: event.targetType ?? null,
      targetId: event.targetId ?? null,
      targetSlug: event.targetSlug ?? null,
      targetTitle: event.targetTitle ?? null,
      targetUrl: event.targetUrl ?? null,
      skipDeduplication: event.skipDeduplication ?? false,
    }),
  ).slice(0, 32)
}

function broadcastRowHash(payloadHash: string, requestedChannels: string[]): string {
  return sha256Hex(`${payloadHash}:${[...requestedChannels].sort().join(',')}`).slice(0, 32)
}

interface StoredBroadcastMeta {
  scope: string
  payloadHash: string
  rowHash: string
}

function storedBroadcastMeta(data: unknown): StoredBroadcastMeta | null {
  if (!data || typeof data !== 'object') return null
  const meta = (data as Record<string, unknown>)._broadcast
  if (!meta || typeof meta !== 'object') return null
  const { scope, payloadHash, rowHash } = meta as Record<string, unknown>
  if (typeof scope !== 'string' || typeof payloadHash !== 'string' || typeof rowHash !== 'string') {
    return null
  }
  return { scope, payloadHash, rowHash }
}

/**
 * أخطاء قيود/بيانات يعزلها التنصيف: صف واحد سامّ (مستلم حُذف بين
 * التحقق والإدخال، قيمة أطول من العمود...) لا يجوز أن يُسقط 499
 * سليماً معه. أخطاء البنية (اتصال، مهلة تجمع، timeout معاملة) ليست
 * سامّة: تنتشر كما قبل، والمحاولة التالية بالمفتاح تستأنف بأمان —
 * تنصيفها كان سيضاعف المحاولات ضد قاعدة ساقطة ويحوّل 500 صادقة إلى
 * «نجاح» مليء بالفشل.
 */
const POISON_ERROR_CODES = new Set(['P2000', 'P2002', 'P2003', 'P2005', 'P2006', 'P2011', 'P2020'])

function prismaErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown })?.code
  return typeof code === 'string' ? code : null
}

function isPoisonError(error: unknown): boolean {
  const code = prismaErrorCode(error)
  return code !== null && POISON_ERROR_CODES.has(code)
}

function poisonReason(error: unknown): string {
  switch (prismaErrorCode(error)) {
    case 'P2003':
      return 'foreign_key_violation'
    case 'P2002':
      return 'unique_violation'
    case 'P2000':
      return 'value_too_long'
    default:
      return `db_constraint_${prismaErrorCode(error) ?? 'unknown'}`
  }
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
  let alreadyDelivered = 0
  let failed = 0
  const failures: SendNotificationFailure[] = []
  let failuresTruncated = false
  let actorDropped = false

  const recordFailure = (userId: string, reason: string) => {
    failed++
    if (failures.length < NOTIFICATION_FAILURES_REPORT_LIMIT) failures.push({ userId, reason })
    else failuresTruncated = true
  }

  // مفتاح غير صالح يُرفض صراحةً ولا يُتجاهل: تجاهله بصمت كان سيعيد
  // خطر التكرار الذي طلب المستدعي الحماية منه أصلاً.
  if (event.idempotencyKey !== undefined && !isValidBroadcastIdempotencyKey(event.idempotencyKey)) {
    throw new InvalidBroadcastIdempotencyKeyError()
  }
  const scope = event.idempotencyKey ? broadcastScope(event.actorId, event.idempotencyKey) : null
  const payloadHash = scope ? broadcastPayloadHash(event) : null
  const broadcastId = scope ? `nb_${scope}` : null

  const result = (): SendNotificationResult => ({
    created,
    skipped,
    queued,
    deduplicated,
    alreadyDelivered,
    failed,
    failures,
    failuresTruncated,
    broadcastId,
    actorDropped,
  })

  if (recipients.length === 0) return result()

  // فحص تعارض مبكر قبل أي كتابة: أي صف سابق من هذا البثّ (نطاق
  // المعرّفات الحتمية مدى واحد على المفتاح الأساسي) بمحتوى مختلف
  // يعني إعادة استعمال المفتاح لبثّ آخر. المدى [prefix, prefix+1)
  // يستعمل فهرس PK بدل LIKE قد يمسح الجدول.
  if (scope && payloadHash) {
    const probe = await db.notification.findFirst({
      where: { id: broadcastScopeRange(scope) },
      select: { id: true, data: true },
    })
    const meta = probe ? storedBroadcastMeta(probe.data) : null
    if (meta && meta.scope === scope && meta.payloadHash !== payloadHash) {
      throw new BroadcastIdempotencyConflictError()
    }
  }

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

  // رقم وقوع كل مستلم داخل القائمة الأصلية — جزء من المعرّف الحتمي.
  const occurrenceByIndex: number[] = []
  {
    const seen = new Map<string, number>()
    for (const recipient of recipients) {
      const occurrence = seen.get(recipient.userId) ?? 0
      occurrenceByIndex.push(occurrence)
      seen.set(recipient.userId, occurrence + 1)
    }
  }

  // فحص مسبق شامل قبل أي كتابة: كل معرّفات المستلمين الحتمية تُفحص
  // (دفعات 500 على المفتاح الأساسي) ضد بصمة المحتوى وقنوات كل صف.
  // بدونه كان تعارض قنوات في دفعة لاحقة يُكتشف بعد التزام دفعات
  // «طازجة» سابقة — 409 بعد كتابة جزئية. الفحص لكل دفعة داخل الحلقة
  // يبقى كما هو (تصنيف alreadyDelivered وسباقات ما بعد الفحص)،
  // وهذا الفحص لا يحتفظ بنتائجه حتى تبقى الذاكرة بحجم الدفعة.
  // التكلفة: استعلام إضافي لكل دفعة في المسار المفتاحي فقط.
  if (scope && payloadHash) {
    for (let offset = 0; offset < recipients.length; offset += NOTIFICATION_FANOUT_CHUNK_SIZE) {
      const batch = recipients.slice(offset, offset + NOTIFICATION_FANOUT_CHUNK_SIZE)
      const batchIds = batch.map((recipient, i) =>
        deterministicNotificationId(scope, recipient.userId, occurrenceByIndex[offset + i]),
      )
      const existing = await db.notification.findMany({
        where: { id: { in: batchIds } },
        select: { id: true, data: true },
      })
      if (existing.length === 0) continue
      const existingById = new Map(existing.map((row) => [row.id, row.data]))
      for (let i = 0; i < batch.length; i++) {
        const data = existingById.get(batchIds[i])
        if (data === undefined) continue
        const meta = storedBroadcastMeta(data)
        if (
          !meta ||
          meta.scope !== scope ||
          meta.payloadHash !== payloadHash ||
          meta.rowHash !== broadcastRowHash(payloadHash, batch[i].channels)
        ) {
          throw new BroadcastIdempotencyConflictError()
        }
      }
    }
  }

  // الفاعل يُتحقق منه مرة واحدة ركوباً على استعلام مستخدمي الدفعة
  // الأولى (بلا استعلام إضافي): فاعل محذوف كان سيُسقط كل دفعة بخطأ
  // FK. دلالة المخطط onDelete:SetNull تقول إن الإشعار بلا فاعل صالح،
  // فنُسقط الفاعل ونبلّغ actorDropped بدل إسقاط البثّ كله.
  let effectiveActorId: string | null = event.actorId ?? null
  let actorChecked = false

  /**
   * كتابة مجموعة صفوف في معاملة واحدة، مع عزل الصف السامّ بالتنصيف
   * المتكرر عند أخطاء القيود. العدّادات لا تُمسّ إلا بعد التزام
   * المعاملة، فلا يُحسب صف أُلغي مع دفعته.
   */
  const writeItems = async (items: PreparedItem[], existenceRechecked: boolean): Promise<void> => {
    try {
      const outcome = await db.$transaction(
        async (tx) => {
          // حدود انتظار محدودة داخل المعاملة فقط (set_config بقيمة
          // is_local=true): انتظار القفل الاستشاري أدناه — أو أقفال
          // الصفوف/FK أثناء الإدخال المجمّع — كان بلا حدّ فعلياً؛
          // مهلة معاملة Prisma (30s) لا تقطع عبارة عالقة، ومهلة
          // المقبس (30s) تقتل الوصلة بدل إلغاء نظيف، وخمس محاولات
          // متنازعة كانت تحجز وصلات التجمع كلها (connection_limit=5)
          // حتى تفشل استعلامات لا علاقة لها بـ P2024. lock_timeout
          // 10s يحرّر الوصلة قبل مهلة التجمع (15s)، وstatement_timeout
          // 25s يلغي العبارة العالقة في القاعدة قبل مهلتي Prisma
          // والمقبس (30s). الإعداد محلي للمعاملة: لا يتسرب إلى جلسة
          // الوصلة المجمّعة بعد الالتزام/الإلغاء. عبارة منفصلة قبل
          // عبارة القفل عمداً — ترتيب تقييم SELECT واحد غير مضمون،
          // فقد يُؤخذ القفل قبل تفعيل الحدّ.
          await tx.$executeRaw`SELECT set_config('lock_timeout', ${`${BROADCAST_CHUNK_LOCK_TIMEOUT_MS}ms`}, true), set_config('statement_timeout', ${`${BROADCAST_CHUNK_STATEMENT_TIMEOUT_MS}ms`}, true)`
          if (scope && payloadHash) {
            // قفل استشاري بمعاملة واحدة لكل دفعة على نطاق البثّ
            // (سابقة backup.ts): محاولتان متزامنتان بنفس المفتاح لا
            // تكتبان دفعة في الوقت نفسه، فإعادة فحص النطاق داخل
            // القفل ترى ما التزمته المحاولة الأخرى. بدونه كانت
            // محاولتان بمحتوى مختلف ومستلمين منفصلين تلتزمان معاً
            // مخلوطتين تحت نطاق واحد بلا 409. القفل لدفعة واحدة لا
            // للبثّ كله: حجز وصلة من التجمع (5) طوال بثّ غير محدود
            // الحجم غير آمن. بقية معروفة: تعارض قنوات لا يُكتشف إلا
            // عند بلوغ الصفوف المتنازع عليها، فقد تلتزم دفعات
            // «طازجة» سابقة من الخاسر قبل 409.
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`nb:${scope}`}))`
            const probe = await tx.notification.findFirst({
              where: { id: broadcastScopeRange(scope) },
              select: { id: true, data: true },
            })
            const meta = probe ? storedBroadcastMeta(probe.data) : null
            if (meta && meta.scope === scope && meta.payloadHash !== payloadHash) {
              throw new BroadcastIdempotencyConflictError()
            }
          }
          const inserted = await tx.notification.createManyAndReturn({
            data: items.map((item) => item.row),
            // ON CONFLICT DO NOTHING: محاولة متزامنة بنفس المفتاح
            // سبقتنا إلى بعض الصفوف — تُرجع المُدخل فعلاً فقط،
            // فلا مهام/سجلات مكررة. أخطاء FK لا يبتلعها هذا الخيار.
            skipDuplicates: true,
            select: { id: true, userId: true },
          })

          const insertedItems: PreparedItem[] = []
          const missingItems: PreparedItem[] = []
          if (scope) {
            const insertedIds = new Set(inserted.map((row) => row.id))
            for (const item of items) {
              if (item.recipient.notificationId && insertedIds.has(item.recipient.notificationId)) {
                item.insertedId = item.recipient.notificationId
                insertedItems.push(item)
              } else {
                missingItems.push(item)
              }
            }
          } else {
            // ترتيب RETURNING غير مضمون تعاقدياً: نطابق بـ userId. صفوف
            // المستلم المكرَّر متماثلة المحتوى، فأي إسناد داخل طابوره صحيح.
            const idsByUser = new Map<string, string[]>()
            for (const row of inserted) {
              const queue = idsByUser.get(row.userId)
              if (queue) queue.push(row.id)
              else idsByUser.set(row.userId, [row.id])
            }
            for (const item of items) {
              const notificationId = idsByUser.get(item.recipient.userId)?.shift()
              if (!notificationId) {
                // لا يحدث إلا إن أعاد الإدخال المجمّع صفوفاً أقل مما أُرسل؛
                // إلغاء المعاملة كلها أصحّ من مهام تشير لإشعار خاطئ.
                throw new Error('notification fan-out: inserted row missing for recipient')
              }
              item.insertedId = notificationId
              insertedItems.push(item)
            }
          }

          // صفوف تخطّاها الإدخال لوجودها: تحقق من بصمتها داخل نفس
          // المعاملة — محاولة متزامنة بمحتوى مختلف تعارضٌ يُلغي
          // دفعتنا، لا «وُصّل» صامت بمحتوى آخر.
          const alreadyItems: PreparedItem[] = []
          const skippedItems: PreparedItem[] = []
          if (scope && payloadHash && missingItems.length > 0) {
            const existing = await tx.notification.findMany({
              where: {
                id: {
                  in: missingItems
                    .map((item) => item.recipient.notificationId)
                    .filter((id): id is string => id !== null),
                },
              },
              select: { id: true, data: true },
            })
            const existingById = new Map(existing.map((row) => [row.id, row.data]))
            for (const item of missingItems) {
              const data = item.recipient.notificationId
                ? existingById.get(item.recipient.notificationId)
                : undefined
              if (data === undefined) {
                // حُذف بين التخطي والفحص (حذف مستخدم متزامن مثلاً):
                // فشل صريح لا نجاح وهمي.
                skippedItems.push(item)
                continue
              }
              const meta = storedBroadcastMeta(data)
              if (
                !meta ||
                meta.scope !== scope ||
                meta.payloadHash !== payloadHash ||
                meta.rowHash !== item.recipient.rowHash
              ) {
                throw new BroadcastIdempotencyConflictError()
              }
              alreadyItems.push(item)
            }
          }

          const sentAt = new Date()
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

          // مهام وسجلات للمُدخل فعلاً فقط — الموجود سابقاً له مهامه.
          for (const item of insertedItems) {
            const notificationId = item.insertedId as string
            for (const channel of item.recipient.channels) {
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

          if (jobRows.length > 0) await tx.notificationJob.createMany({ data: jobRows })
          if (logRows.length > 0) await tx.notificationLog.createMany({ data: logRows })

          return { insertedItems, alreadyItems, skippedItems }
        },
        // maxWait يوافق pool_timeout=15 في lib/db.ts حتى لا تفشل الدفعة
        // تحت ضغط التجمع أبكر مما كانت تفشل الإنشاءات المفردة.
        { maxWait: 15_000, timeout: 30_000 },
      )

      created += outcome.insertedItems.length
      queued += outcome.insertedItems.reduce(
        (sum, item) => sum + item.recipient.channels.filter((c) => c !== 'in_app').length,
        0,
      )
      alreadyDelivered += outcome.alreadyItems.length
      for (const item of outcome.skippedItems) {
        recordFailure(item.recipient.userId, 'insert_skipped')
      }
      for (const item of [...outcome.insertedItems, ...outcome.alreadyItems]) {
        createdInThisCall.add(item.recipient.userId)
      }
    } catch (error) {
      if (error instanceof BroadcastIdempotencyConflictError) throw error
      // انتهاء حدّ الانتظار (55P03/57014): المعاملة أُلغيت ذرياً فلا
      // صفوف جزئية من هذه الدفعة، والدفعات السابقة ملتزمة. خطأ
      // قابل لإعادة المحاولة بنفس المفتاح (503 في المسار) — ليس
      // صفاً ساماً، فلا تنصيف ولا فشل لكل مستلم: التنصيف ضد قفل
      // متنازع عليه كان سيضاعف الانتظار نفسه.
      const timeoutPgCode = broadcastDatabaseTimeoutPgCode(error)
      if (timeoutPgCode) throw new BroadcastDatabaseTimeoutError(timeoutPgCode)
      if (!isPoisonError(error)) throw error

      // إعادة تحقق وجود واحدة لكل دفعة (مسار فشل فقط) قبل التنصيف:
      // فاعل حُذف بعد فحص الدفعة الأولى يُسمّم كل الصفوف، ومستلمون
      // حُذفوا سباقاً بين قراءة الدفعة والإدخال يُسمّمونها بـ FK —
      // تنصيفهما كان يكلّف O(k log n) معاملة (كل واحدة بقفل استشاري
      // وإعادة فحص نطاق في المسار المفتاحي) لعزل صفوف نعرف سببها.
      // استعلام وجود واحد (فاعل + مستلمو الدفعة) يُسقط الفاعل
      // المفقود (actorDropped، دلالة onDelete:SetNull) ويُبلّغ عن
      // المستلمين المفقودين فشلاً صريحاً recipient_not_found، ثم
      // تُعاد محاولة الباقي مرة واحدة. إن لم يختفِ أحد (سمّ غير FK
      // كقيمة أطول من العمود، أو مستلم موجود ما يزال يفشل) أو فشلت
      // إعادة المحاولة، يبقى التنصيف هو الاحتياط كما كان — ولا
      // يُعاد التحقق داخل أنصاف التنصيف حتى تبقى التكلفة استعلاماً
      // واحداً + معاملة إعادة واحدة لكل دفعة فاشلة. خطأ بنية في
      // استعلام التحقق نفسه ينتشر (500 صادقة، إعادة بالمفتاح تستأنف)
      // ولا يُحوَّل إلى فشل جماعي مُبلَّغ.
      if (!existenceRechecked) {
        const recipientIds = [...new Set(items.map((item) => item.recipient.userId))]
        const existingRows = await db.user.findMany({
          where: {
            id: { in: effectiveActorId ? [...recipientIds, effectiveActorId] : recipientIds },
          },
          select: { id: true },
        })
        const existingIds = new Set(existingRows.map((row) => row.id))
        let droppedSomething = false
        if (effectiveActorId && !existingIds.has(effectiveActorId)) {
          actorDropped = true
          effectiveActorId = null
          for (const item of items) item.row.actorId = null
          droppedSomething = true
        }
        const remaining = items.filter((item) => existingIds.has(item.recipient.userId))
        for (const item of items) {
          if (!existingIds.has(item.recipient.userId)) {
            recordFailure(item.recipient.userId, 'recipient_not_found')
            droppedSomething = true
          }
        }
        if (droppedSomething) {
          if (remaining.length === 0) return
          return writeItems(remaining, true)
        }
        existenceRechecked = true
      }

      if (items.length === 1) {
        recordFailure(items[0].recipient.userId, poisonReason(error))
        return
      }
      const mid = Math.floor(items.length / 2)
      await writeItems(items.slice(0, mid), existenceRechecked)
      await writeItems(items.slice(mid), existenceRechecked)
    }
  }

  for (let offset = 0; offset < recipients.length; offset += NOTIFICATION_FANOUT_CHUNK_SIZE) {
    const chunk = recipients.slice(offset, offset + NOTIFICATION_FANOUT_CHUNK_SIZE)
    const userIds = chunk.map((r) => r.userId)
    const queryUserIds =
      !actorChecked && effectiveActorId ? [...userIds, effectiveActorId] : userIds

    // استعلامان مجمّعان لكل دفعة بدل استعلام لكل مستلم. التفضيلات
    // تُجلب بالأعمدة التي يقرأها isChannelEnabled فقط، لا الصف كاملاً.
    const [preferences, users] = await Promise.all([
      db.notificationPreference.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, emailEnabled: true, pushEnabled: true, typePreferences: true },
      }),
      db.user.findMany({
        where: { id: { in: queryUserIds } },
        select: { id: true, username: true, displayName: true, telegramUrl: true },
      }),
    ])
    const preferencesByUser = new Map(preferences.map((p) => [p.userId, p]))
    const usersById = new Map<string, RecipientRow>(users.map((u) => [u.id, u]))

    if (!actorChecked && effectiveActorId) {
      actorChecked = true
      if (!usersById.has(effectiveActorId)) {
        actorDropped = true
        effectiveActorId = null
      }
    }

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

    // وجود سابق تحت نفس المفتاح يُفحص قبل تصنيف التفضيلات/منع
    // التكرار: من وصله الإشعار فعلاً يُحسب alreadyDelivered حتى لو
    // غيّر تفضيلاته بعدها أو وقع داخل نافذة منع التكرار، وبصمة
    // مختلفة (محتوى/قنوات) تعارضٌ قبل كتابة هذه الدفعة.
    const existingById = new Map<string, unknown>()
    if (scope) {
      const chunkIds = chunk.map((recipient, i) =>
        deterministicNotificationId(scope, recipient.userId, occurrenceByIndex[offset + i]),
      )
      const existing = await db.notification.findMany({
        where: { id: { in: chunkIds } },
        select: { id: true, data: true },
      })
      for (const row of existing) existingById.set(row.id, row.data)
    }

    const deliverable: DeliverableRecipient[] = []
    for (let i = 0; i < chunk.length; i++) {
      const recipient = chunk[i]
      const notificationId = scope
        ? deterministicNotificationId(scope, recipient.userId, occurrenceByIndex[offset + i])
        : null
      const rowHash =
        scope && payloadHash ? broadcastRowHash(payloadHash, recipient.channels) : null

      if (notificationId && existingById.has(notificationId)) {
        const meta = storedBroadcastMeta(existingById.get(notificationId))
        if (
          !meta ||
          meta.scope !== scope ||
          meta.payloadHash !== payloadHash ||
          meta.rowHash !== rowHash
        ) {
          throw new BroadcastIdempotencyConflictError()
        }
        alreadyDelivered++
        createdInThisCall.add(recipient.userId)
        continue
      }

      const user = usersById.get(recipient.userId) ?? null
      if (!user) {
        // مستلم غير موجود (حُذف أو معرّف خاطئ): فشل صريح معزول،
        // لا خطأ FK يُلغي الدفعة كلها كما كان.
        recordFailure(recipient.userId, 'recipient_not_found')
        continue
      }

      const recipientPreferences = preferencesByUser.get(recipient.userId) ?? null

      // القنوات التي لم يعطّلها المستخدم (عام + خاص بالنوع) — نفس فحص
      // domain PreferencePolicy.canDeliver. عامل التصريف يعيد الفحص قبل
      // الإرسال، فالتفضيلات التي تتغير بعد الكتابة ما تزال مُحترمة.
      let channels = recipient.channels.filter((c) =>
        isChannelEnabled(recipientPreferences, c, event.type),
      )

      // Telegram requires telegramUrl — فلترة القناة إذا لم يكن موجوداً
      if (channels.includes('telegram') && !user.telegramUrl) {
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
        requestedChannels: recipient.channels,
        username: user.username,
        displayName: user.displayName,
        notificationId,
        rowHash,
      })
    }

    if (deliverable.length === 0) continue

    renderContent ??= await loadNotificationContentRenderer(event.type, 'in_app')
    const render = renderContent

    const items: PreparedItem[] = deliverable.map((recipient) => {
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
        recipient,
        insertedId: null,
        row: {
          ...(recipient.notificationId ? { id: recipient.notificationId } : {}),
          userId: recipient.userId,
          actorId: effectiveActorId,
          type: event.type,
          title: content.title,
          message: content.message,
          data:
            scope && payloadHash
              ? {
                  ...(event.data ?? {}),
                  _broadcast: { v: 1, scope, payloadHash, rowHash: recipient.rowHash },
                }
              : event.data || {},
          targetType: event.targetType || null,
          targetId: event.targetId || null,
          targetSlug: event.targetSlug || null,
          targetTitle: event.targetTitle || null,
          targetUrl: event.targetUrl || null,
          actorUsername: event.actorUsername || null,
          actorAvatarUrl: event.actorAvatarUrl || null,
        },
      }
    })

    // ثلاث كتابات مجمّعة في معاملة واحدة لكل دفعة: إشعارات، ثم مهام،
    // ثم سجلات. فشل بنية يلغي الدفعة وينتشر (الدفعات السابقة ملتزمة،
    // وإعادة المحاولة بالمفتاح تستأنف)؛ فشل قيد يُنصَّف لعزل الصف
    // السامّ وحده مع بقاء البقية ملتزمة ومُبلَّغاً عن الفاشل صراحةً.
    await writeItems(items, false)
  }

  return result()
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
