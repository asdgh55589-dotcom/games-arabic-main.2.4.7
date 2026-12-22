/**
 * lib/backup.ts — خدمة النسخ الاحتياطي التلقائي
 *
 * تدعم النسخ الاحتياطي للقاعدة البيانات والملفات مع سياسة الاحتفاظ.
 */

import { execFile } from 'child_process'
import { createHash, randomUUID } from 'crypto'
import {
  chmodSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'fs'
import { basename, join, resolve, sep } from 'path'
import { pipeline } from 'stream/promises'
import { promisify } from 'util'
import { createGzip, gunzipSync, gzipSync } from 'zlib'
import { db } from './db'

const execFileAsync = promisify(execFile)
const PG_DUMP_BIN = process.env.PG_DUMP_BIN || 'pg_dump'

const BACKUP_DIR = process.env.BACKUP_DIR || join(process.cwd(), 'backups')
const MAX_DAILY = 7
const MAX_WEEKLY = 4
const MAX_MONTHLY = 12

export interface BackupInfo {
  id: string
  filename: string
  size: number
  type: 'manual' | 'scheduled'
  status: 'pending' | 'completed' | 'partial' | 'failed'
  createdAt: Date
  error?: string
  path?: string
  sha256?: string
  uploaded?: boolean
  remoteUrl?: string
  uploadSkipped?: string
  uploadError?: string
}

/**
 * Classify a pg_dump stderr into a short reason bucket so operators can
 * tell auth vs connection vs permissions failures at a glance.
 * The full stderr is always propagated alongside the bucket.
 */
export function classifyPgDumpError(
  stderr: string,
): 'auth' | 'connection' | 'permissions' | 'unknown' {
  const s = (stderr || '').toLowerCase()
  if (
    s.includes('password authentication failed') ||
    s.includes('authentication failed') ||
    s.includes('no password supplied') ||
    s.includes('fe_sendauth') ||
    (s.includes('role') && s.includes('does not exist'))
  ) {
    return 'auth'
  }
  if (s.includes('permission denied')) {
    return 'permissions'
  }
  if (
    s.includes('could not connect') ||
    s.includes('connection refused') ||
    s.includes('connection timed out') ||
    s.includes('could not translate host') ||
    s.includes('no such host') ||
    s.includes('server closed the connection') ||
    s.includes('timeout expired') ||
    s.includes('network is unreachable')
  ) {
    return 'connection'
  }
  return 'unknown'
}

/**
 * Neon/PgBouncer pooled hosts contain `-pooler`. pg_dump needs a direct
 * session endpoint, so pooled URLs must never be used for backups.
 */
export function isPooledDatabaseUrl(url: string): boolean {
  try {
    let host = new URL(url).hostname
    for (let i = 0; i < 3; i += 1) {
      const next = decodeURIComponent(host)
      if (next === host) break
      host = next
    }
    return host.replace(/\.$/, '').toLowerCase().includes('-pooler')
  } catch {
    return /-pooler|%2dpooler/i.test(url)
  }
}

/**
 * Resolve the direct (non-pooled) URL used by pg_dump.
 * Prefers DIRECT_URL; falls back to DATABASE_URL only when it is non-pooled.
 */
export function resolveBackupDatabaseUrl(
  env: Record<string, string | undefined> = process.env,
): string {
  const direct = env.DIRECT_URL?.trim()
  const fallback = env.DATABASE_URL?.trim()
  const candidate = direct || fallback

  if (!candidate) {
    throw new Error(
      'No direct PostgreSQL URL configured for backups: set DIRECT_URL (preferred) or a non-pooled DATABASE_URL.',
    )
  }
  if (isPooledDatabaseUrl(candidate)) {
    throw new Error(
      `${direct ? 'DIRECT_URL' : 'DATABASE_URL'} points at a pooled endpoint (-pooler). pg_dump requires a direct connection: set DIRECT_URL to the non-pooled connection string.`,
    )
  }
  if (!/^postgres(ql)?:\/\//i.test(candidate)) {
    throw new Error('DIRECT_URL/DATABASE_URL must be a postgresql:// URL for pg_dump.')
  }
  return candidate
}

async function sha256File(filepath: string): Promise<string> {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filepath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolveHash(hash.digest('hex')))
    stream.on('error', rejectHash)
  })
}

function ensureBackupDir(): void {
  if (!existsSync(/*turbopackIgnore: true*/ BACKUP_DIR)) {
    mkdirSync(/*turbopackIgnore: true*/ BACKUP_DIR, { recursive: true, mode: 0o700 })
  }
  try {
    chmodSync(/*turbopackIgnore: true*/ BACKUP_DIR, 0o700)
  } catch {
    // Best effort on platforms that do not implement POSIX modes.
  }
}

function isPgDumpMissing(stderr: string, code?: number | string): boolean {
  return (
    code === 127 || code === 'ENOENT' || /(pg_dump|command).*(not found|no such file)/i.test(stderr)
  )
}

interface UploadResult {
  uploaded: boolean
  url?: string
  skipped?: string
  error?: string
}

async function uploadBackupToS3(filepath: string, filename: string): Promise<UploadResult> {
  const endpoint = process.env.BACKUP_S3_ENDPOINT?.trim()
  const bucket = process.env.BACKUP_S3_BUCKET?.trim() || (endpoint ? 'backups' : '')
  const accessKeyId = process.env.BACKUP_S3_ACCESS_KEY?.trim()
  const secretAccessKey = process.env.BACKUP_S3_SECRET_KEY?.trim()

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    const missing = [
      !endpoint ? 'BACKUP_S3_ENDPOINT' : '',
      !bucket ? 'BACKUP_S3_BUCKET' : '',
      !accessKeyId ? 'BACKUP_S3_ACCESS_KEY' : '',
      !secretAccessKey ? 'BACKUP_S3_SECRET_KEY' : '',
    ].filter(Boolean)
    const reason = `S3/R2 upload skipped — missing ${missing.join(', ')} (local dump kept at ${filepath})`
    console.warn(`[backup] ${reason}`)
    return { uploaded: false, skipped: reason }
  }

  const prefix = process.env.BACKUP_S3_KEY?.trim()
  const key = prefix ? `${prefix.replace(/\/+$/, '')}/${filename}` : filename
  const url = `${endpoint.replace(/\/+$/, '')}/${bucket}/${key}`

  try {
    const { PutObjectCommand, S3Client } = await import('@aws-sdk/client-s3')
    const client = new S3Client({
      region: process.env.BACKUP_S3_REGION?.trim() || 'auto',
      endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    })
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: createReadStream(filepath),
        ContentLength: statSync(filepath).size,
        ContentType: 'application/octet-stream',
      }),
    )
    console.log(`[backup] Uploaded to S3/R2: ${url}`)
    return { uploaded: true, url }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    console.error(`[backup] S3/R2 upload failed (local dump kept at ${filepath}): ${reason}`)
    return { uploaded: false, error: reason }
  }
}

/**
 * تنفيذ نسخ احتياطي للقاعدة البيانات
 */
export async function createDatabaseBackup(): Promise<BackupInfo> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const filename = `db-backup-${timestamp}.sql.gz`
  const filepath = join(BACKUP_DIR, filename)
  const tmpSql = join(BACKUP_DIR, `.pgdump-${process.pid}-${randomUUID()}.sql`)
  const partial = `${filepath}.partial`

  ensureBackupDir()

  const backup: BackupInfo = {
    id: timestamp,
    filename,
    size: 0,
    type: 'manual',
    status: 'pending',
    createdAt: new Date(),
  }

  try {
    let dbUrl: string
    try {
      dbUrl = resolveBackupDatabaseUrl()
    } catch (urlErr) {
      backup.status = 'failed'
      backup.error = urlErr instanceof Error ? urlErr.message : String(urlErr)
      console.error('[backup] Database backup failed:', backup.error)
      return backup
    }

    let pgDumpReason = ''
    try {
      // execFile (not a shell) + --file keeps credentials out of the shell and
      // avoids buffering the entire dump in a JS string.
      await execFileAsync(
        PG_DUMP_BIN,
        [
          dbUrl,
          '--format=plain',
          '--no-owner',
          '--no-privileges',
          '--no-tablespaces',
          '--schema=public',
          `--file=${tmpSql}`,
        ],
        { timeout: 300_000, maxBuffer: 1024 * 1024 },
      )

      if (!existsSync(tmpSql) || statSync(tmpSql).size === 0) {
        pgDumpReason = 'pg_dump produced an empty file'
      } else {
        await pipeline(createReadStream(tmpSql), createGzip(), createWriteStream(partial))
        chmodSync(partial, 0o600)
        renameSync(partial, filepath)
        backup.size = statSync(filepath).size
        backup.path = filepath
        backup.sha256 = await sha256File(filepath)
        backup.status = 'completed'

        const upload = await uploadBackupToS3(filepath, filename)
        backup.uploaded = upload.uploaded
        backup.remoteUrl = upload.url
        backup.uploadSkipped = upload.skipped
        backup.uploadError = upload.error
        return backup
      }
    } catch (pgErr) {
      const stderr =
        (pgErr as { stderr?: unknown }).stderr != null
          ? String((pgErr as { stderr?: unknown }).stderr)
          : pgErr instanceof Error
            ? pgErr.message
            : String(pgErr)
      const rawCode = (pgErr as { code?: unknown }).code
      const code = typeof rawCode === 'number' || typeof rawCode === 'string' ? rawCode : undefined
      if (isPgDumpMissing(stderr, code)) {
        backup.status = 'failed'
        backup.error = `pg_dump is not available (${stderr || 'not found'}). Install PostgreSQL 17 client tools or run inside the postgres:17 image, then retry.`
        console.error(`[backup] ${backup.error}`)
        return backup
      }
      const bucket = classifyPgDumpError(stderr)
      pgDumpReason = `pg_dump failed (${bucket}): ${stderr}`
    }

    // JSON fallback is degraded by definition: data-only, no schema /
    // enums / indexes / pg_trgm / sequences / RLS — pg_dump-only caveat.
    console.warn(`[backup] ${pgDumpReason} — falling back to JSON (partial backup)`)
    await createJsonBackup(filepath)
    chmodSync(filepath, 0o600)
    backup.size = statSync(filepath).size
    backup.path = filepath
    backup.sha256 = await sha256File(filepath)
    backup.status = 'partial'
    backup.error = pgDumpReason
    console.warn(
      `[backup] Partial JSON backup kept at ${filepath}; S3/R2 upload skipped because it is not a full pg_dump.`,
    )
    return backup
  } catch (err) {
    backup.status = 'failed'
    backup.error = err instanceof Error ? err.message : String(err)
    console.error('[backup] Database backup failed:', err)
  } finally {
    for (const leftover of [tmpSql, partial]) {
      try {
        if (existsSync(leftover)) unlinkSync(leftover)
      } catch {
        // Best-effort cleanup only.
      }
    }
  }

  return backup
}

