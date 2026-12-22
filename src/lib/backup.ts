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
 * ALLOWLIST POLICY (Batch 7 Scope A, corrected after independent
 * review): export AND restore share one explicit allowlist. Only the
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
 * actions) are excluded entirely. A manual import therefore cannot
 * create or promote an owner/admin (including via the email-match
 * fallback in auth) or alter the existing trusted Owner; the operator
 * preserves/re-provisions privileged accounts out of band and re-grants
 * roles deliberately after restore. Sessions/API keys/reset links/OAuth
 * links likewise do not come back and must be re-issued.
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

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * An approved field may carry only a scalar (or a flat array of
 * scalars). Nested objects — however their keys are spelled — are
 * dropped, so a credential cannot hide inside an approved field.
 * Date/BigInt/Decimal values from Prisma are normalised to the
 * string form JSON would carry.
 */
function sanitizeAllowlistedScalar(value: unknown): { ok: boolean; value?: unknown } {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return { ok: true, value }
  }
  if (typeof value === 'number') return Number.isFinite(value) ? { ok: true, value } : { ok: false }
  if (typeof value === 'bigint') return { ok: true, value: value.toString() }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? { ok: false } : { ok: true, value: value.toISOString() }
  }
  if (Array.isArray(value)) {
    const items: unknown[] = []
    for (const item of value) {
      if (
        item !== null &&
        typeof item !== 'string' &&
        typeof item !== 'number' &&
        typeof item !== 'boolean'
      ) {
        return { ok: false }
      }
      if (typeof item === 'number' && !Number.isFinite(item)) return { ok: false }
      items.push(item)
    }
    return { ok: true, value: items }
  }
  // Prisma Decimal: a non-plain object whose string form is numeric.
  if (value && typeof value === 'object' && value.constructor?.name === 'Decimal') {
    return { ok: true, value: String(value) }
  }
  return { ok: false }
}

/**
 * Reduce one row of an approved table to its allowlisted scalar
 * fields. Returns null for rows that must not be restored/exported at
 * all (non-object rows, SiteSetting rows with a non-allowlisted key).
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
    const sanitized = sanitizeAllowlistedScalar(row[field])
    if (sanitized.ok) clean[field] = sanitized.value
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
    excludedTables: string[]
    siteSettingKeys: string[]
    privilegeFieldsStripped: true
    confidential: true
    sanitizedForRestore: true
  }
  tables: Record<string, number>
  data: Record<string, Array<Record<string, unknown>>>
  legacyAliases: Record<string, string>
}

const JSON_BACKUP_CAVEAT =
  'CONFIDENTIAL: this JSON fallback artifact is partial (data-only) and may contain sensitive PII and private content (emails, IP addresses, tickets, reports, unpublished content). Store and transfer it encrypted with restricted, audited access, like a pg_dump. Only allowlisted tables/fields are included; credential tables, privilege/role fields, and operational security state are excluded and must be re-issued or re-granted deliberately after restore. Schema, enums, indexes, pg_trgm, sequences, and RLS require pg_dump. Restore to a DB prepared with `prisma migrate deploy`, preserve the existing trusted Owner independently of this artifact, and run any legacy artifact through sanitizeJsonBackupPayload before importing.'

/**
 * Restore-compat guard for legacy (pre-Batch-7) and untrusted JSON
 * artifacts. The output is built from scratch from the allowlist —
 * the input is never spread — so unknown top-level keys, unknown or
 * renamed tables (including snake_case credential tables), unknown
 * fields, and nested payloads cannot survive, whatever they are
 * called. Privilege fields are absent from the allowlist, so a
 * tampered artifact cannot create/promote an owner or admin or alter
 * the existing trusted Owner. Input is not mutated. There is no
 * automated JSON restore endpoint — whoever imports an artifact by
 * hand must run it through this first and import only its output.
 */
export function sanitizeJsonBackupPayload(payload: unknown): SanitizedJsonBackupPayload {
  const input = isPlainRecord(payload) ? payload : {}
  const rawData = isPlainRecord(input.data) ? input.data : {}
  const data: Record<string, Array<Record<string, unknown>>> = {}
  const tables: Record<string, number> = {}
  for (const delegate of JSON_BACKUP_DELEGATES) {
    const rows = rawData[delegate]
    if (!Array.isArray(rows)) continue
    const cleanRows: Array<Record<string, unknown>> = []
    for (const row of rows) {
      const clean = sanitizeJsonBackupRow(delegate, row)
      if (clean) cleanRows.push(clean)
    }
    data[delegate] = cleanRows
    tables[delegate] = cleanRows.length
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
      excludedTables: [...JSON_BACKUP_EXCLUDED_DELEGATES],
      siteSettingKeys: [...JSON_BACKUP_SITE_SETTING_KEYS],
      privilegeFieldsStripped: true,
      confidential: true,
      sanitizedForRestore: true,
    },
    tables,
    data,
    legacyAliases: { mods: 'mod', users: 'user', games: 'game', teams: 'team', series: 'series' },
  }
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
  JSON_BACKUP_DELEGATES.forEach((delegate, i) => {
    // Allowlist every row on the way out, exactly as on restore, so a
    // future sensitive column cannot leak by schema drift alone.
    const rows = ((results[i] ?? []) as unknown[])
      .map((row) => sanitizeJsonBackupRow(delegate, row))
      .filter((row): row is Record<string, unknown> => row !== null)
    tables[delegate] = rows.length
    data[delegate] = rows
  })

  const payload = {
    version: '1.2',
    timestamp: new Date().toISOString(),
    partial: true,
    caveat: JSON_BACKUP_CAVEAT,
    exportPolicy: {
      mode: 'allowlist',
      approvedTables: [...JSON_BACKUP_DELEGATES],
      excludedTables: [...JSON_BACKUP_EXCLUDED_DELEGATES],
      siteSettingKeys: [...JSON_BACKUP_SITE_SETTING_KEYS],
      privilegeFieldsStripped: true,
      confidential: true,
    },
    tables,
    data,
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
