/**
 * lib/notifications/types.ts — أنواع الإشعارات المتعددة القنوات
 */

export enum NotificationType {
  CommentReply = 'comment_reply',
  Like = 'like',
  ModEndorse = 'mod_endorse',
  ModEndorseMilestone = 'mod_endorse_milestone',
  ModFeatured = 'mod_featured',
  TierUpgrade = 'tier_upgrade',
  SpecialRoleAssigned = 'special_role_assigned',
  SpecialRoleRemoved = 'special_role_removed',
  AdminAction = 'admin_action',
  AdminUserRegister = 'admin_user_register',
  AdminRequest = 'admin_request',
  AdminReport = 'admin_report',
  AdminMilestone = 'admin_milestone',
  // New types for Phase 6
  ModSubmitted = 'mod_submitted',
  ModApproved = 'mod_approved',
  ModRejected = 'mod_rejected',
  ModPublished = 'mod_published',
  ModScheduled = 'mod_scheduled',
  NewComment = 'new_comment',
  NewReport = 'new_report',
  NewVersion = 'new_version',
  BackupCompleted = 'backup_completed',
  SystemAlert = 'system_alert',
}

export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  [NotificationType.CommentReply]: 'رد على تعليق',
  [NotificationType.Like]: 'إعجاب',
  [NotificationType.ModEndorse]: 'تصويت على تعريب',
  [NotificationType.ModEndorseMilestone]: 'إنجاز تصويت',
  [NotificationType.ModFeatured]: 'تعريب مميز',
  [NotificationType.TierUpgrade]: 'ترقية مستوى',
  [NotificationType.SpecialRoleAssigned]: 'دور مخصص',
  [NotificationType.SpecialRoleRemoved]: 'إزالة دور',
  [NotificationType.AdminAction]: 'إجراء إداري',
  [NotificationType.AdminUserRegister]: 'تسجيل مستخدم',
  [NotificationType.AdminRequest]: 'طلب مستخدم',
  [NotificationType.AdminReport]: 'بلاغ',
  [NotificationType.AdminMilestone]: 'إنجاز إداري',
  [NotificationType.ModSubmitted]: 'تعريب مقدم',
  [NotificationType.ModApproved]: 'تعريب معتمد',
  [NotificationType.ModRejected]: 'تعريب مرفوض',
  [NotificationType.ModPublished]: 'تعريب منشور',
  [NotificationType.ModScheduled]: 'تعريب مجدول',
  [NotificationType.NewComment]: 'تعليق جديد',
  [NotificationType.NewReport]: 'بلاغ جديد',
  [NotificationType.NewVersion]: 'إصدار جديد',
  [NotificationType.BackupCompleted]: 'نسخ احتياطي مكتمل',
  [NotificationType.SystemAlert]: 'تنبيه النظام',
}

export type NotificationChannel = 'in_app' | 'email' | 'telegram'

/**
 * Broadcast idempotency key contract — mirrors src/lib/idempotency.ts
 * (the `Idempotency-Key` header pattern): 1-128 chars of [A-Za-z0-9_-].
 * Unlike that Redis response cache, the broadcast key is bound durably to
 * deterministic Notification primary keys in service.ts, so a retry after
 * a partial fan-out resumes instead of duplicating committed chunks.
 */
export const BROADCAST_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{1,128}$/

export function isValidBroadcastIdempotencyKey(key: unknown): key is string {
  return typeof key === 'string' && BROADCAST_IDEMPOTENCY_KEY_RE.test(key)
}

/**
 * Bounded database waiting inside one broadcast chunk transaction.
 *
 * `lock_timeout` (10s) is deliberately below the 15s pool/transaction
 * start timeouts in lib/db.ts: a chunk waiting on the per-scope advisory
 * lock (or a row/FK lock during the bulk inserts) must give its pooled
 * connection back before unrelated queries start failing with P2024
 * against the 5-connection pool. `statement_timeout` (25s) is below
 * Prisma's 30s interactive-transaction timeout and the 30s socket
 * timeout, so a stuck statement aborts cleanly in the database (chunk
 * rolls back atomically) instead of dying at the socket with the
 * connection in an unknown state. Both are applied transaction-locally
 * (`set_config(..., true)`) as the first statement of every chunk
 * transaction, so nothing leaks into the pooled session afterwards.
 * Legitimate chunk statements (500-row notification insert, <=1500
 * job/log rows) are orders of magnitude below 25s; the bound only
 * bites under real contention or a stalled database.
 */