/**
 * نسخ احتياطي بصيغة JSON (fallback — PARTIAL only)
 *
 * CHOICE: full-cover (not remove). The JSON fallback is kept because
 * environments without pg_dump still need *something*, but it is now
 * explicitly degraded: status 'partial', never 'completed'.
 *
 * Coverage: the approved delegates below. Data-only dump: schema, enums,
 * indexes, pg_trgm extensions, sequences, and RLS policies are
 * pg_dump-only and are NOT captured here — restore requires a matching
 * `prisma migrate deploy`.
 *
 * ALLOWLIST POLICY (Batch 7 Scope A, Option A): export uses one
 * explicit allowlist; restore-eligible data is a strictly smaller
 * subset (operational configuration is reference-only, never
 * restorable). Only the
 * approved tables below, only the approved scalar fields per table
 * (JSON_BACKUP_FIELD_ALLOWLIST), and only allowlisted SiteSetting keys
 * may enter or leave an artifact. Everything else — unknown or renamed
 * tables (session, sessions, api_keys, oauth_accounts, ...), unknown
 * top-level keys, unknown/snake_case fields, free-form Json columns,
 * and nested objects/arrays under an approved field — is dropped, never
 * passed through. Safety does not depend on recognising a sensitive
 * field name: a future credential column is excluded until a reviewer
 * deliberately adds it to the allowlist.
 *
 * Privilege is never restored from an artifact: `user` rows carry only
 * id/username/email/joinedAt (no role, specialRoles, tier, ban state,
 * or auth linkage), team-membership role/status, creator-request
 * review state, team ownerId, and mod social-scheduling state are
 * stripped, and operational/security tables (audit log, IP bans,
 * scheduled/notification jobs, quota overrides, trust scores, user
 * actions) are excluded entirely. Restore (restoreJsonBackup, an
 * operator-run library function — no automated endpoint) is
 * insert-only and collision-safe: it never updates, upserts, or
 * email-matches existing rows, so a colliding artifact row cannot
 * overwrite or re-link the existing trusted Owner; it is skipped and
 * reported. The operator preserves/re-provisions privileged accounts
 * out of band and re-grants roles deliberately after restore.
 * Sessions/API keys/reset links/OAuth links likewise do not come
 * back and must be re-issued.
 *
 * CONFIDENTIAL: even allowlisted artifacts may contain sensitive PII
 * and private content (emails, IP addresses, user agents, tickets,
 * reports, unpublished content). The artifact is plain gzip with no
 * encryption. Treat every JSON artifact like a pg_dump: access-control
 * it, encrypt it at rest/in transit, retain it briefly, and audit
 * access. It must never be described as safe to share.
 *
 * Prisma delegate keys = model name with first letter lowercased
 * (e.g. OAuthAccount → oAuthAccount, UTMTracking → uTMTracking).
 */
export const JSON_BACKUP_EXCLUDED_DELEGATES = [
  'session',
  'apiKey',
  'passwordResetToken',
  'emailVerificationToken',
  'oAuthAccount',
  'teamInvitation',
  'socialTelegramBot',
  'telegramDestination',
  'staffPageAccess',
  // Operational / security state: re-decided by a trusted operator
  // after restore, never taken from an artifact.
  'auditLog',
  'ipBan',
  'scheduledJob',
  'notificationJob',
  'quotaOverride',
  'userTrustScore',
  'userAction',
  // Every remaining schema model is named here so the classification
  // is complete: a model is exported-restorable, exported
  // reference-only, or excluded — never unclassified.
  'badgeAuditLog',
  'badgeSettings',
  'compatibleSite',
  'mediaAsset',
  'modChangelog',
  'modSiteLink',
  'notificationBatch',
  'notificationTemplateVersion',
  'publishErrorEvent',
  'socialPost',
  'socialPostDelivery',
  'socialPostTarget',
  'socialPostTemplate',
  'socialPostTemplateVersion',
  'socialPublishRoute',
  'socialScheduleProject',
  'videoMetadataCache',
] as const

export const JSON_BACKUP_DELEGATES = [
  'user',
  'creatorRequest',
  'follow',
  'game',
  'category',
  'mod',
  'workflowEntry',
  'modVersion',
  'endorsement',
  'modFile',
  'modFileLink',
  'modVideoGroup',
  'modVideo',
  'modTeamMember',
  'modContactLink',
  'modCustomTab',
  'series',
  'team',
  'teamFollow',
  'teamMembership',
  'teamContactLink',
  'teamCustomTab',
  'tierRule',
  'tierHistory',
  'specialRole',
  'news',
  'newsView',
  'newsClick',
  'modComment',
  'modRequest',
  'siteSetting',
  'homepageAd',
  'adClick',
  'notification',
  'notificationPreference',
  'notificationLog',
  'notificationTemplate',
  'report',
  'reportFraudSignal',
  'reportStatusHistory',
  'bookmark',
  'commentLike',
  'section',
  'downloadClick',
  'modView',
  'commentSectionClick',
  'modRating',
  'ticket',
  'ticketMessage',
  'ticketTag',
  'achievement',
  'teamAchievement',
  'teamPoints',
  'pointsTransaction',
  'savedSearch',
  'searchClick',
  'platformView',
  'uTMTracking',
  'brokenImage',
  'imageHealthLog',
  'uploadAsset',
  'quotaPolicy',
  'uploadUsageDaily',
  'creatorStorage',
] as const

export type JsonBackupDelegate = (typeof JSON_BACKUP_DELEGATES)[number]

/**
 * OPTION A (owner decision, locked): operational configuration is
 * exported strictly for reference and is NEVER restore-eligible.
 * These tables appear only under `referenceOnly` in an artifact,
 * explicitly marked non-restorable; the sanitizer moves them there
 * even if a tampered/legacy artifact places them in `data`, and the
 * restore path never reads `referenceOnly`. Quotas, tier thresholds,
 * site settings (incl. maintenance mode and download trusted hosts),
 * special-role/notification-template/homepage-ad/section/achievement
 * definitions, and points/usage/storage counters are re-decided by a
 * trusted operator in the target environment, never taken from an
 * artifact.
 */
export const JSON_BACKUP_REFERENCE_ONLY_DELEGATES = [
  'siteSetting',
  'quotaPolicy',
  'tierRule',
  'specialRole',
  'notificationTemplate',
  'homepageAd',
  'section',
  'achievement',
  'teamPoints',
  'pointsTransaction',
  'uploadUsageDaily',
  'creatorStorage',
] as const

export type JsonBackupReferenceOnlyDelegate = (typeof JSON_BACKUP_REFERENCE_ONLY_DELEGATES)[number]

/** Tables whose rows may actually be inserted by a restore. */
export const JSON_BACKUP_RESTORABLE_DELEGATES = JSON_BACKUP_DELEGATES.filter(
  (delegate) => !(JSON_BACKUP_REFERENCE_ONLY_DELEGATES as readonly string[]).includes(delegate),
) as readonly Exclude<JsonBackupDelegate, JsonBackupReferenceOnlyDelegate>[]

