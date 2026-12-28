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