export const BROADCAST_CHUNK_LOCK_TIMEOUT_MS = 10_000
export const BROADCAST_CHUNK_STATEMENT_TIMEOUT_MS = 25_000
/** Suggested client backoff after a bounded-wait timeout (seconds). */
export const BROADCAST_TIMEOUT_RETRY_AFTER_SECONDS = 10

/**
 * A chunk transaction aborted because bounded database waiting expired
 * (PostgreSQL 55P03 lock timeout, or 57014 statement timeout). The
 * chunk rolled back atomically — no partial notification/job/log rows
 * from it — while earlier chunks stay committed. Retryable: retrying
 * with the same idempotency key resumes exactly where it stopped.
 * Mapped to 503 + Retry-After at the send route; never treated as a
 * poison recipient (no bisect, no per-recipient failure entries).
 */
export class BroadcastDatabaseTimeoutError extends Error {
  readonly code = 'BROADCAST_DATABASE_TIMEOUT'
  readonly status = 503
  readonly retryAfterSeconds = BROADCAST_TIMEOUT_RETRY_AFTER_SECONDS
  /** PostgreSQL SQLSTATE that caused the abort: 55P03 | 57014. */
  readonly pgCode: string
  constructor(pgCode: string) {
    super('broadcast chunk aborted: bounded database wait timed out; retry with the same key')
    this.name = 'BroadcastDatabaseTimeoutError'
    this.pgCode = pgCode
  }
}

const DATABASE_TIMEOUT_PG_CODES = new Set(['55P03', '57014'])

/**
 * Extract the PostgreSQL SQLSTATE from a Prisma error, if it is a
 * bounded-wait timeout. Raw queries surface as Prisma P2010 with the
 * SQLSTATE in `meta.code`; model queries may carry it in `meta.code`
 * or directly on `code`. Message text is only a fallback for the two
 * exact server messages, never a substring guess on other errors.
 */
export function broadcastDatabaseTimeoutPgCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null
  if (error instanceof BroadcastDatabaseTimeoutError) return error.pgCode
  const err = error as { code?: unknown; meta?: unknown; message?: unknown; pgCode?: unknown }
  const meta =
    err.meta && typeof err.meta === 'object' ? (err.meta as Record<string, unknown>) : null
  for (const candidate of [meta?.code, err.pgCode, err.code]) {
    if (typeof candidate === 'string' && DATABASE_TIMEOUT_PG_CODES.has(candidate)) {
      return candidate
    }
  }
  const metaMessage = typeof meta?.message === 'string' ? meta.message : ''
  const message = `${metaMessage} ${typeof err.message === 'string' ? err.message : ''}`
  if (message.includes('canceling statement due to lock timeout')) return '55P03'
  if (message.includes('canceling statement due to statement timeout')) return '57014'
  return null
}

export function isBroadcastDatabaseTimeoutError(error: unknown): boolean {
  return broadcastDatabaseTimeoutPgCode(error) !== null
}

export interface NotificationRecipient {
  userId: string
  channels: NotificationChannel[]
}

export interface NotificationEvent {
  type: NotificationType
  title: string
  message: string
  data?: Record<string, any>
  recipients: NotificationRecipient[]
  actorId?: string
  // Interactive target
  targetType?: 'mod' | 'profile' | 'team' | 'comment' | 'news'
  targetId?: string
  targetSlug?: string
  targetTitle?: string
  targetUrl?: string
  // Actor info
  actorUsername?: string
  actorAvatarUrl?: string
  /**
   * تجاوز منع التكرار لهذا الحدث (لرسائل لا يجوز أن تضيع مثل تنبيه إداري
   * متعدد الأحداث). الافتراضي: تُطبَّق نافذة النوع من سياسة domain.
   */
  skipDeduplication?: boolean
  /**
   * Opt-in broadcast identity. When set, each recipient's Notification id
   * is derived deterministically from (actorId, idempotencyKey, userId,
   * occurrence), so retrying the same broadcast after a partial failure
   * inserts only the recipients that never committed — no duplicates, no
   * duplicate jobs/logs. The key is bound to a hash of the content:
   * reusing it with different content/channels is a conflict (409 at the
   * route), never a silent suppression. Without a key, ids stay random
   * cuids and a retry cannot be told apart from a legitimate repeat
   * broadcast of the same content, so it duplicates — callers that retry
   * MUST supply a key (and a stable actorId, which scopes the key).
   */
  idempotencyKey?: string
}