export type JsonBackupRestorableDelegate = (typeof JSON_BACKUP_RESTORABLE_DELEGATES)[number]

/**
 * The only SiteSetting keys whose values may enter/leave an artifact:
 * the public settings keys (src/lib/public-settings.ts) plus the
 * maintenance and download-trust keys written by their admin routes.
 * Any other key — known-secret-shaped or simply unknown — drops the
 * whole row, so a secret stored under an innocuous key cannot ride
 * along. Adding a key here is a reviewed decision.
 */
export const JSON_BACKUP_SITE_SETTING_KEYS = [
  'site_name',
  'site_description',
  'site_logo',
  'site_favicon',
  'primary_color',
  'dark_mode_default',
  'meta_title',
  'meta_description',
  'og_image',
  'robots_txt',
  'site_url',
  'og_locale',
  'og_type',
  'theme_color',
  'google_analytics_id',
  'google_search_console',
  'twitter',
  'youtube',
  'telegram',
  'maintenance_enabled',
  'maintenance_title',
  'maintenance_message',
  'download.trustedHosts',
  'download.warningMessage',
] as const

/**
 * Approved scalar fields per approved table, derived from
 * prisma/schema.prisma (scalar/enum columns only; relations and
 * free-form Json columns are absent by construction) minus the
 * privilege/credential fields named in the policy above (legacy
 * contact-link fields are likewise omitted). Keep in sync
 * with the schema deliberately: a new column is NOT backed up until it
 * is added here after review. (Space-separated lists via `fields(...)`,
 * keep this table reviewable in one screen per table.)
 */
const fields = (...parts: string[]): string[] => parts.join(' ').split(' ')

export const JSON_BACKUP_FIELD_ALLOWLIST: Record<JsonBackupDelegate, readonly string[]> = {
  user: fields('id username email joinedAt'),
  creatorRequest: fields(
    'id userId experience preferredGames portfolioLinks reason track portfolioUrls',
    'experienceYears samplesCount agreeToTerms approveNote rejectReason twitterUrl',
    'youtubeUrl websiteUrl createdAt updatedAt',
  ),
  follow: fields('id followerId followingId createdAt'),
  game: fields(
    'id slug name tagline description bannerUrl logoUrl thumbnailUrl category platform',
    'releaseYear modCount totalDownloads totalDownloadsBaseline totalEndorsements',
    'totalEndorsementsBaseline featured createdAt updatedAt',
  ),
  category: fields('id name slug gameId createdAt'),
  mod: fields(
    'id slug name headline summary description changelog installGuide arabicTitle',
    'translationScope compatibility trailerUrl supportUrl authorId gameId categoryId',
    'thumbnailUrl imageUrl galleryUrls version fileSize fileFormat downloads',
    'downloadsBaseline endorsements endorsementsBaseline reactionFire reactionSparkle',
    'reactionThumbsUp reactionThumbsDown views viewsBaseline comments rating ratingCount',
    'tags series seriesId translationTeam teamId sectionId isFeatured isTrending isLatest',
    'featuredLevel featuredUntil trendingUntil popularUntil hiddenBadges dailyDownloads',
    'lastDownloadDate translationType isOriginalWork originalSource originalAuthor',
    'releaseDate updatedAt createdAt workflowStatus submittedAt reviewedAt publishedAt',
    'archivedAt rejectionReason reviewerId qualityScore qualityRatingsCount',
    'qualityRatingsTotal qualityRating isLatestVersion previousVersionId',
    'translationMethod platformGameId cusaId ppsaId titleId mediaId supportedFormat',
    'systemFirmware gameUpdateVersion deviceModel installType cpuArch gameVersion',
    'minAndroidVersion extrasLabel',
  ),
  workflowEntry: fields('id modId fromStatus toStatus changedBy changedAt reason notes'),
  modVersion: fields('id modId version changelog createdAt createdBy'),
  endorsement: fields('id userId modId value createdAt'),
  modFile: fields(
    'id modId versionId title description alert version releaseDate updatedAt fileSize',
    'fileFormat order createdAt parentId extrasLabel',
  ),
  modFileLink: fields(
    'id fileId url label order createdAt provider wrappedUrl bytes mime checksum',
    'uploadedBy',
  ),
  modVideoGroup: fields('id modId name order createdAt'),
  modVideo: fields(
    'id groupId title url thumbnail duration description views likes commentsCount',
    'channel publishedAt order createdAt',
  ),
  modTeamMember: fields('id modId name avatarUrl role contribution order createdAt'),
  modContactLink: fields('id modId type label url order createdAt'),
  modCustomTab: fields('id modId name slug content order visible createdAt updatedAt'),
  series: fields(
    'id slug name description bannerUrl logoUrl color isFeatured isOfficial order',
    'modCount totalDownloads totalDownloadsBaseline totalEndorsements',
    'totalEndorsementsBaseline createdAt updatedAt',
  ),
  team: fields(
    'id slug name description logoUrl bannerUrl websiteUrl telegramUrl',
    'isOfficial isFeatured order modCount views hiddenTabs archivedAt createdAt updatedAt',
  ),
  teamFollow: fields('id teamId userId createdAt'),
  teamMembership: fields(
    'id teamId userId name ghostName ghostEmail ghostAvatarUrl ghostBio avatarUrl bio',
    'joinedAt',
  ),
  teamContactLink: fields('id teamId type label url order'),
  teamCustomTab: fields('id teamId title content order visible'),
  tierRule: fields(
    'id tier name nameEn requiredMods requiredDownloads requiredRating',
    'requiredQualityScore badge badgeColor features createdAt updatedAt',
  ),
  tierHistory: fields('id userId fromTier toTier reason triggeredBy notes createdAt'),
  specialRole: fields('id key name nameEn icon color description isActive createdAt updatedAt'),
  news: fields(
    'id slug title summary content imageUrl linkUrl category type isSticky isAnimated',
    'visible order views clicksCount publishAt expiresAt createdAt updatedAt authorId',
  ),
  newsView: fields('id newsId userId ipAddress userAgent viewedAt'),
  newsClick: fields('id newsId userId ipAddress userAgent clickedAt'),
  modComment: fields(
    'id modId userId guestName guestAvatar parentId text likes dislikes isPinned isEdited',
    'isHidden depth createdAt updatedAt',
  ),
  modRequest: fields(
    'id userId gameName platform storeLink storeLinks translationType notes status',
    'rejectionReason acceptedBy acceptedAt modId interestCount createdAt updatedAt',
  ),
  siteSetting: fields('id key value group updatedAt createdAt'),
  homepageAd: fields(
    'id type url title description link size order visible startDate endDate createdAt',
    'updatedAt clicksCount',
  ),
  adClick: fields('id adId userId ipAddress userAgent referrer clickedAt'),
  notification: fields(
    'id userId actorId type title message isRead readAt createdAt updatedAt targetType',
    'targetId targetSlug targetTitle targetUrl actorUsername actorAvatarUrl',
  ),
  notificationPreference: fields(
    'id userId emailEnabled pushEnabled dailySummary summaryIntervalDays likeThreshold',
    'quietHoursEnabled quietHoursStart quietHoursEnd timezone createdAt updatedAt',
  ),
  notificationLog: fields(
    'id notificationId channel status errorMessage sentAt deliveredAt openedAt clickedAt',
    'createdAt',
  ),
  notificationTemplate: fields(
    'id type channel titleTemplate bodyTemplate isActive version createdAt updatedAt',
    'parseMode richBodyTemplate',
  ),
  report: fields(
    'id reporterId targetType targetModId targetCommentId targetUserId reason priority',
    'description status assignedToId resolution resolvedAt actionTaken actionAt',
    'fraudScore repeatOffenseLevel ipAddress createdAt updatedAt',
  ),
  reportFraudSignal: fields('id reportId signalType score description createdAt'),
  reportStatusHistory: fields(
    'id reportId fromStatus toStatus action resolution actorId createdAt',
  ),
  bookmark: fields('id userId modId createdAt'),
  commentLike: fields('id userId commentId value createdAt'),
  section: fields('id slug name nameEn key icon color order isActive createdAt updatedAt'),
  downloadClick: fields(
    'id modId fileId linkId linkUrl userId ipAddress userAgent referrer createdAt',
    'dayBucket',
  ),
  modView: fields('id modId userId ipAddress userAgent viewedAt dayBucket'),
  commentSectionClick: fields('id modId userId userAgent createdAt'),
  modRating: fields('id modId userId rating comment createdAt updatedAt'),
  ticket: fields(
    'id subject description status priority category userId assignedTo createdAt',
    'updatedAt resolvedAt closedAt',
  ),
  ticketMessage: fields('id ticketId userId content isInternal createdAt'),
  ticketTag: fields('id ticketId tag'),
  achievement: fields(
    'id name nameAr description descriptionAr icon category points isActive createdAt',
  ),
  teamAchievement: fields('id teamId achievementId earnedAt progress'),
  teamPoints: fields('id teamId points level lastUpdated'),
  pointsTransaction: fields('id teamId points reason referenceType referenceId createdAt'),
  savedSearch: fields('id userId name query createdAt'),
  searchClick: fields('id query userId ipAddress createdAt'),
  platformView: fields('id platform userId ipAddress createdAt'),
  uTMTracking: fields('id source medium campaign userId ipAddress createdAt'),
  brokenImage: fields('id modId imageType imageUrl detectedAt fixedAt status'),
  imageHealthLog: fields(
    'id platform week day checked broken modsAffected startedAt completedAt status',
    'createdAt',
  ),
  uploadAsset: fields(
    'id userId modId kind provider originalUrl wrappedUrl bytes mime checksum createdAt',
  ),
  quotaPolicy: fields('id rank uploadsPerDay maxFileBytes totalBytes updatedAt'),
  uploadUsageDaily: fields('id userId date count bytes createdAt'),
  creatorStorage: fields('userId totalBytes filesCount updatedAt'),
}

/**
 * Explicit per-field types for every allowlisted field, derived from
 * prisma/schema.prisma (s=String/enum, i=Int, f=Float, b=Boolean,
 * d=DateTime, g=BigInt). Field-name filtering is not type validation:
 * a value of the wrong type is dropped, never coerced. Keep in sync
 * with the schema deliberately, like the field allowlist.
 */
const JSON_BACKUP_FIELD_TYPE_SPECS: Record<JsonBackupDelegate, string> = {
  user: 'id:s username:s email:s joinedAt:d',
  creatorRequest:
    'id:s userId:s experience:s preferredGames:s portfolioLinks:s reason:s track:s portfolioUrls:s experienceYears:i samplesCount:i agreeToTerms:b approveNote:s rejectReason:s twitterUrl:s youtubeUrl:s websiteUrl:s createdAt:d updatedAt:d',
  follow: 'id:s followerId:s followingId:s createdAt:d',
  game: 'id:s slug:s name:s tagline:s description:s bannerUrl:s logoUrl:s thumbnailUrl:s category:s platform:s releaseYear:i modCount:i totalDownloads:i totalDownloadsBaseline:i totalEndorsements:i totalEndorsementsBaseline:i featured:b createdAt:d updatedAt:d',
  category: 'id:s name:s slug:s gameId:s createdAt:d',
  mod: 'id:s slug:s name:s headline:s summary:s description:s changelog:s installGuide:s arabicTitle:s translationScope:s compatibility:s trailerUrl:s supportUrl:s authorId:s gameId:s categoryId:s thumbnailUrl:s imageUrl:s galleryUrls:s version:s fileSize:s fileFormat:s downloads:i downloadsBaseline:i endorsements:i endorsementsBaseline:i reactionFire:i reactionSparkle:i reactionThumbsUp:i reactionThumbsDown:i views:i viewsBaseline:i comments:i rating:f ratingCount:i tags:s series:s seriesId:s translationTeam:s teamId:s sectionId:s isFeatured:b isTrending:b isLatest:b featuredLevel:i featuredUntil:d trendingUntil:d popularUntil:d hiddenBadges:s dailyDownloads:i lastDownloadDate:d translationType:s isOriginalWork:b originalSource:s originalAuthor:s releaseDate:d updatedAt:d createdAt:d workflowStatus:s submittedAt:d reviewedAt:d publishedAt:d archivedAt:d rejectionReason:s reviewerId:s qualityScore:f qualityRatingsCount:i qualityRatingsTotal:f qualityRating:f isLatestVersion:b previousVersionId:s translationMethod:s platformGameId:s cusaId:s ppsaId:s titleId:s mediaId:s supportedFormat:s systemFirmware:s gameUpdateVersion:s deviceModel:s installType:s cpuArch:s gameVersion:s minAndroidVersion:s extrasLabel:s',
  workflowEntry: 'id:s modId:s fromStatus:s toStatus:s changedBy:s changedAt:d reason:s notes:s',
  modVersion: 'id:s modId:s version:s changelog:s createdAt:d createdBy:s',
  endorsement: 'id:s userId:s modId:s value:s createdAt:d',
  modFile:
    'id:s modId:s versionId:s title:s description:s alert:s version:s releaseDate:d updatedAt:d fileSize:s fileFormat:s order:i createdAt:d parentId:s extrasLabel:s',
  modFileLink:
    'id:s fileId:s url:s label:s order:i createdAt:d provider:s wrappedUrl:s bytes:g mime:s checksum:s uploadedBy:s',
  modVideoGroup: 'id:s modId:s name:s order:i createdAt:d',
  modVideo:
    'id:s groupId:s title:s url:s thumbnail:s duration:s description:s views:i likes:i commentsCount:i channel:s publishedAt:d order:i createdAt:d',
  modTeamMember: 'id:s modId:s name:s avatarUrl:s role:s contribution:s order:i createdAt:d',
  modContactLink: 'id:s modId:s type:s label:s url:s order:i createdAt:d',
  modCustomTab: 'id:s modId:s name:s slug:s content:s order:i visible:b createdAt:d updatedAt:d',
  series:
    'id:s slug:s name:s description:s bannerUrl:s logoUrl:s color:s isFeatured:b isOfficial:b order:i modCount:i totalDownloads:i totalDownloadsBaseline:i totalEndorsements:i totalEndorsementsBaseline:i createdAt:d updatedAt:d',
  team: 'id:s slug:s name:s description:s logoUrl:s bannerUrl:s websiteUrl:s telegramUrl:s isOfficial:b isFeatured:b order:i modCount:i views:i hiddenTabs:s archivedAt:d createdAt:d updatedAt:d',
  teamFollow: 'id:s teamId:s userId:s createdAt:d',
  teamMembership:
    'id:s teamId:s userId:s name:s ghostName:s ghostEmail:s ghostAvatarUrl:s ghostBio:s avatarUrl:s bio:s joinedAt:d',
  teamContactLink: 'id:s teamId:s type:s label:s url:s order:i',
  teamCustomTab: 'id:s teamId:s title:s content:s order:i visible:b',
  tierRule:
    'id:s tier:i name:s nameEn:s requiredMods:i requiredDownloads:i requiredRating:f requiredQualityScore:f badge:s badgeColor:s features:s createdAt:d updatedAt:d',
  tierHistory: 'id:s userId:s fromTier:i toTier:i reason:s triggeredBy:s notes:s createdAt:d',
  specialRole:
    'id:s key:s name:s nameEn:s icon:s color:s description:s isActive:b createdAt:d updatedAt:d',
  news: 'id:s slug:s title:s summary:s content:s imageUrl:s linkUrl:s category:s type:s isSticky:b isAnimated:b visible:b order:i views:i clicksCount:i publishAt:d expiresAt:d createdAt:d updatedAt:d authorId:s',
  newsView: 'id:s newsId:s userId:s ipAddress:s userAgent:s viewedAt:d',
  newsClick: 'id:s newsId:s userId:s ipAddress:s userAgent:s clickedAt:d',
  modComment:
    'id:s modId:s userId:s guestName:s guestAvatar:s parentId:s text:s likes:i dislikes:i isPinned:b isEdited:b isHidden:b depth:i createdAt:d updatedAt:d',
  modRequest:
    'id:s userId:s gameName:s platform:s storeLink:s storeLinks:s translationType:s notes:s status:s rejectionReason:s acceptedBy:s acceptedAt:d modId:s interestCount:i createdAt:d updatedAt:d',
  siteSetting: 'id:s key:s value:s group:s updatedAt:d createdAt:d',
  homepageAd:
    'id:s type:s url:s title:s description:s link:s size:s order:i visible:b startDate:d endDate:d createdAt:d updatedAt:d clicksCount:i',
  adClick: 'id:s adId:s userId:s ipAddress:s userAgent:s referrer:s clickedAt:d',
  notification:
    'id:s userId:s actorId:s type:s title:s message:s isRead:b readAt:d createdAt:d updatedAt:d targetType:s targetId:s targetSlug:s targetTitle:s targetUrl:s actorUsername:s actorAvatarUrl:s',
  notificationPreference:
    'id:s userId:s emailEnabled:b pushEnabled:b dailySummary:b summaryIntervalDays:i likeThreshold:i quietHoursEnabled:b quietHoursStart:s quietHoursEnd:s timezone:s createdAt:d updatedAt:d',
  notificationLog:
    'id:s notificationId:s channel:s status:s errorMessage:s sentAt:d deliveredAt:d openedAt:d clickedAt:d createdAt:d',
  notificationTemplate:
    'id:s type:s channel:s titleTemplate:s bodyTemplate:s isActive:b version:i createdAt:d updatedAt:d parseMode:s richBodyTemplate:s',
  report:
    'id:s reporterId:s targetType:s targetModId:s targetCommentId:s targetUserId:s reason:s priority:s description:s status:s assignedToId:s resolution:s resolvedAt:d actionTaken:s actionAt:d fraudScore:f repeatOffenseLevel:i ipAddress:s createdAt:d updatedAt:d',
  reportFraudSignal: 'id:s reportId:s signalType:s score:f description:s createdAt:d',
  reportStatusHistory:
    'id:s reportId:s fromStatus:s toStatus:s action:s resolution:s actorId:s createdAt:d',
  bookmark: 'id:s userId:s modId:s createdAt:d',
  commentLike: 'id:s userId:s commentId:s value:s createdAt:d',
  section:
    'id:s slug:s name:s nameEn:s key:s icon:s color:s order:i isActive:b createdAt:d updatedAt:d',
  downloadClick:
    'id:s modId:s fileId:s linkId:s linkUrl:s userId:s ipAddress:s userAgent:s referrer:s createdAt:d dayBucket:d',
  modView: 'id:s modId:s userId:s ipAddress:s userAgent:s viewedAt:d dayBucket:d',
  commentSectionClick: 'id:s modId:s userId:s userAgent:s createdAt:d',
  modRating: 'id:s modId:s userId:s rating:i comment:s createdAt:d updatedAt:d',
  ticket:
    'id:s subject:s description:s status:s priority:s category:s userId:s assignedTo:s createdAt:d updatedAt:d resolvedAt:d closedAt:d',
  ticketMessage: 'id:s ticketId:s userId:s content:s isInternal:b createdAt:d',
  ticketTag: 'id:s ticketId:s tag:s',
  achievement:
    'id:s name:s nameAr:s description:s descriptionAr:s icon:s category:s points:i isActive:b createdAt:d',
  teamAchievement: 'id:s teamId:s achievementId:s earnedAt:d progress:i',
  teamPoints: 'id:s teamId:s points:i level:i lastUpdated:d',
  pointsTransaction: 'id:s teamId:s points:i reason:s referenceType:s referenceId:s createdAt:d',
  savedSearch: 'id:s userId:s name:s query:s createdAt:d',
  searchClick: 'id:s query:s userId:s ipAddress:s createdAt:d',
  platformView: 'id:s platform:s userId:s ipAddress:s createdAt:d',
  uTMTracking: 'id:s source:s medium:s campaign:s userId:s ipAddress:s createdAt:d',
  brokenImage: 'id:s modId:s imageType:s imageUrl:s detectedAt:d fixedAt:d status:s',
  imageHealthLog:
    'id:s platform:s week:i day:i checked:i broken:i modsAffected:i startedAt:d completedAt:d status:s createdAt:d',
  uploadAsset:
    'id:s userId:s modId:s kind:s provider:s originalUrl:s wrappedUrl:s bytes:g mime:s checksum:s createdAt:d',
  quotaPolicy: 'id:s rank:s uploadsPerDay:i maxFileBytes:g totalBytes:g updatedAt:d',
  uploadUsageDaily: 'id:s userId:s date:s count:i bytes:g createdAt:d',
  creatorStorage: 'userId:s totalBytes:g filesCount:i updatedAt:d',
}

type JsonBackupFieldType = 's' | 'i' | 'f' | 'b' | 'd' | 'g'

const JSON_BACKUP_FIELD_TYPES: Record<
  JsonBackupDelegate,
  Record<string, JsonBackupFieldType>
> = Object.fromEntries(
  Object.entries(JSON_BACKUP_FIELD_TYPE_SPECS).map(([delegate, spec]) => [
    delegate,
    Object.fromEntries(
      spec.split(' ').map((pair) => pair.split(':') as [string, JsonBackupFieldType]),
    ),
  ]),
) as Record<JsonBackupDelegate, Record<string, JsonBackupFieldType>>

/** Foreign keys of exported tables, for collision/orphan-safe restore. */
const JSON_BACKUP_FOREIGN_KEYS: Partial<
  Record<JsonBackupDelegate, Record<string, JsonBackupDelegate>>
> = {
  creatorRequest: { userId: 'user' },
  follow: { followerId: 'user', followingId: 'user' },
  category: { gameId: 'game' },
  mod: {
    authorId: 'user',
    gameId: 'game',
    categoryId: 'category',
    seriesId: 'series',
    teamId: 'team',
    sectionId: 'section',
    reviewerId: 'user',
    previousVersionId: 'mod',
  },
  workflowEntry: { modId: 'mod', changedBy: 'user' },
  modVersion: { modId: 'mod', createdBy: 'user' },
  endorsement: { userId: 'user', modId: 'mod' },
  modFile: { modId: 'mod', versionId: 'modVersion', parentId: 'modFile' },
  modFileLink: { fileId: 'modFile' },
  modVideoGroup: { modId: 'mod' },
  modVideo: { groupId: 'modVideoGroup' },
  modTeamMember: { modId: 'mod' },
  modContactLink: { modId: 'mod' },
  modCustomTab: { modId: 'mod' },
  teamFollow: { teamId: 'team', userId: 'user' },
  teamMembership: { teamId: 'team', userId: 'user' },
  teamContactLink: { teamId: 'team' },
  teamCustomTab: { teamId: 'team' },
  tierHistory: { userId: 'user' },
  news: { authorId: 'user' },
  newsView: { newsId: 'news', userId: 'user' },
  newsClick: { newsId: 'news', userId: 'user' },
  modComment: { modId: 'mod', userId: 'user', parentId: 'modComment' },
  modRequest: { userId: 'user', acceptedBy: 'user', modId: 'mod' },
  adClick: { adId: 'homepageAd', userId: 'user' },
  notification: { userId: 'user', actorId: 'user' },
  notificationPreference: { userId: 'user' },
  notificationLog: { notificationId: 'notification' },
  report: {
    reporterId: 'user',
    targetModId: 'mod',
    targetCommentId: 'modComment',
    targetUserId: 'user',
    assignedToId: 'user',
  },
  reportFraudSignal: { reportId: 'report' },
  reportStatusHistory: { reportId: 'report', actorId: 'user' },
  bookmark: { userId: 'user', modId: 'mod' },
  commentLike: { userId: 'user', commentId: 'modComment' },
  downloadClick: { modId: 'mod' },
  modView: { modId: 'mod', userId: 'user' },
  commentSectionClick: { modId: 'mod', userId: 'user' },
  modRating: { modId: 'mod', userId: 'user' },
  ticket: { userId: 'user', assignedTo: 'user' },
  ticketMessage: { ticketId: 'ticket', userId: 'user' },
  ticketTag: { ticketId: 'ticket' },
  teamAchievement: { teamId: 'team', achievementId: 'achievement' },
  teamPoints: { teamId: 'team' },
  pointsTransaction: { teamId: 'team' },
  savedSearch: { userId: 'user' },
  brokenImage: { modId: 'mod' },
}

/** FK fields that may be nulled when the parent row is unavailable. */
const JSON_BACKUP_OPTIONAL_FOREIGN_KEYS = new Set<string>([
  'adClick.userId',
  'commentLike.userId',
  'commentSectionClick.userId',
  'downloadClick.userId',
  'mod.categoryId',
  'mod.previousVersionId',
  'mod.reviewerId',
  'mod.sectionId',
  'mod.seriesId',
  'mod.teamId',
  'modComment.parentId',
  'modComment.userId',
  'modFile.parentId',
  'modFile.versionId',
  'modRequest.acceptedBy',
  'modRequest.modId',
  'modView.userId',
  'news.authorId',
  'newsClick.userId',
  'newsView.userId',
  'notification.actorId',
  'report.assignedToId',
  'report.reporterId',
  'report.targetCommentId',
  'report.targetModId',
  'report.targetUserId',
  'reportStatusHistory.actorId',
  'teamMembership.userId',
  'ticket.assignedTo',
])

/** Restore input caps: oversized artifacts are rejected, not trimmed. */
export const JSON_BACKUP_RESTORE_LIMITS = {
  maxRowsPerTable: 100_000,
  maxTotalRows: 250_000,
  maxStringLength: 100_000,
  maxIdentifierLength: 2_048,
} as const

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Validate one allowlisted field against its declared schema type.
 * Wrong types are dropped, never coerced: a numeric string is not an
 * Int, an array is not a String, a nested object is nothing at all.
 * Prisma Date/BigInt values from export are normalised to the string
 * form JSON carries; restore converts back (see restoreJsonBackup).
 */
function validateAllowlistedField(
  field: string,
  type: JsonBackupFieldType,
  value: unknown,
): { ok: boolean; value?: unknown } {
  if (value === null) return { ok: true, value: null }
  switch (type) {
    case 's': {
      if (typeof value !== 'string') return { ok: false }
      const limit = /(^id$|Id$|email|username|slug|key$)/.test(field)
        ? JSON_BACKUP_RESTORE_LIMITS.maxIdentifierLength
        : JSON_BACKUP_RESTORE_LIMITS.maxStringLength
      return value.length <= limit ? { ok: true, value } : { ok: false }
    }
    case 'i':
      return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= -2_147_483_648 &&
        value <= 2_147_483_647
        ? { ok: true, value }
        : { ok: false }
    case 'f':
      return typeof value === 'number' && Number.isFinite(value)
        ? { ok: true, value }
        : { ok: false }
    case 'b':
      return typeof value === 'boolean' ? { ok: true, value } : { ok: false }
    case 'd': {
      if (value instanceof Date) {
        return Number.isNaN(value.getTime())
          ? { ok: false }
          : { ok: true, value: value.toISOString() }
      }
      return typeof value === 'string' && value.length <= 64 && !Number.isNaN(Date.parse(value))
        ? { ok: true, value: new Date(value).toISOString() }
        : { ok: false }
    }
    case 'g': {
      if (typeof value === 'bigint') return { ok: true, value: value.toString() }
      return typeof value === 'string' && /^-?\d{1,19}$/.test(value)
        ? { ok: true, value }
        : { ok: false }
    }
  }
}

/**
 * Reduce one row of an approved table to its allowlisted, correctly
 * typed fields. Returns null for rows that must not enter an artifact
 * at all (non-object rows, SiteSetting rows with a non-allowlisted
 * key, duplicate SiteSetting keys are handled by the caller).
 */
export function sanitizeJsonBackupRow(
  delegate: JsonBackupDelegate,
  row: unknown,
): Record<string, unknown> | null {
  if (!isPlainRecord(row)) return null
  if (delegate === 'siteSetting') {
    const key = row.key
    if (
      typeof key !== 'string' ||
      !(JSON_BACKUP_SITE_SETTING_KEYS as readonly string[]).includes(key)
    ) {
      return null
    }
  }
  const clean: Record<string, unknown> = {}
  for (const field of JSON_BACKUP_FIELD_ALLOWLIST[delegate]) {
    if (!(field in row)) continue
    const validated = validateAllowlistedField(
      field,
      JSON_BACKUP_FIELD_TYPES[delegate][field],
      row[field],
    )
    if (validated.ok) clean[field] = validated.value
  }
  return clean
}

export interface SanitizedJsonBackupPayload {
  version: string
  timestamp?: string
  partial: true
  caveat: string
  exportPolicy: {
    mode: 'allowlist'
    approvedTables: string[]
    restorableTables: string[]
    referenceOnlyTables: string[]
    excludedTables: string[]
    siteSettingKeys: string[]
    operationalConfigRestorable: false
    privilegeFieldsStripped: true
    confidential: true
    sanitizedForRestore: true
  }
  tables: Record<string, number>
  /** Restore-eligible application data only. */
  data: Record<string, Array<Record<string, unknown>>>
  /**
   * Operational configuration, exported for reference only.
   * `nonRestorable: true` is explicit: restore must never apply it.
   */
  referenceOnly: {
    nonRestorable: true
    tables: Record<string, number>
    data: Record<string, Array<Record<string, unknown>>>
  }
  legacyAliases: Record<string, string>
}

const JSON_BACKUP_CAVEAT =
  'CONFIDENTIAL: this JSON fallback artifact is partial (data-only) and may contain sensitive PII and private content (emails, IP addresses, tickets, reports, unpublished content). Store and transfer it encrypted with restricted, audited access, like a pg_dump. Only allowlisted tables/fields are included; credential tables, privilege/role fields, and operational security state are excluded and must be re-issued or re-granted deliberately after restore. Operational configuration (site settings incl. maintenance mode and download trusted hosts, quotas, tier thresholds, role/template/ad/section/achievement definitions, points/usage/storage counters) is reference-only under `referenceOnly` and must NEVER be applied by a restore. There is no automated restore endpoint: restore is the operator-run, insert-only, collision-safe procedure in docs/BACKUP-STRATEGY.md §7 (restoreJsonBackup), which never updates, upserts, or email-matches existing rows. Schema, enums, indexes, pg_trgm, sequences, and RLS require pg_dump. Restore to a DB prepared with `prisma migrate deploy`, preserve the existing trusted Owner independently of this artifact, and run any legacy artifact through sanitizeJsonBackupPayload before importing.'

/**
 * Restore-compat guard for legacy (pre-Batch-7) and untrusted JSON
 * artifacts. The output is built from scratch from the allowlist —
 * the input is never spread — so unknown top-level keys, unknown or
 * renamed tables (including snake_case credential tables), unknown
 * fields, wrongly-typed values, and nested payloads cannot survive,
 * whatever they are called. Operational-configuration tables are
 * moved to `referenceOnly` even when a tampered artifact places them
 * in `data` (or in a forged `referenceOnly` marked restorable), so
 * they can never become restore-eligible. Privilege fields are absent
 * from the allowlist. Oversized payloads are rejected with an error,
 * not silently trimmed. Input is not mutated.
 */
export function sanitizeJsonBackupPayload(payload: unknown): SanitizedJsonBackupPayload {
  const input = isPlainRecord(payload) ? payload : {}
  const rawData = isPlainRecord(input.data) ? input.data : {}
  const rawReference = isPlainRecord(input.referenceOnly) ? input.referenceOnly : {}
  const rawReferenceData = isPlainRecord(rawReference.data) ? rawReference.data : {}
  const data: Record<string, Array<Record<string, unknown>>> = {}
  const referenceData: Record<string, Array<Record<string, unknown>>> = {}
  const tables: Record<string, number> = {}
  const referenceTables: Record<string, number> = {}
  let totalRows = 0
  for (const delegate of JSON_BACKUP_DELEGATES) {
    const isReference = (JSON_BACKUP_REFERENCE_ONLY_DELEGATES as readonly string[]).includes(
      delegate,
    )
    // Reference-only tables are read from wherever the artifact put
    // them, but they only ever land in referenceOnly.
    const rows = isReference
      ? [
          ...(Array.isArray(rawData[delegate]) ? rawData[delegate] : []),
          ...(Array.isArray(rawReferenceData[delegate]) ? rawReferenceData[delegate] : []),
        ]
      : rawData[delegate]
    if (!Array.isArray(rows)) continue
    if (rows.length > JSON_BACKUP_RESTORE_LIMITS.maxRowsPerTable) {
      throw new Error(
        `[backup] JSON restore rejected: table '${delegate}' has ${rows.length} rows (limit ${JSON_BACKUP_RESTORE_LIMITS.maxRowsPerTable})`,
      )
    }
    totalRows += rows.length
    if (totalRows > JSON_BACKUP_RESTORE_LIMITS.maxTotalRows) {
      throw new Error(
        `[backup] JSON restore rejected: payload exceeds ${JSON_BACKUP_RESTORE_LIMITS.maxTotalRows} total rows`,
      )
    }
    const cleanRows: Array<Record<string, unknown>> = []
    const seenSettingKeys = new Set<string>()
    for (const row of rows) {
      const clean = sanitizeJsonBackupRow(delegate, row)
      if (!clean) continue
      if (delegate === 'siteSetting') {
        // Duplicate keys: first wins, later duplicates are dropped so
        // a crafted artifact cannot shadow a setting by repetition.
        const key = clean.key as string
        if (seenSettingKeys.has(key)) continue
        seenSettingKeys.add(key)
      }
      cleanRows.push(clean)
    }
    if (isReference) {
      referenceData[delegate] = cleanRows
      referenceTables[delegate] = cleanRows.length
    } else {
      data[delegate] = cleanRows
      tables[delegate] = cleanRows.length
    }
  }
  const version =
    typeof input.version === 'string' && /^\d+\.\d+$/.test(input.version)
      ? input.version
      : 'sanitized'
  const timestamp =
    typeof input.timestamp === 'string' && !Number.isNaN(Date.parse(input.timestamp))
      ? input.timestamp
      : undefined
  return {
    version,
    ...(timestamp ? { timestamp } : {}),
    partial: true,
    caveat: JSON_BACKUP_CAVEAT,
    exportPolicy: {
      mode: 'allowlist',
      approvedTables: [...JSON_BACKUP_DELEGATES],
      restorableTables: [...JSON_BACKUP_RESTORABLE_DELEGATES],
      referenceOnlyTables: [...JSON_BACKUP_REFERENCE_ONLY_DELEGATES],
      excludedTables: [...JSON_BACKUP_EXCLUDED_DELEGATES],
      siteSettingKeys: [...JSON_BACKUP_SITE_SETTING_KEYS],
      operationalConfigRestorable: false,
      privilegeFieldsStripped: true,
      confidential: true,
      sanitizedForRestore: true,
    },
    tables,
    data,
    referenceOnly: { nonRestorable: true, tables: referenceTables, data: referenceData },
    legacyAliases: { mods: 'mod', users: 'user', games: 'game', teams: 'team', series: 'series' },
  }
}

export interface JsonBackupRestoreSkip {
  table: string
  key: string
  reason:
    | 'missing-primary-key'
    | 'duplicate-in-artifact'
    | 'id-collision'
    | 'email-collision'
    | 'username-collision'
    | 'missing-parent'
    | 'database-duplicate'
}

export interface JsonBackupRestoreReport {
  inserted: Record<string, number>
  skipped: JsonBackupRestoreSkip[]
  /** Reference-only rows present in the artifact, deliberately not applied. */
  referenceOnlyIgnored: Record<string, number>
}

interface JsonBackupRestoreDelegate {
  findMany: (args?: unknown) => Promise<Array<Record<string, unknown>>>
  createMany: (args: {
    data: Array<Record<string, unknown>>
    skipDuplicates: boolean
  }) => Promise<{ count: number }>
}

export interface JsonBackupRestoreClient {
  [delegate: string]: JsonBackupRestoreDelegate | unknown
  $transaction: <T>(fn: (tx: JsonBackupRestoreClient) => Promise<T>) => Promise<T>
}

/** Parents before children; reference-only tables are absent by design. */
const JSON_BACKUP_RESTORE_ORDER: readonly JsonBackupRestorableDelegate[] = [
  'user',
  'game',
  'series',
  'team',
  'category',
  'mod',
  'creatorRequest',
  'follow',
  'workflowEntry',
  'modVersion',
  'modFile',
  'modFileLink',
  'modVideoGroup',
  'modVideo',
  'modTeamMember',
  'modContactLink',
  'modCustomTab',
  'teamFollow',
  'teamMembership',
  'teamContactLink',
  'teamCustomTab',
  'tierHistory',
  'news',
  'newsView',
  'newsClick',
  'modComment',
  'modRequest',
  'adClick',
  'notification',
  'notificationPreference',
  'notificationLog',
  'report',
  'reportFraudSignal',
  'reportStatusHistory',
  'bookmark',
  'commentLike',
  'downloadClick',
  'modView',
  'commentSectionClick',
  'modRating',
  'ticket',
  'ticketMessage',
  'ticketTag',
  'teamAchievement',
  'savedSearch',
  'searchClick',
  'platformView',
  'uTMTracking',
  'brokenImage',
  'imageHealthLog',
  'uploadAsset',
  'endorsement',
]

/**
 * Insert-only, collision-safe JSON restore (Option A).
 *
 * This is an operator-run library function — there is NO automated
 * restore endpoint. Guarantees, all enforced here rather than by
 * runbook prose:
 * - The artifact is sanitized first; operational configuration lands
 *   in `referenceOnly` and is never read back, so quotas, tier
 *   thresholds, trusted hosts, and maintenance mode cannot be
 *   applied from an artifact.
 * - Rows are only ever INSERTed (`createMany` + `skipDuplicates`).
 *   Nothing is updated, upserted, merged, or resolved by email
 *   matching, so an existing row — including the trusted Owner — is
 *   never overwritten, demoted, or re-linked to another identity.
 * - ID, email, and username collisions (against the database or
 *   within the artifact) skip the incoming row and are reported.
 * - Rows whose required parent is neither in the database nor
 *   inserted by this restore are skipped and reported; optional
 *   foreign keys to unavailable parents are nulled.
 * - Everything runs in ONE transaction: any failure rolls the whole
 *   restore back, so a partial state cannot be left behind. The
 *   report is returned only after the transaction commits.
 */
export async function restoreJsonBackup(
  payload: unknown,
  client: JsonBackupRestoreClient = db as unknown as JsonBackupRestoreClient,
): Promise<JsonBackupRestoreReport> {
  const sanitized = sanitizeJsonBackupPayload(payload)
  if (typeof client.$transaction !== 'function') {
    throw new Error('[backup] JSON restore requires a transactional client; refusing to run')
  }
  return client.$transaction(async (tx) => {
    const inserted: Record<string, number> = {}
    const skipped: JsonBackupRestoreSkip[] = []
    // IDs available as FK parents: existing rows + rows inserted here.
    const available = new Map<string, Set<string>>()
    const existingUsers = {
      ids: new Set<string>(),
      emails: new Set<string>(),
      usernames: new Set<string>(),
    }

    for (const delegate of JSON_BACKUP_RESTORE_ORDER) {
      const table = tx[delegate] as JsonBackupRestoreDelegate | undefined
      if (
        !table ||
        typeof table.findMany !== 'function' ||
        typeof table.createMany !== 'function'
      ) {
        throw new Error(`[backup] JSON restore: missing Prisma delegate '${delegate}'`)
      }
      const existing =
        delegate === 'user'
          ? await table.findMany({ select: { id: true, email: true, username: true } })
          : await table.findMany({ select: { id: true } })
      const ids = new Set<string>()
      for (const row of existing) {
        if (typeof row.id === 'string') ids.add(row.id)
        if (delegate === 'user') {
          if (typeof row.email === 'string') existingUsers.emails.add(row.email.toLowerCase())
          if (typeof row.username === 'string') {
            existingUsers.usernames.add(row.username.toLowerCase())
          }
        }
      }
      if (delegate === 'user') existingUsers.ids = ids
      available.set(delegate, ids)
    }
    // Reference-only parents (section, homepageAd, achievement, ...)
    // may already exist in the target; they are looked up, never written.
    for (const delegate of JSON_BACKUP_REFERENCE_ONLY_DELEGATES) {
      const table = tx[delegate] as JsonBackupRestoreDelegate | undefined
      if (!table || typeof table.findMany !== 'function') continue
      const keyField = delegate === 'creatorStorage' ? 'userId' : 'id'
      const existing = await table.findMany({ select: { [keyField]: true } })
      available.set(
        delegate,
        new Set(
          existing
            .map((row) => row[keyField])
            .filter((value): value is string => typeof value === 'string'),
        ),
      )
    }

    for (const delegate of JSON_BACKUP_RESTORE_ORDER) {
      const rows = sanitized.data[delegate] ?? []
      if (rows.length === 0) {
        inserted[delegate] = 0
        continue
      }
      const table = tx[delegate] as JsonBackupRestoreDelegate
      const foreignKeys = JSON_BACKUP_FOREIGN_KEYS[delegate] ?? {}
      const seenIds = new Set<string>()
      const seenEmails = new Set<string>()
      const seenUsernames = new Set<string>()
      const toInsert: Array<Record<string, unknown>> = []

      for (const row of rows) {
        const id = row.id
        if (typeof id !== 'string' || id.length === 0) {
          skipped.push({ table: delegate, key: '(missing id)', reason: 'missing-primary-key' })
          continue
        }
        if (seenIds.has(id)) {
          skipped.push({ table: delegate, key: id, reason: 'duplicate-in-artifact' })
          continue
        }
        seenIds.add(id)
        if (available.get(delegate)?.has(id)) {
          skipped.push({ table: delegate, key: id, reason: 'id-collision' })
          continue
        }
        if (delegate === 'user') {
          const email = typeof row.email === 'string' ? row.email.toLowerCase() : null
          const username = typeof row.username === 'string' ? row.username.toLowerCase() : null
          if (!email || !username) {
            skipped.push({ table: delegate, key: id, reason: 'missing-primary-key' })
            continue
          }
          if (seenEmails.has(email) || seenUsernames.has(username)) {
            skipped.push({ table: delegate, key: id, reason: 'duplicate-in-artifact' })
            continue
          }
          seenEmails.add(email)
          seenUsernames.add(username)
          if (existingUsers.emails.has(email)) {
            skipped.push({ table: delegate, key: id, reason: 'email-collision' })
            continue
          }
          if (existingUsers.usernames.has(username)) {
            skipped.push({ table: delegate, key: id, reason: 'username-collision' })
            continue
          }
        }
        const insertRow: Record<string, unknown> = { ...row }
        let missingParent: string | null = null
        for (const [field, parent] of Object.entries(foreignKeys)) {
          const value = insertRow[field]
          if (value === null || value === undefined) continue
          if (typeof value !== 'string' || !available.get(parent)?.has(value)) {
            if (JSON_BACKUP_OPTIONAL_FOREIGN_KEYS.has(`${delegate}.${field}`)) {
              insertRow[field] = null
            } else {
              missingParent = field
              break
            }
          }
        }
        if (missingParent) {
          skipped.push({ table: delegate, key: id, reason: 'missing-parent' })
          continue
        }
        // Convert JSON string forms back to Prisma types.
        for (const [field, value] of Object.entries(insertRow)) {
          const type = JSON_BACKUP_FIELD_TYPES[delegate][field]
          if (value === null || value === undefined) continue
          if (type === 'd' && typeof value === 'string') insertRow[field] = new Date(value)
          if (type === 'g' && typeof value === 'string') insertRow[field] = BigInt(value)
        }
        toInsert.push(insertRow)
      }

      // Self-referencing rows (mod.previousVersionId, modFile.parentId,
      // modComment.parentId) must follow their parent within the batch.
      const selfField = Object.entries(foreignKeys).find(([, parent]) => parent === delegate)?.[0]
      let ordered = toInsert
      if (selfField) {
        const batchIds = new Set(toInsert.map((row) => row.id as string))
        const placed = new Set<string>()
        ordered = []
        let progressed = true
        const remaining = [...toInsert]
        while (remaining.length > 0 && progressed) {
          progressed = false
          for (let i = remaining.length - 1; i >= 0; i -= 1) {
            const parentId = remaining[i][selfField]
            if (typeof parentId !== 'string' || !batchIds.has(parentId) || placed.has(parentId)) {
              ordered.push(remaining[i])
              placed.add(remaining[i].id as string)
              remaining.splice(i, 1)
              progressed = true
            }
          }
        }
        for (const row of remaining) {
          skipped.push({ table: delegate, key: row.id as string, reason: 'missing-parent' })
        }
      }

      let count = 0
      if (ordered.length > 0) {
        const result = await table.createMany({ data: ordered, skipDuplicates: true })
        count = result.count
        if (count < ordered.length) {
          // Unique constraints beyond id/email/username (slugs, pairs)
          // were skipped by the database, never overwritten.
          for (let i = 0; i < ordered.length - count; i += 1) {
            skipped.push({
              table: delegate,
              key: '(unique constraint)',
              reason: 'database-duplicate',
            })
          }
        }
        const ids = available.get(delegate) as Set<string>
        for (const row of ordered) ids.add(row.id as string)
      }
      inserted[delegate] = count
    }

    return {
      inserted,
      skipped,
      referenceOnlyIgnored: { ...sanitized.referenceOnly.tables },
    }
  })
}

async function createJsonBackup(filepath: string): Promise<void> {
  // Fail closed if the export list ever regains an excluded delegate.
  const excluded = new Set<string>(JSON_BACKUP_EXCLUDED_DELEGATES)
  const overlap = JSON_BACKUP_DELEGATES.filter((delegate) => excluded.has(delegate))
  if (overlap.length > 0) {
    throw new Error(
      `[backup] JSON fallback: credential delegates must never be exported: ${overlap.join(', ')}`,
    )
  }

  const client = db as unknown as Record<
    string,
    { findMany: (args?: unknown) => Promise<unknown[]> }
  >

  // users: minimal identity fields only — never role/privilege or
  // credential material (see allowlist policy above).
  const results = await Promise.all(
    JSON_BACKUP_DELEGATES.map((delegate) => {
      const table = client[delegate]
      if (!table || typeof table.findMany !== 'function') {
        throw new Error(`[backup] JSON fallback: missing Prisma delegate '${delegate}'`)
      }
      if (delegate === 'user') {
        return table.findMany({
          select: { id: true, username: true, email: true, joinedAt: true },
        })
      }
      return table.findMany()
    }),
  )

  const tables: Record<string, number> = {}
  const data: Record<string, unknown[]> = {}
  const referenceTables: Record<string, number> = {}
  const referenceData: Record<string, unknown[]> = {}
  JSON_BACKUP_DELEGATES.forEach((delegate, i) => {
    // Allowlist every row on the way out, exactly as on restore, so a
    // future sensitive column cannot leak by schema drift alone.
    // Operational configuration is exported reference-only (Option A):
    // it never lands in restore-eligible `data`.
    const rows = ((results[i] ?? []) as unknown[])
      .map((row) => sanitizeJsonBackupRow(delegate, row))
      .filter((row): row is Record<string, unknown> => row !== null)
    if ((JSON_BACKUP_REFERENCE_ONLY_DELEGATES as readonly string[]).includes(delegate)) {
      referenceTables[delegate] = rows.length
      referenceData[delegate] = rows
    } else {
      tables[delegate] = rows.length
      data[delegate] = rows
    }
  })

  const payload = {
    version: '1.3',
    timestamp: new Date().toISOString(),
    partial: true,
    caveat: JSON_BACKUP_CAVEAT,
    exportPolicy: {
      mode: 'allowlist',
      approvedTables: [...JSON_BACKUP_DELEGATES],
      restorableTables: [...JSON_BACKUP_RESTORABLE_DELEGATES],
      referenceOnlyTables: [...JSON_BACKUP_REFERENCE_ONLY_DELEGATES],
      excludedTables: [...JSON_BACKUP_EXCLUDED_DELEGATES],
      siteSettingKeys: [...JSON_BACKUP_SITE_SETTING_KEYS],
      operationalConfigRestorable: false,
      privilegeFieldsStripped: true,
      confidential: true,
    },
    tables,
    data,
    referenceOnly: { nonRestorable: true, tables: referenceTables, data: referenceData },
    // Back-compat aliases for the pre-SA-3 5-table shape:
    // data.mods ← data.mod, data.users ← data.user, etc.
    legacyAliases: { mods: 'mod', users: 'user', games: 'game', teams: 'team', series: 'series' },
  }

  const json = JSON.stringify(payload, null, 2)
  const compressed = gzipSync(Buffer.from(json, 'utf-8'))
  const partial = `${filepath}.json.partial`

  try {
    writeFileSync(partial, compressed, { mode: 0o600 })
    chmodSync(partial, 0o600)
    renameSync(partial, filepath)
  } finally {
    try {
      if (existsSync(partial)) unlinkSync(partial)
    } catch {
      // Best-effort cleanup only.
    }
  }
}

/**
 * تنظيف النسخ القديمة حسب سياسة الاحتفاظ
 */
export async function cleanupOldBackups(): Promise<number> {
  if (!existsSync(/*turbopackIgnore: true*/ BACKUP_DIR)) return 0

  const files = readdirSync(/*turbopackIgnore: true*/ BACKUP_DIR)
    .filter((f) => f.startsWith('db-backup-'))
    .map((f) => ({
      name: f,
      path: join(/*turbopackIgnore: true*/ BACKUP_DIR, f),
      time: statSync(join(/*turbopackIgnore: true*/ BACKUP_DIR, f)).mtime,
    }))
    .sort((a, b) => b.time.getTime() - a.time.getTime())

  let deleted = 0
  const now = new Date()

  // Keep last MAX_DAILY daily backups
  const dailyCutoff = new Date(now.getTime() - MAX_DAILY * 24 * 60 * 60 * 1000)
  // Keep last MAX_WEEKLY weekly backups
  const weeklyCutoff = new Date(now.getTime() - MAX_WEEKLY * 7 * 24 * 60 * 60 * 1000)
  // Keep last MAX_MONTHLY monthly backups
  const monthlyCutoff = new Date(now.getTime() - MAX_MONTHLY * 30 * 24 * 60 * 60 * 1000)

  for (const file of files) {
    const shouldDelete =
      file.time < monthlyCutoff ||
      (file.time < weeklyCutoff && files.indexOf(file) > MAX_WEEKLY) ||
      (file.time < dailyCutoff && files.indexOf(file) > MAX_DAILY)

    if (shouldDelete) {
      try {
        unlinkSync(file.path)
        deleted++
      } catch (err) {
        console.error(`[backup] Failed to delete ${file.name}:`, err)
      }
    }
  }

  return deleted
}

/**
 * قائمة النسخ الاحتياطية المتاحة
 *
 * Derives listing status from the artifact itself so JSON-fallback
 * (partial) files are never relabeled 'completed' in the UI.
 */
function detectBackupStatus(filepath: string): 'completed' | 'partial' | 'failed' {
  try {
    const raw = readFileSync(filepath)
    const head = gunzipSync(raw).subarray(0, 2048).toString('utf-8')
    if (head.includes('"partial":true') || head.includes('"partial": true')) return 'partial'
  } catch {
    return 'failed'
  }
  return 'completed'
}

export function listBackups(): BackupInfo[] {
  if (!existsSync(/*turbopackIgnore: true*/ BACKUP_DIR)) return []

  return readdirSync(/*turbopackIgnore: true*/ BACKUP_DIR)
    .filter((f) => f.startsWith('db-backup-'))
    .map((f) => {
      const stat = statSync(join(/*turbopackIgnore: true*/ BACKUP_DIR, f))
      return {
        id: f.replace('db-backup-', '').replace('.sql.gz', ''),
        filename: f,
        size: stat.size,
        type: 'scheduled' as const,
        // pg_dump and JSON-fallback share the .sql.gz name: peek inside.
        // JSON fallback payloads carry "partial":true; a corrupt/unreadable
        // artifact is 'failed', never silently 'completed'.
        status: detectBackupStatus(join(/*turbopackIgnore: true*/ BACKUP_DIR, f)),
        createdAt: stat.mtime,
      }
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
}

/**
 * حذف نسخة احتياطية
 */
export function deleteBackup(filename: string): boolean {
  // Accept only a bare backup filename; never a path, traversal, or arbitrary file.
  if (
    !filename ||
    basename(filename) !== filename ||
    !filename.startsWith('db-backup-') ||
    filename.includes('..')
  ) {
    return false
  }

  const root = resolve(/*turbopackIgnore: true*/ BACKUP_DIR)
  const filepath = resolve(root, filename)
  if (!filepath.startsWith(root + sep) || !existsSync(/*turbopackIgnore: true*/ filepath)) {
    return false
  }

  try {
    unlinkSync(filepath)
    return true
  } catch {
    return false
  }
}

/**
 * حجم النسخ الاحتياطية الكلي
 */
export function getTotalBackupSize(): number {
  if (!existsSync(/*turbopackIgnore: true*/ BACKUP_DIR)) return 0

  return readdirSync(/*turbopackIgnore: true*/ BACKUP_DIR)
    .filter((f) => f.startsWith('db-backup-'))
    .reduce((total, f) => total + statSync(join(/*turbopackIgnore: true*/ BACKUP_DIR, f)).size, 0)
}
