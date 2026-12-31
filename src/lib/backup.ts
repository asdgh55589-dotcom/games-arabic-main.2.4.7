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

      if (
        !existsSync(/*turbopackIgnore: true*/ tmpSql) ||
        statSync(/*turbopackIgnore: true*/ tmpSql).size === 0
      ) {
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
        if (existsSync(/*turbopackIgnore: true*/ leftover))
          unlinkSync(/*turbopackIgnore: true*/ leftover)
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
 * stripped, operational/security tables (audit log, IP bans,
 * scheduled/notification jobs, quota overrides, trust scores, user
 * actions) are excluded entirely, and privilege-adjacent fields that
 * are allowlisted for reference (mod workflow/featured/official/
 * quality/counters, team/series official, news visible/sticky,
 * report action/fraud score, internal ticket messages, tier-history
 * target, ...) are reset/stripped on restore — see
 * JSON_BACKUP_RESTORE_FIELD_RESETS. Restore (restoreJsonBackup, an
 * operator-run library function — no automated endpoint) is
 * insert-only and collision-safe: it never updates, upserts, or
 * email-matches existing rows, so a colliding artifact row cannot
 * overwrite or re-link the existing trusted Owner; it is skipped and
 * reported, and every row referencing that blocked identity — or any
 * pre-existing user — is skipped with it rather than attributed to
 * the existing account. The operator preserves/re-provisions
 * privileged accounts out of band and re-grants roles, publication,
 * and official/featured status deliberately after restore.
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
  'teamAchievement',
  'imageHealthLog',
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

/**
 * COMPLETE foreign-key / identity-reference map for every restorable
 * table, audited against prisma/schema.prisma relation scalar fields
 * plus plain (non-relation) identity/reference scalars that carry the
 * same attribution risk: modFileLink.uploadedBy, tierHistory.triggeredBy
 * (stripped on restore, see below), downloadClick.fileId/linkId/userId,
 * uploadAsset.userId/modId, and the analytics userIds
 * (searchClick/platformView/uTMTracking). Polymorphic pointers that are
 * not foreign keys (notification.targetId, pointsTransaction.referenceId
 * — the latter reference-only) are not in this map; notification
 * targetId/targetType/targetSlug/targetTitle/targetUrl are stripped
 * on restore so no polymorphic pointer to pre-existing content survives.
 *
 * Identity policy (restore): a row may reference a user ONLY if that
 * user row was itself inserted by this restore. References to a
 * blocked/collided artifact identity, or to any pre-existing user
 * (including the trusted Owner/Admin), skip the referencing row —
 * required and optional user fields alike, so an official/featured
 * mod or a sticky news item attributed to a collided Owner is never
 * inserted, and never silently re-attributed by nulling. A reference
 * to a user that exists nowhere is missing-parent (required) or
 * nulled (optional). The same blocked-parent rule applies to every
 * table: a child referencing an artifact parent row that was not
 * inserted (collision, invalid, unique conflict, dependency) is
 * skipped as dependency-blocked, transitively, and never attaches to
 * a pre-existing row that happens to share the id. Non-user parents
 * that pre-exist and were NOT in the artifact may be referenced only
 * where that is a categorisation/interaction link (verified by a
 * targeted existence query); structural children that would attach
 * new content to a pre-existing parent (files, links, tabs, videos,
 * team structure, ticket messages, histories) require a parent
 * inserted by this restore (JSON_BACKUP_INSERTED_PARENT_REQUIRED).
 */
export const JSON_BACKUP_FOREIGN_KEYS: Partial<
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
  modFileLink: { fileId: 'modFile', uploadedBy: 'user' },
  modVideoGroup: { modId: 'mod' },
  modVideo: { groupId: 'modVideoGroup' },
  modTeamMember: { modId: 'mod' },
  modContactLink: { modId: 'mod' },
  modCustomTab: { modId: 'mod' },
  teamFollow: { teamId: 'team', userId: 'user' },
  teamMembership: { teamId: 'team', userId: 'user' },
  teamContactLink: { teamId: 'team' },
  teamCustomTab: { teamId: 'team' },
  tierHistory: { userId: 'user', triggeredBy: 'user' },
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
  downloadClick: { modId: 'mod', fileId: 'modFile', linkId: 'modFileLink', userId: 'user' },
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
  searchClick: { userId: 'user' },
  platformView: { userId: 'user' },
  uTMTracking: { userId: 'user' },
  brokenImage: { modId: 'mod' },
  uploadAsset: { userId: 'user', modId: 'mod' },
}

/**
 * Nullable FK/reference fields per prisma/schema.prisma (`String?`).
 * Every other FK field is required: a missing/null value is an
 * invalid row, never nulled (e.g. commentLike.userId is NOT optional).
 * Nulling on restore happens only for a nullable field whose parent
 * exists nowhere; blocked/pre-existing identity references skip the
 * row instead (see identity policy above).
 */
export const JSON_BACKUP_OPTIONAL_FOREIGN_KEYS = new Set<string>([
  'adClick.userId',
  'commentSectionClick.userId',
  'downloadClick.fileId',
  'downloadClick.linkId',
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
  'modFileLink.uploadedBy',
  'modRequest.acceptedBy',
  'modRequest.modId',
  'modView.userId',
  'news.authorId',
  'newsClick.userId',
  'newsView.userId',
  'notification.actorId',
  'platformView.userId',
  'report.assignedToId',
  'report.reporterId',
  'report.targetCommentId',
  'report.targetModId',
  'report.targetUserId',
  'reportStatusHistory.actorId',
  'searchClick.userId',
  'teamMembership.userId',
  'ticket.assignedTo',
  'tierHistory.triggeredBy',
  'uploadAsset.modId',
  'uTMTracking.userId',
])

/**
 * Restore-session ownership policy (third remediation): EVERY
 * non-user foreign/reference field requires a parent positively
 * verified as inserted by THIS restore operation (the ownership map
 * in restoreJsonBackup). A restored record never attaches to a
 * pre-existing record — structural, categorisation, or interaction
 * alike — and never to another mod's data (composite checks in
 * restoreJsonBackup). Required references to pre-existing parents
 * skip the row; optional references are nulled. Reference-only
 * parents (section/homepageAd/achievement) are never inserted, so
 * rows requiring them (adClick, teamAchievement) never restore and
 * optional pointers to them (mod.sectionId) are nulled. Consequence,
 * deliberate: JSON restore is a fresh-database / new-content restore;
 * content belonging to pre-existing accounts/games/mods does not
 * merge into them and needs deliberate operator re-attribution.
 */
const JSON_BACKUP_INSERTED_PARENT_REQUIRED = new Set<string>(
  Object.entries(JSON_BACKUP_FOREIGN_KEYS).flatMap(([delegate, fks]) =>
    Object.entries(fks ?? {})
      .filter(([, parent]) => parent !== 'user')
      .map(([field]) => `${delegate}.${field}`),
  ),
)

/**
 * Required scalar fields per table (non-nullable, no schema default),
 * derived from prisma/schema.prisma and intersected with the field
 * allowlist. A restore row missing one — or carrying null/a wrong
 * type for any allowlisted field — is skipped individually as
 * invalid-row with the precise fields in the report detail; values
 * are never coerced and one bad row never rolls back the restore.
 * Genuine database/infrastructure failures still roll back the whole
 * transaction. `id` is additionally required on every restorable
 * table (creatorStorage, reference-only, is keyed by userId).
 */
export const JSON_BACKUP_REQUIRED_FIELDS: Partial<Record<JsonBackupDelegate, readonly string[]>> = {
  user: fields('username email'),
  creatorRequest: fields('userId'),
  follow: fields('followerId followingId'),
  game: fields(
    'slug name tagline description bannerUrl thumbnailUrl category platform releaseYear',
  ),
  category: fields('name slug gameId'),
  mod: fields(
    'slug name summary description authorId gameId thumbnailUrl imageUrl galleryUrls version',
    'fileSize fileFormat tags',
  ),
  workflowEntry: fields('modId fromStatus toStatus changedBy'),
  modVersion: fields('modId version createdBy'),
  endorsement: fields('userId modId'),
  modFile: fields('modId title version fileSize fileFormat'),
  modFileLink: fields('fileId url'),
  modVideoGroup: fields('modId name'),
  modVideo: fields('groupId title url'),
  modTeamMember: fields('modId name'),
  modContactLink: fields('modId type label url'),
  modCustomTab: fields('modId name slug content'),
  series: fields('slug name'),
  team: fields('slug name'),
  teamFollow: fields('teamId userId'),
  teamMembership: fields('teamId name'),
  teamContactLink: fields('teamId type label url'),
  teamCustomTab: fields('teamId title'),
  tierRule: fields('tier name nameEn'),
  tierHistory: fields('userId fromTier toTier'),
  specialRole: fields('key name nameEn'),
  news: fields('slug title'),
  newsView: fields('newsId'),
  newsClick: fields('newsId'),
  modComment: fields('modId text'),
  modRequest: fields('userId gameName platform'),
  siteSetting: fields('key value'),
  homepageAd: fields('url'),
  adClick: fields('adId'),
  notification: fields('userId type title message'),
  notificationPreference: fields('userId'),
  notificationLog: fields('notificationId channel status'),
  report: fields('targetType reason'),
  reportFraudSignal: fields('reportId signalType score description'),
  reportStatusHistory: fields('reportId toStatus'),
  bookmark: fields('userId modId'),
  commentLike: fields('userId commentId'),
  section: fields('slug name nameEn key'),
  downloadClick: fields('modId linkUrl'),
  modView: fields('modId'),
  commentSectionClick: fields('modId'),
  modRating: fields('modId userId rating'),
  ticket: fields('subject description category userId'),
  ticketMessage: fields('ticketId userId content'),
  ticketTag: fields('ticketId tag'),
  achievement: fields('name nameAr description descriptionAr icon category points'),
  teamAchievement: fields('teamId achievementId'),
  teamPoints: fields('teamId'),
  pointsTransaction: fields('teamId points reason'),
  savedSearch: fields('userId name query'),
  searchClick: fields('query'),
  platformView: fields('platform'),
  brokenImage: fields('modId imageType imageUrl'),
  imageHealthLog: fields('platform week day checked broken modsAffected'),
  uploadAsset: fields('userId kind provider originalUrl'),
  quotaPolicy: fields('rank'),
  uploadUsageDaily: fields('userId date'),
  creatorStorage: fields('userId'),
}

/** Nullable allowlisted fields per schema; null anywhere else is invalid. */
export const JSON_BACKUP_NULLABLE_FIELDS: Partial<Record<JsonBackupDelegate, readonly string[]>> = {
  creatorRequest: fields(
    'experience preferredGames portfolioLinks reason portfolioUrls experienceYears',
    'samplesCount approveNote rejectReason twitterUrl youtubeUrl websiteUrl',
  ),
  game: fields('logoUrl'),
  mod: fields(
    'trailerUrl supportUrl categoryId seriesId teamId sectionId featuredLevel featuredUntil',
    'trendingUntil popularUntil lastDownloadDate originalSource originalAuthor submittedAt',
    'reviewedAt publishedAt archivedAt rejectionReason reviewerId qualityRating',
    'previousVersionId translationMethod platformGameId cusaId ppsaId titleId mediaId',
    'supportedFormat systemFirmware gameUpdateVersion deviceModel installType cpuArch',
    'gameVersion minAndroidVersion extrasLabel',
  ),
  workflowEntry: fields('reason notes'),
  modFile: fields('versionId description alert parentId extrasLabel'),
  modFileLink: fields('label wrappedUrl bytes mime checksum uploadedBy'),
  modVideo: fields('thumbnail duration description channel publishedAt'),
  modTeamMember: fields('avatarUrl contribution'),
  team: fields('archivedAt'),
  teamMembership: fields('userId ghostName ghostEmail ghostAvatarUrl ghostBio avatarUrl bio'),
  tierHistory: fields('triggeredBy notes'),
  news: fields('linkUrl expiresAt authorId'),
  newsView: fields('userId ipAddress userAgent'),
  newsClick: fields('userId ipAddress userAgent'),
  modComment: fields('userId guestAvatar parentId'),
  modRequest: fields(
    'storeLink storeLinks translationType notes rejectionReason acceptedBy acceptedAt modId',
  ),
  homepageAd: fields('link startDate endDate'),
  adClick: fields('userId ipAddress userAgent referrer'),
  notification: fields(
    'actorId readAt targetType targetId targetSlug targetTitle targetUrl actorUsername',
    'actorAvatarUrl',
  ),
  notificationPreference: fields('quietHoursStart quietHoursEnd timezone'),
  notificationLog: fields('errorMessage sentAt deliveredAt openedAt clickedAt'),
  notificationTemplate: fields('parseMode richBodyTemplate'),
  report: fields(
    'reporterId targetModId targetCommentId targetUserId description assignedToId resolution',
    'resolvedAt actionTaken actionAt ipAddress',
  ),
  reportStatusHistory: fields('fromStatus action resolution actorId'),
  downloadClick: fields('fileId linkId userId ipAddress userAgent referrer dayBucket'),
  modView: fields('userId ipAddress userAgent dayBucket'),
  commentSectionClick: fields('userId userAgent'),
  modRating: fields('comment'),
  ticket: fields('assignedTo resolvedAt closedAt'),
  searchClick: fields('userId ipAddress'),
  platformView: fields('userId ipAddress'),
  uTMTracking: fields('source medium campaign userId ipAddress'),
  brokenImage: fields('fixedAt'),
  imageHealthLog: fields('completedAt'),
  uploadAsset: fields('modId wrappedUrl mime checksum'),
  pointsTransaction: fields('referenceType referenceId'),
}

/** Prisma enum fields (the only true enums in the schema) and their values. */
export const JSON_BACKUP_ENUM_FIELDS: Partial<
  Record<JsonBackupDelegate, Record<string, readonly string[]>>
> = {
  report: {
    targetType: ['mod', 'comment', 'user', 'team'],
    reason: [
      'spam',
      'inappropriate',
      'copyright',
      'offensive',
      'false_info',
      'technical',
      'other',
      'dead_links',
      'broken_files',
      'install_issue',
      'outdated_info',
      'outdated_translation',
      'version_mismatch',
    ],
    priority: ['low', 'medium', 'high', 'critical'],
    status: ['new', 'under_review', 'confirmed', 'rejected', 'pending', 'resolved', 'reopened'],
    actionTaken: ['none', 'warned', 'content_hidden', 'content_deleted', 'temp_ban', 'perm_ban'],
  },
  reportStatusHistory: {
    fromStatus: ['new', 'under_review', 'confirmed', 'rejected', 'pending', 'resolved', 'reopened'],
    toStatus: ['new', 'under_review', 'confirmed', 'rejected', 'pending', 'resolved', 'reopened'],
    action: ['none', 'warned', 'content_hidden', 'content_deleted', 'temp_ban', 'perm_ban'],
  },
  // String-coded state fields (schema comments / route contracts).
  // Unknown values are invalid rows, never restored verbatim.
  creatorRequest: { track: ['publisher', 'translator'] },
  endorsement: { value: ['fire', 'sparkle', 'thumbsup', 'thumbsdown'] },
  commentLike: { value: ['like', 'dislike'] },
  mod: {
    workflowStatus: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED', 'REJECTED'],
    translationType: ['official', 'unofficial'],
  },
  workflowEntry: {
    fromStatus: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED', 'REJECTED'],
    toStatus: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED', 'REJECTED'],
  },
  modFileLink: { provider: ['direct', 'freeimage', 'ia'] },
  modContactLink: {
    type: [
      'mail',
      'website',
      'telegram',
      'twitter',
      'youtube',
      'facebook',
      'instagram',
      'whatsapp',
      'email',
    ],
  },
  teamContactLink: {
    // Superset accepted by the creator team-contacts update route,
    // including its intentional contact-link-only 'discord' type
    // (not an auth provider; see AGENTS.md).
    type: [
      'mail',
      'website',
      'telegram',
      'twitter',
      'youtube',
      'facebook',
      'instagram',
      'discord',
      'whatsapp',
      'email',
    ],
  },
  tierHistory: { reason: ['auto', 'manual', 'admin'] },
  news: {
    category: ['general', 'update', 'announcement', 'event'],
    type: ['ticker', 'featured'],
  },
  modRequest: {
    status: ['open', 'accepted', 'in_progress', 'completed', 'cancelled', 'rejected'],
  },
  notificationLog: {
    channel: ['in_app', 'email', 'telegram'],
    status: ['queued', 'pending', 'processing', 'sent', 'skipped', 'failed', 'dead_letter'],
  },
  ticket: {
    status: ['open', 'in_progress', 'waiting', 'resolved', 'closed'],
    category: ['bug', 'feature', 'question', 'other'],
    priority: ['low', 'medium', 'high', 'urgent'],
  },
  brokenImage: { status: ['detected', 'fixed', 'ignored'] },
  imageHealthLog: { status: ['completed', 'failed', 'skipped', 'in_progress'] },
  uploadAsset: { kind: ['image', 'file'], provider: ['freeimage', 'ia'] },
  notification: {
    type: [
      'comment_reply',
      'like',
      'mod_endorse',
      'mod_endorse_milestone',
      'mod_featured',
      'tier_upgrade',
      'special_role_assigned',
      'special_role_removed',
      'admin_action',
      'admin_user_register',
      'admin_request',
      'admin_report',
      'admin_milestone',
      'mod_submitted',
      'mod_approved',
      'mod_rejected',
      'mod_published',
      'mod_scheduled',
      'new_comment',
      'new_report',
      'new_version',
      'backup_completed',
      'system_alert',
      // Types written directly to db.notification outside the domain
      // enum (src/lib/schemas.ts NotificationTypeSchema + callers).
      'top_level_comment',
      'follow',
      'mod_updated',
      'mod_deleted',
      'tier_revoked',
      'system_announcement',
      'social_publish_failed',
      'social_publish_succeeded',
      'publish_degraded',
      'publish_digest',
    ],
  },
}

/**
 * Unique constraints beyond the primary key (single-field and
 * composite), from prisma/schema.prisma. Restore pre-checks them
 * against the database and within the artifact, so a slug/pair
 * collision skips that row (unique-collision) instead of being
 * silently dropped by the database while its children proceed.
 * Composite tuples containing null are not unique in PostgreSQL and
 * are not pre-checked as collisions.
 */
export const JSON_BACKUP_UNIQUE_CONSTRAINTS: Partial<
  Record<JsonBackupDelegate, readonly (readonly string[])[]>
> = {
  user: [['username'], ['email']],
  follow: [['followerId', 'followingId']],
  game: [['slug']],
  category: [['gameId', 'slug']],
  mod: [['slug']],
  endorsement: [['userId', 'modId']],
  modCustomTab: [['modId', 'slug']],
  series: [['slug']],
  team: [['slug']],
  teamFollow: [['teamId', 'userId']],
  teamMembership: [['teamId', 'userId']],
  tierRule: [['tier']],
  specialRole: [['key']],
  news: [['slug']],
  notificationPreference: [['userId']],
  notificationTemplate: [['type', 'channel']],
  bookmark: [['userId', 'modId']],
  commentLike: [['userId', 'commentId']],
  section: [['slug'], ['key']],
  downloadClick: [
    ['modId', 'userId', 'dayBucket'],
    ['modId', 'ipAddress', 'dayBucket'],
  ],
  modView: [
    ['modId', 'userId', 'dayBucket'],
    ['modId', 'ipAddress', 'dayBucket'],
  ],
  modRating: [['modId', 'userId']],
  ticketTag: [['ticketId', 'tag']],
  teamAchievement: [['teamId', 'achievementId']],
  teamPoints: [['teamId']],
  brokenImage: [['modId', 'imageUrl']],
  siteSetting: [['key']],
  quotaPolicy: [['rank']],
  uploadUsageDaily: [['userId', 'date']],
  creatorStorage: [['userId']],
}

/**
 * Privilege-adjacent / trust-indicator fields are NEVER restored from
 * an artifact. Export may carry them for operator reference, but
 * restore resets every field below to the safe value shown (or
 * strips it to null, JSON_BACKUP_RESTORE_STRIPPED_FIELDS) before
 * insertion, so legitimate content still restores — a mod as an
 * unpublished, unfeatured, unofficial draft; news invisible and
 * unsticky; a report as new with no action/fraud score; a ticket
 * message as non-internal — and a trusted operator re-grants
 * publication, featuring, official status, and counters deliberately
 * afterwards. Counters are reset rather than recomputed because the
 * artifact's numbers are untrusted. Every restricted field is listed
 * here or in the stripped set; fields absent from the allowlist
 * (role, tier, ban state, team ownerId, membership role/status,
 * creator-request status, social scheduling, ...) never enter at all.
 */
export const JSON_BACKUP_RESTORE_FIELD_RESETS: Partial<
  Record<JsonBackupDelegate, Record<string, unknown>>
> = {
  creatorRequest: { agreeToTerms: false },
  game: {
    featured: false,
    modCount: 0,
    totalDownloads: 0,
    totalDownloadsBaseline: 0,
    totalEndorsements: 0,
    totalEndorsementsBaseline: 0,
  },
  mod: {
    workflowStatus: 'DRAFT',
    isFeatured: false,
    isTrending: false,
    isLatest: false,
    isLatestVersion: false,
    featuredLevel: null,
    featuredUntil: null,
    trendingUntil: null,
    popularUntil: null,
    hiddenBadges: '',
    dailyDownloads: 0,
    lastDownloadDate: null,
    translationType: 'unofficial',
    isOriginalWork: false,
    series: '',
    translationTeam: '',
    downloads: 0,
    downloadsBaseline: 0,
    endorsements: 0,
    endorsementsBaseline: 0,
    reactionFire: 0,
    reactionSparkle: 0,
    reactionThumbsUp: 0,
    reactionThumbsDown: 0,
    views: 0,
    viewsBaseline: 0,
    comments: 0,
    rating: 0,
    ratingCount: 0,
    qualityScore: 0,
    qualityRatingsCount: 0,
    qualityRatingsTotal: 0,
    qualityRating: null,
    submittedAt: null,
    reviewedAt: null,
    publishedAt: null,
    archivedAt: null,
  },
  workflowEntry: { fromStatus: 'DRAFT', toStatus: 'DRAFT' },
  modCustomTab: { visible: false, order: 0 },
  modFile: { order: 0 },
  modFileLink: { order: 0 },
  modVideoGroup: { order: 0 },
  modVideo: { views: 0, likes: 0, commentsCount: 0, order: 0 },
  modTeamMember: { name: 'عضو فريق', role: 'مترجم', order: 0 },
  modContactLink: { order: 0 },
  teamContactLink: { order: 0 },
  series: {
    isFeatured: false,
    isOfficial: false,
    order: 0,
    modCount: 0,
    totalDownloads: 0,
    totalDownloadsBaseline: 0,
    totalEndorsements: 0,
    totalEndorsementsBaseline: 0,
  },
  team: {
    isOfficial: false,
    isFeatured: false,
    order: 0,
    modCount: 0,
    views: 0,
    hiddenTabs: '',
    archivedAt: null,
  },
  teamCustomTab: { visible: false, order: 0 },
  tierHistory: { reason: 'auto', fromTier: 0, toTier: 0 },
  news: {
    type: 'ticker',
    isSticky: false,
    isAnimated: false,
    visible: false,
    order: 0,
    views: 0,
    clicksCount: 0,
    publishAt: '1970-01-01T00:00:00.000Z',
    expiresAt: null,
  },
  modComment: {
    // guestName is non-nullable with schema default "زائر": reset to
    // that default (never null, which rolled back real restores, and
    // never the artifact value, which is an impersonation surface).
    guestName: 'زائر',
    likes: 0,
    dislikes: 0,
    isPinned: false,
    isEdited: false,
    isHidden: true,
    depth: 0,
  },
  modRequest: { status: 'open', interestCount: 0, modId: null },
  notification: {
    isRead: true,
    type: 'system_alert',
    title: 'إشعار مستعاد',
    message: 'تمت استعادة هذا الإشعار من نسخة احتياطية.',
  },
  teamMembership: { name: 'عضو فريق' },
  report: { priority: 'medium', status: 'new', fraudScore: 0, repeatOffenseLevel: 0 },
  reportFraudSignal: { score: 0 },
  reportStatusHistory: { fromStatus: null, toStatus: 'new' },
  ticket: { status: 'open', priority: 'medium' },
  ticketMessage: { isInternal: false },
  teamAchievement: { progress: 0, earnedAt: '1970-01-01T00:00:00.000Z' },
  notificationPreference: { emailEnabled: false, pushEnabled: false, dailySummary: false },
  notificationLog: { status: 'pending' },
  brokenImage: { status: 'detected' },
  downloadClick: { linkUrl: '' },
}

/** Fields stripped to null on restore (review/moderation/actor state). */
export const JSON_BACKUP_RESTORE_STRIPPED_FIELDS: Partial<
  Record<JsonBackupDelegate, readonly string[]>
> = {
  creatorRequest: fields('approveNote rejectReason'),
  mod: fields('rejectionReason reviewerId'),
  workflowEntry: fields('reason notes'),
  tierHistory: fields('triggeredBy notes'),
  modRequest: fields('rejectionReason acceptedBy acceptedAt'),
  notification: fields(
    'actorId actorUsername actorAvatarUrl targetType targetId targetSlug targetTitle targetUrl readAt',
  ),
  teamMembership: fields('ghostName ghostEmail ghostAvatarUrl ghostBio'),
  modComment: fields('guestAvatar'),
  notificationLog: fields('errorMessage sentAt deliveredAt openedAt clickedAt'),
  report: fields('assignedToId resolution resolvedAt actionTaken actionAt'),
  reportStatusHistory: fields('action resolution actorId'),
  ticket: fields('assignedTo resolvedAt closedAt'),
  brokenImage: fields('fixedAt'),
}

/** Restore input caps: oversized artifacts are rejected, not trimmed. */
export const JSON_BACKUP_RESTORE_LIMITS = {
  /** Strict cap on the decompressed JSON payload, checked before parsing. */
  maxPayloadBytes: 64 * 1024 * 1024,
  /** Object-form container cap: bounds clone allocation (see below). */
  maxObjectContainers: 1_000_000,
  maxRowsPerTable: 100_000,
  maxTotalRows: 250_000,
  maxStringLength: 100_000,
  maxIdentifierLength: 128,
  maxSlugLength: 256,
  maxEmailLength: 254,
  maxUsernameLength: 64,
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
const INT8_MIN = BigInt('-9223372036854775808')
const INT8_MAX = BigInt('9223372036854775807')

/** Unpaired UTF-16 surrogates cannot be stored in PostgreSQL text. */
function hasLoneSurrogate(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true
    }
  }
  return false
}

function validateAllowlistedField(
  field: string,
  type: JsonBackupFieldType,
  value: unknown,
): { ok: boolean; value?: unknown } {
  if (value === null) return { ok: true, value: null }
  switch (type) {
    case 's': {
      if (typeof value !== 'string' || value.includes('\0') || hasLoneSurrogate(value))
        return { ok: false }
      const limit =
        field === 'email' || field === 'ghostEmail'
          ? JSON_BACKUP_RESTORE_LIMITS.maxEmailLength
          : field === 'username'
            ? JSON_BACKUP_RESTORE_LIMITS.maxUsernameLength
            : field === 'slug'
              ? JSON_BACKUP_RESTORE_LIMITS.maxSlugLength
              : /(^id$|Id$|key$)/.test(field)
                ? JSON_BACKUP_RESTORE_LIMITS.maxIdentifierLength
                : JSON_BACKUP_RESTORE_LIMITS.maxStringLength
      return value.length <= limit ? { ok: true, value } : { ok: false }
    }
    case 'i':
      // PostgreSQL int4 range; non-integers and out-of-range are invalid.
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
      // Strict ISO form (what JSON.stringify of a Date produces), with a
      // real calendar date: Date.parse alone rolls 2026-02-31 into March.
      if (
        typeof value !== 'string' ||
        value.length > 64 ||
        !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(value)
      ) {
        return { ok: false }
      }
      const [year, month, day] = value.slice(0, 10).split('-').map(Number)
      const probe = new Date(Date.UTC(year, month - 1, day))
      if (
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day ||
        Number.isNaN(Date.parse(value))
      ) {
        return { ok: false }
      }
      return { ok: true, value: new Date(value).toISOString() }
    }
    case 'g': {
      // PostgreSQL int8 range, checked exactly with BigInt arithmetic.
      if (typeof value === 'bigint') {
        return value >= INT8_MIN && value <= INT8_MAX
          ? { ok: true, value: value.toString() }
          : { ok: false }
      }
      if (typeof value !== 'string' || !/^-?\d{1,19}$/.test(value)) return { ok: false }
      const parsed = BigInt(value)
      return parsed >= INT8_MIN && parsed <= INT8_MAX ? { ok: true, value } : { ok: false }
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
    if (validated.ok) {
      clean[field] =
        typeof validated.value === 'string' && isIdentityField(field)
          ? validated.value.normalize('NFC')
          : validated.value
    }
  }
  return clean
}

// Identity validation rejects control characters, the FULL Unicode
// format category (\\p{Cf}: zero-width space/joiners, bidi controls,
// soft hyphen, Arabic letter marks, tag characters, ...), and
// variation selectors (U+FE00-FE0F, U+E0100-E01EF — category Mn, so
// \\p{Cf} alone misses them); claim normalization strips exactly
// the same set (see below), so no invisible-character spelling of
// an identity can bypass first-claim-wins or identity validation.
const ZERO_WIDTH_OR_CONTROL_SOURCE =
  '[\\u0000-\\u001f\\u007f\\p{Cf}\\u034f\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180d\\u2800\\u3164\\ufe00-\\ufe0f\\uffa0\\u{e0100}-\\u{e01ef}]'
const ZERO_WIDTH_OR_CONTROL = new RegExp(ZERO_WIDTH_OR_CONTROL_SOURCE, 'u')
const CLAIM_IGNORED_CHARS = new RegExp(ZERO_WIDTH_OR_CONTROL_SOURCE, 'gu')

/**
 * Canonical form for identity/unique CLAIMS (first-claim-wins
 * seeding and duplicate comparison). Explicit policy decisions:
 * - Unicode NFC: an NFD spelling ('cafe\u0301') and its NFC form
 *   ('caf\u00e9') are the SAME identity and claim each other.
 * - Control characters, the full Unicode format category (\\p{Cf}),
 *   and variation selectors are REMOVED for claim comparison:
 *   'victim\u200b@example.com', 'victim\u2066@example.com' (bidi
 *   isolate), 'victim\ufe0f@example.com' (variation selector) and
 *   'victim\u{e0041}@example.com' (tag character) all claim
 *   'victim@example.com'. Identity rows carrying them are
 *   still invalid (identityFormatError); stripping only decides
 *   which later clean row the invalid row blocks — fail-closed.
 * - Surrounding whitespace is trimmed (existing policy).
 */
function normalizeClaimString(value: string): string {
  return value.replace(CLAIM_IGNORED_CHARS, '').trim().normalize('NFC')
}

/** Identity-bearing fields stored in canonical NFC form on restore. */
function isIdentityField(field: string): boolean {
  return (
    field === 'id' ||
    field === 'email' ||
    field === 'ghostEmail' ||
    field === 'username' ||
    field === 'slug' ||
    /Id$/.test(field)
  )
}
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function identityFormatError(field: string, value: string): string | null {
  if (value !== value.trim() || ZERO_WIDTH_OR_CONTROL.test(value)) {
    return `${field}: surrounding whitespace, control, format, or variation-selector characters`
  }
  if (field === 'email' || field === 'ghostEmail') {
    return EMAIL_FORMAT.test(value) && !value.includes('..')
      ? null
      : `${field}: malformed email address`
  }
  if (field === 'username') {
    return value.length > 0 && !/\s/.test(value) ? null : 'username: blank or contains whitespace'
  }
  return null
}

/**
 * Strict row-level validation for untrusted artifacts. Unlike the
 * export row sanitizer (trusted database rows, wrong-typed fields
 * dropped), a restore row with ANY present-but-invalid allowlisted
 * field — wrong type, null in a non-nullable field, missing required
 * field, unknown Prisma enum value, out-of-range Int/BigInt/float,
 * over-length string, malformed identity — is rejected as a whole
 * with precise per-field reasons. Nothing is coerced or defaulted
 * silently; the caller reports the row as an invalid-row skip and
 * every other row proceeds.
 */
export function validateJsonBackupRow(
  delegate: JsonBackupDelegate,
  row: unknown,
): { clean: Record<string, unknown> | null; errors: string[]; key: string } {
  if (!isPlainRecord(row)) {
    return { clean: null, errors: ['row: not an object'], key: '(missing id)' }
  }
  const keyField = delegate === 'creatorStorage' ? 'userId' : 'id'
  const key = typeof row[keyField] === 'string' && row[keyField] ? row[keyField] : '(missing id)'
  const errors: string[] = []
  if (delegate === 'siteSetting') {
    const settingKey = row.key
    if (
      typeof settingKey !== 'string' ||
      !(JSON_BACKUP_SITE_SETTING_KEYS as readonly string[]).includes(settingKey)
    ) {
      errors.push('key: not an allowlisted SiteSetting key')
    }
  }
  const nullable = new Set(JSON_BACKUP_NULLABLE_FIELDS[delegate] ?? [])
  const required = new Set(JSON_BACKUP_REQUIRED_FIELDS[delegate] ?? [])
  required.add(keyField)
  const clean: Record<string, unknown> = {}
  for (const field of JSON_BACKUP_FIELD_ALLOWLIST[delegate]) {
    const present = field in row && row[field] !== undefined
    if (!present) {
      if (required.has(field)) errors.push(`${field}: required field missing`)
      continue
    }
    const value = row[field]
    if (value === null) {
      if (nullable.has(field)) clean[field] = null
      else errors.push(`${field}: null in non-nullable field`)
      continue
    }
    const type = JSON_BACKUP_FIELD_TYPES[delegate][field]
    const validated = validateAllowlistedField(field, type, value)
    if (!validated.ok) {
      errors.push(`${field}: invalid ${type === 's' ? 'string/length' : type} value`)
      continue
    }
    const cleanValue = validated.value
    if (typeof cleanValue === 'string') {
      const enumValues = JSON_BACKUP_ENUM_FIELDS[delegate]?.[field]
      if (enumValues && !enumValues.includes(cleanValue)) {
        errors.push(`${field}: value not in schema enum`)
        continue
      }
      if (
        field === 'email' ||
        field === 'ghostEmail' ||
        field === 'username' ||
        field === 'slug' ||
        field === keyField ||
        /Id$/.test(field)
      ) {
        const formatError =
          field === 'email' || field === 'ghostEmail' || field === 'username'
            ? identityFormatError(field, cleanValue)
            : cleanValue !== cleanValue.trim() ||
                cleanValue.length === 0 ||
                /\s/.test(cleanValue) ||
                ZERO_WIDTH_OR_CONTROL.test(cleanValue)
              ? `${field}: blank or contains whitespace/control/format/variation-selector characters`
              : null
        if (formatError) {
          errors.push(formatError)
          continue
        }
      }
      if (
        required.has(field) &&
        cleanValue.trim().length === 0 &&
        field !== 'galleryUrls' &&
        field !== 'tags'
      ) {
        errors.push(`${field}: required string is blank`)
        continue
      }
      if (field === 'slug' && /[/?#]/.test(cleanValue)) {
        errors.push('slug: contains path/query characters')
        continue
      }
      // URL-bearing fields must not carry script/data schemes into
      // hrefs: http(s) or a plain relative path only. Leading
      // whitespace/control/backslash smuggling (' javascript:',
      // '\\evil.example', '/\\evil.example') is rejected, and
      // plural/list fields (galleryUrls, storeLinks, portfolioLinks,
      // portfolioUrls, hiddenTabs-style JSON/comma lists) have every
      // contained URL checked the same way.
      const isUrlField =
        field === 'url' ||
        field.endsWith('Url') ||
        field.endsWith('Urls') ||
        field === 'link' ||
        field === 'linkUrl' ||
        field === 'storeLink' ||
        field === 'storeLinks' ||
        field === 'portfolioLinks' ||
        field === 'thumbnail' ||
        field === 'originalUrl' ||
        field === 'wrappedUrl'
      if (isUrlField && cleanValue.length > 0) {
        const candidates: string[] = []
        const trimmed = cleanValue.trim()
        if (trimmed.startsWith('[')) {
          try {
            const parsedList: unknown = JSON.parse(trimmed)
            if (!Array.isArray(parsedList) || parsedList.some((v) => typeof v !== 'string')) {
              errors.push(`${field}: URL list is not a JSON array of strings`)
              continue
            }
            candidates.push(...(parsedList as string[]))
          } catch {
            errors.push(`${field}: URL list is not valid JSON`)
            continue
          }
        } else if (field.endsWith('s') && (cleanValue.includes(',') || cleanValue.includes('\n'))) {
          // Legitimate list formats in the app: galleryUrls is
          // comma-joined (often ", "-separated in older rows) and
          // portfolioUrls is newline-joined. Separators may carry
          // surrounding whitespace; each URL itself may not.
          candidates.push(
            ...cleanValue
              .split(/[,\n]+/)
              .map((candidate) => candidate.trim())
              .filter(Boolean),
          )
        } else {
          candidates.push(cleanValue)
        }
        // Contact links legitimately carry non-http values by type:
        // mail/email -> mailto: or a bare address, whatsapp -> a phone
        // number (see creator team contacts route). Only those exact
        // type/value pairings are allowed; every other scheme is not.
        const contactType =
          (delegate === 'modContactLink' || delegate === 'teamContactLink') &&
          field === 'url' &&
          typeof row.type === 'string'
            ? row.type
            : null
        const isAllowedContactValue = (candidate: string): boolean => {
          if (contactType === 'mail' || contactType === 'email') {
            return (
              /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(candidate) ||
              /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)
            )
          }
          if (contactType === 'whatsapp') return /^\+?[\d\s\-()]{7,}$/.test(candidate)
          return false
        }
        const unsafe = candidates.some(
          (candidate) =>
            candidate.length > 0 &&
            !isAllowedContactValue(candidate) &&
            (candidate !== candidate.trim() ||
              ZERO_WIDTH_OR_CONTROL.test(candidate) ||
              candidate.includes('\\') ||
              candidate.startsWith('//') ||
              (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^https?:\/\//i.test(candidate))),
        )
        if (unsafe) {
          errors.push(`${field}: URL scheme is not http(s) or relative`)
          continue
        }
      }
    }
    if (typeof cleanValue === 'number' || typeof cleanValue === 'string') {
      // Byte counts are never negative (BigInt fields arrive as strings).
      if (
        (field === 'bytes' || field === 'totalBytes' || field === 'maxFileBytes') &&
        typeof cleanValue === 'string' &&
        cleanValue.startsWith('-')
      ) {
        errors.push(`${field}: negative byte count`)
        continue
      }
    }
    if (typeof cleanValue === 'number') {
      if (
        cleanValue < 0 &&
        /^(downloads|downloadsBaseline|endorsements|endorsementsBaseline|reactionFire|reactionSparkle|reactionThumbsUp|reactionThumbsDown|views|viewsBaseline|comments|rating|ratingCount|dailyDownloads|qualityScore|qualityRatingsCount|qualityRatingsTotal|modCount|totalDownloads|totalDownloadsBaseline|totalEndorsements|totalEndorsementsBaseline|clicksCount|likes|dislikes|depth|interestCount|progress|checked|broken|modsAffected|experienceYears|samplesCount|summaryIntervalDays|likeThreshold|fraudScore|repeatOffenseLevel)$/.test(
          field,
        )
      ) {
        errors.push(`${field}: negative counter`)
        continue
      }
      // Documented schema ranges beyond the column type.
      if (delegate === 'modRating' && field === 'rating' && (cleanValue < 1 || cleanValue > 5)) {
        errors.push('rating: outside 1-5')
        continue
      }
      if (
        delegate === 'game' &&
        field === 'releaseYear' &&
        (cleanValue < 1970 || cleanValue > 2100)
      ) {
        errors.push('releaseYear: outside 1970-2100')
        continue
      }
      if (
        delegate === 'tierHistory' &&
        (field === 'fromTier' || field === 'toTier') &&
        (cleanValue < 0 || cleanValue > 5)
      ) {
        errors.push(`${field}: outside tier range 0-5`)
        continue
      }
      if (
        delegate === 'creatorRequest' &&
        ((field === 'experienceYears' && (cleanValue < 0 || cleanValue > 50)) ||
          (field === 'samplesCount' && (cleanValue < 0 || cleanValue > 100)))
      ) {
        errors.push(`${field}: outside documented range`)
        continue
      }
      if (
        delegate === 'reportFraudSignal' &&
        field === 'score' &&
        (cleanValue < 0 || cleanValue > 1)
      ) {
        errors.push('score: outside 0.0-1.0')
        continue
      }
    }
    // Identity-bearing strings restore in canonical NFC form, so an
    // artifact spelling an id/email/username/slug/FK in NFD inserts
    // (and is referenced by children) under exactly one identity.
    clean[field] =
      typeof cleanValue === 'string' && isIdentityField(field)
        ? cleanValue.normalize('NFC')
        : cleanValue
  }
  return { clean: errors.length === 0 ? clean : null, errors, key }
}

export interface JsonBackupInvalidRow {
  table: string
  key: string
  detail: string
  /** Position within the table's artifact rows (order-aware seeding). */
  rowIndex?: number
  /** Unique-constraint keys claimed by this row, even though invalid. */
  uniqueKeys?: string[]
  /**
   * Normalized id claimed by this row for first-claim-wins seeding:
   * claim-normalized strings (trim/zero-width-strip/NFC),
   * number/boolean/bigint via String(value). The
   * display `key` stays verbatim; only seeding uses this form, so a
   * whitespace/type variant (' u1 ', 123) claims the same identity
   * as the clean row ('u1', '123') that follows it.
   */
  seedId?: string
}

/**
 * Deep-clone already-parsed object input under the byte cap, measuring
 * the EXACT UTF-8 byte length of the JSON serialization of the clone
 * (what is measured is exactly what is processed): empty objects and
 * arrays measure 2 bytes, separators and colons are counted, strings
 * and keys are measured in JSON-escaped form, and primitives at their
 * serialized length — so 23M empty objects (~69 MB serialized) cannot
 * measure as ~23 MB. The clone is built only from plain
 * objects/arrays/primitives (Date/BigInt preserved as their types,
 * measured at their serialized length, so a bigint/Date in a
 * string field stays wrongly-typed and invalid instead of being
 * coerced into a clean string identity); toJSON, getters,
 * prototypes, functions, and cycles cannot smuggle unmeasured or
 * mutable content past the cap. A container-count cap additionally
 * bounds clone allocation: serialized size alone would still allow
 * ~22M empty-object clones under 64 MiB. Rejection happens during the
 * clone, before any sanitizer processing or database write. The limit
 * is in bytes, not characters, identical to the string/bytes forms.
 */
export function cloneJsonBackupObjectWithinByteLimit(
  payload: unknown,
  limit: number = JSON_BACKUP_RESTORE_LIMITS.maxPayloadBytes,
): unknown {
  const reject = (message: string): never => {
    throw new Error(`[backup] JSON restore rejected: ${message}`)
  }
  let measured = 0
  let containers = 0
  const seen = new Set<object>()
  const add = (bytes: number): void => {
    measured += bytes
    if (measured > limit) reject(`payload exceeds ${limit} bytes`)
  }
  const clone = (value: unknown, depth: number): unknown => {
    if (depth > 64) return reject('payload nesting too deep')
    if (value === null) {
      add(4)
      return value
    }
    if (typeof value === 'boolean') {
      add(value ? 4 : 5)
      return value
    }
    if (typeof value === 'number') {
      // JSON.stringify maps NaN/Infinity to null; measure that form.
      if (!Number.isFinite(value)) {
        add(4)
        return null
      }
      add(String(value).length)
      return value
    }
    if (typeof value === 'bigint') {
      // Measured as its quoted decimal artifact form, preserved as
      // bigint: int8 fields accept it, string/date fields reject it
      // as wrongly-typed (and its claim seeds via String(value)).
      add(value.toString().length + 2)
      return value
    }
    if (typeof value === 'string') {
      add(Buffer.byteLength(JSON.stringify(value), 'utf-8'))
      return value
    }
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return reject('payload contains an invalid Date')
      // Exact quoted serialized length: expanded years (>9999/<0)
      // serialize longer than the usual 24-char ISO form.
      add(Buffer.byteLength(JSON.stringify(value.toISOString()), 'utf-8'))
      return new Date(value.getTime())
    }
    if (Array.isArray(value)) {
      if (seen.has(value)) return reject('payload is not serializable JSON (circular value)')
      containers += 1
      if (containers > JSON_BACKUP_RESTORE_LIMITS.maxObjectContainers) {
        return reject('payload has too many objects/arrays')
      }
      // Minimum serialized form is 2 + 2n-1 bytes (1-char elements
      // plus commas); reject absurd sparse lengths without iterating.
      if (value.length > limit / 2) reject(`payload exceeds ${limit} bytes`)
      seen.add(value)
      add(2)
      // Densify: sparse holes serialise as null and must be measured
      // (Array.map would skip them and undercount a huge sparse array).
      const out: unknown[] = new Array(value.length)
      for (let i = 0; i < value.length; i += 1) {
        if (i > 0) add(1)
        out[i] = i in value ? clone(value[i], depth + 1) : null
        if (!(i in value)) add(4)
      }
      seen.delete(value)
      return out
    }
    if (isPlainRecord(value)) {
      if (seen.has(value)) return reject('payload is not serializable JSON (circular value)')
      containers += 1
      if (containers > JSON_BACKUP_RESTORE_LIMITS.maxObjectContainers) {
        return reject('payload has too many objects/arrays')
      }
      seen.add(value)
      add(2)
      const out: Record<string, unknown> = {}
      let first = true
      for (const [key, item] of Object.entries(value)) {
        if (key === 'toJSON') continue
        if (!first) add(1)
        first = false
        add(Buffer.byteLength(JSON.stringify(key), 'utf-8') + 1)
        // defineProperty, never assignment: an own '__proto__' key
        // must stay an own data property, not mutate the clone's
        // prototype (which made the row non-plain and silently
        // dropped its first-claim-wins seeding).
        Object.defineProperty(out, key, {
          value: clone(item, depth + 1),
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
      seen.delete(value)
      return out
    }
    return reject('payload is not serializable JSON (unsupported value)')
  }
  return clone(payload, 0)
}

/**
 * Accept an artifact as an object, a JSON string, or raw bytes
 * (plain JSON or gzip, as written to disk). The strict byte cap
 * (JSON_BACKUP_RESTORE_LIMITS.maxPayloadBytes, on the decompressed
 * JSON) is enforced BEFORE parsing/processing; oversized or
 * malformed serialized input is rejected with an error, never
 * trimmed or partially read. Object input is deep-cloned under the
 * same measured cap before processing (see below).
 */
function parseJsonBackupInput(payload: unknown): unknown {
  const limit = JSON_BACKUP_RESTORE_LIMITS.maxPayloadBytes
  const reject = (message: string): never => {
    throw new Error(`[backup] JSON restore rejected: ${message}`)
  }
  if (typeof payload === 'string') {
    if (Buffer.byteLength(payload, 'utf-8') > limit) {
      reject(`payload exceeds ${limit} bytes`)
    }
    try {
      return JSON.parse(payload)
    } catch {
      return reject('invalid JSON')
    }
  }
  if (payload instanceof Uint8Array) {
    let bytes: Buffer = Buffer.from(payload)
    if (bytes.length > limit && !(bytes[0] === 0x1f && bytes[1] === 0x8b)) {
      reject(`payload exceeds ${limit} bytes`)
    }
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      try {
        bytes = gunzipSync(bytes, { maxOutputLength: limit + 1 })
      } catch {
        return reject(`gzip payload invalid or decompresses beyond ${limit} bytes`)
      }
    }
    if (bytes.length > limit) reject(`payload exceeds ${limit} bytes`)
    try {
      return JSON.parse(bytes.toString('utf-8'))
    } catch {
      return reject('invalid JSON')
    }
  }
  if (payload !== null && typeof payload === 'object') {
    return cloneJsonBackupObjectWithinByteLimit(payload, limit)
  }
  return payload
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
  'CONFIDENTIAL: this JSON fallback artifact is partial (data-only) and may contain sensitive PII and private content (emails, IP addresses, tickets, reports, unpublished content). Store and transfer it encrypted with restricted, audited access, like a pg_dump. Only allowlisted tables/fields are included; credential tables, privilege/role fields, and operational security state are excluded and must be re-issued or re-granted deliberately after restore. Operational configuration (site settings incl. maintenance mode and download trusted hosts, quotas, tier thresholds, role/template/ad/section/achievement definitions, points/usage/storage counters) is reference-only under `referenceOnly` and must NEVER be applied by a restore. There is no automated restore endpoint: restore is the operator-run, insert-only, collision-safe procedure in docs/BACKUP-STRATEGY.md §7 (restoreJsonBackup), which never updates, upserts, or email-matches existing rows. Restore references a user only when that user was inserted by the same restore: rows attributed to a collided/blocked identity or to any pre-existing user (including the Owner) are skipped, privilege-adjacent trust indicators are reset to safe defaults (tier history to tier 0, achievements/interactions against pre-existing content do not restore), restored records attach only to records inserted by the same restore, invalid rows skip individually with reasons, and payloads over the documented byte cap are rejected before parsing. Schema, enums, indexes, pg_trgm, sequences, and RLS require pg_dump. Restore to a DB prepared with `prisma migrate deploy`, preserve the existing trusted Owner independently of this artifact, and run any legacy artifact through sanitizeJsonBackupPayload before importing.'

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
 * from the allowlist, and privilege-adjacent fields that are
 * allowlisted for reference are reset/stripped by restore (see
 * JSON_BACKUP_RESTORE_FIELD_RESETS). Rows failing strict validation
 * (required fields, nullability, schema enums, Int32/BigInt-int8/
 * finite-float ranges, string lengths, identity formats) are dropped
 * whole. Oversized payloads — byte cap checked before parsing, plus
 * row caps — are rejected with an error, not silently trimmed.
 * Input is not mutated. Accepts an object, JSON string, or JSON/gzip
 * bytes.
 */
/**
 * Normalized id an invalid artifact row claims for duplicate seeding.
 * Claim normalization (trim, zero-width/control stripping, NFC) and
 * stringifying number/boolean/bigint ids makes normalization
 * variants (' u1 ', NFD 'cafe\u0301', 'u\u200b1', 123, 123n, true)
 * claim exactly the identity a later clean row ('u1', NFC
 * 'caf\u00e9', '123', 'true') would restore. Bigint decision:
 * explicit — a bigint id claims its decimal string form, identical
 * to the number/string spellings; there is no separate bigint
 * identity namespace.
 */
/**
 * Unwrap an array-spelled claim value to the scalar it claims.
 * Explicit decision: any non-empty array claims its FIRST element,
 * recursively — single-element (`['u1']`), nested (`[['u1']]`), and
 * multi-element (`['u1', 'x']`) spellings alike — so no array
 * nesting depth or extra element can resurrect a claimed identity.
 * Iterative, and bounded by the payload container cap (each level
 * consumed is a counted container), so no recursion limit applies.
 * An empty array claims nothing.
 */
function unwrapClaimValue(value: unknown): unknown {
  let unwrapped = value
  while (Array.isArray(unwrapped) && unwrapped.length > 0) unwrapped = unwrapped[0]
  return unwrapped
}

function normalizedInvalidSeedId(delegate: JsonBackupDelegate, row: unknown): string | undefined {
  // A bare scalar row claims that scalar as its id; an array-spelled
  // id claims its first element recursively; a Date id claims its
  // ISO string. Non-scalar spellings must not bypass
  // first-claim-wins any more than type variants may.
  const keyField = delegate === 'creatorStorage' ? 'userId' : 'id'
  const value: unknown = unwrapClaimValue(isPlainRecord(row) ? row[keyField] : row)
  if (typeof value === 'string') return normalizeClaimString(value) || undefined
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value)
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString()
  }
  return undefined
}

/**
 * Unique keys a raw (possibly invalid) artifact row claims. Only
 * scalar components seed: a wrongly-typed component (array/object)
 * can never equal a later clean row's key, so it claims nothing.
 * Components are normalized by uniqueTupleKey (claim-normalized
 * strings, ISO dates incl. epoch-ms numbers/bigints), so
 * whitespace/NFC/zero-width/date-format variants claim the same
 * key as the clean row that follows.
 */
function rawUniqueKeys(delegate: JsonBackupDelegate, row: unknown): string[] {
  if (!isPlainRecord(row)) return []
  const keys: string[] = []
  for (const constraint of JSON_BACKUP_UNIQUE_CONSTRAINTS[delegate] ?? []) {
    const scalar = constraint.every((field) => {
      const value = unwrapClaimValue(row[field])
      return (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint' ||
        value instanceof Date
      )
    })
    if (!scalar) continue
    const key = uniqueTupleKey(delegate, constraint, row)
    if (key) keys.push(key)
  }
  return keys
}

function sanitizeJsonBackupPayloadInternal(payload: unknown): {
  payload: SanitizedJsonBackupPayload
  invalidRows: JsonBackupInvalidRow[]
  /** Original artifact row index per clean row, parallel to data. */
  cleanRowIndexes: Record<string, number[]>
} {
  const parsed = parseJsonBackupInput(payload)
  const input = isPlainRecord(parsed) ? parsed : {}
  const rawData = isPlainRecord(input.data) ? input.data : {}
  const rawReference = isPlainRecord(input.referenceOnly) ? input.referenceOnly : {}
  const rawReferenceData = isPlainRecord(rawReference.data) ? rawReference.data : {}
  const data: Record<string, Array<Record<string, unknown>>> = {}
  const referenceData: Record<string, Array<Record<string, unknown>>> = {}
  const tables: Record<string, number> = {}
  const referenceTables: Record<string, number> = {}
  const invalidRows: JsonBackupInvalidRow[] = []
  const cleanRowIndexes: Record<string, number[]> = {}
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
    const cleanIndexes: number[] = []
    const seenSettingKeys = new Set<string>()
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
      const row = rows[rowIndex]
      // Strict row validation: an invalid row is dropped whole and
      // reported, never field-trimmed into a partial insert.
      const { clean, errors, key } = validateJsonBackupRow(delegate, row)
      if (!clean) {
        invalidRows.push({
          table: delegate,
          key,
          detail: errors.join('; '),
          rowIndex,
          uniqueKeys: rawUniqueKeys(delegate, row),
          seedId: normalizedInvalidSeedId(delegate, row),
        })
        continue
      }
      if (delegate === 'siteSetting') {
        // Duplicate keys: first wins, later duplicates are dropped so
        // a crafted artifact cannot shadow a setting by repetition.
        const settingKey = clean.key as string
        if (seenSettingKeys.has(settingKey)) {
          invalidRows.push({
            table: delegate,
            key,
            detail: `key: duplicate SiteSetting key '${settingKey}' in artifact`,
            rowIndex,
            uniqueKeys: rawUniqueKeys(delegate, row),
            seedId: normalizedInvalidSeedId(delegate, row),
          })
          continue
        }
        seenSettingKeys.add(settingKey)
      }
      cleanRows.push(clean)
      cleanIndexes.push(rowIndex)
    }
    cleanRowIndexes[delegate] = cleanIndexes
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
    invalidRows,
    cleanRowIndexes,
    payload: {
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
    },
  }
}

export function sanitizeJsonBackupPayload(payload: unknown): SanitizedJsonBackupPayload {
  return sanitizeJsonBackupPayloadInternal(payload).payload
}

export interface JsonBackupRestoreSkip {
  table: string
  key: string
  reason:
    | 'missing-primary-key'
    | 'invalid-row'
    | 'duplicate-in-artifact'
    | 'id-collision'
    | 'email-collision'
    | 'username-collision'
    | 'unique-collision'
    | 'missing-parent'
    | 'blocked-identity'
    | 'untrusted-identity-reference'
    | 'dependency-blocked'
    | 'database-duplicate'
  /** Precise field/constraint/parent behind the skip, where applicable. */
  detail?: string
}

export interface JsonBackupRestoreReport {
  inserted: Record<string, number>
  skipped: JsonBackupRestoreSkip[]
  /** Artifact user ids that were not inserted and block their dependents. */
  blockedIdentities: string[]
  /** Reference-only rows present in the artifact, deliberately not applied. */
  referenceOnlyIgnored: Record<string, number>
}

interface JsonBackupRestoreDelegate {
  findMany: (args?: unknown) => Promise<Array<Record<string, unknown>>>
  /**
   * Prisma 6 / PostgreSQL: returns exactly the rows THIS statement
   * inserted. That returned set — never ID existence after the fact —
   * is the restore-session ownership proof, so a concurrent insert
   * with the same ID can never be mistaken for a restore insertion.
   * Required: restore fails closed without it; there is no
   * createMany + re-query fallback.
   */
  createManyAndReturn: (args: {
    data: Array<Record<string, unknown>>
    skipDuplicates: boolean
    select: { id: boolean }
  }) => Promise<Array<Record<string, unknown>>>
}

export interface JsonBackupRestoreClient {
  [delegate: string]: JsonBackupRestoreDelegate | unknown
  /** Prisma interactive-transaction raw query (advisory lock). */
  $executeRaw?: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>
  $transaction: <T>(
    fn: (tx: JsonBackupRestoreClient) => Promise<T>,
    options?: { maxWait?: number; timeout?: number },
  ) => Promise<T>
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
  'savedSearch',
  'searchClick',
  'platformView',
  'uTMTracking',
  'brokenImage',
  'uploadAsset',
  'endorsement',
]

function uniqueTupleKey(
  delegate: string,
  constraint: readonly string[],
  row: Record<string, unknown>,
): string | null {
  const parts: string[] = []
  for (const field of constraint) {
    const value = unwrapClaimValue(row[field])
    if (value === null || value === undefined) return null
    // Normalization is identical for raw/invalid seeding, clean
    // artifact rows, and existing database rows, so a normalization
    // variant can never bypass first-claim-wins: string components
    // are claim-normalized (trimmed, zero-width/control stripped,
    // NFC), date-typed components become ISO (the form clean rows
    // and database rows carry; epoch-ms numbers/bigints and 11+
    // digit epoch strings included), number/boolean/bigint use
    // String(value), and identity uniques additionally lowercase
    // (the app lowercases email and treats usernames
    // case-insensitively).
    const fieldType = JSON_BACKUP_FIELD_TYPES[delegate as JsonBackupDelegate]?.[field]
    let normalized: string
    if (value instanceof Date) {
      normalized = Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString()
    } else if (typeof value === 'string') {
      // Claim-normalize BEFORE parsing: Cf/control/variation-selector
      // characters embedded in a date spelling must not change the
      // claimed instant.
      const trimmed = normalizeClaimString(value)
      if (fieldType === 'd') {
        // Date-typed components claim the ISO instant in every
        // spelling: ISO/date-only strings (existing policy) and
        // epoch-milliseconds integer strings of 11+ digits (shorter
        // digit strings stay literal — '2026' is a year, not an
        // epoch). Unparseable values claim their claim-normalized
        // literal form.
        const numeric = /^[+-]?(\d+\.?\d*|\d*\.\d+)([eE][+-]?\d+)?$/.test(trimmed)
          ? Number(trimmed)
          : Number.NaN
        const epochMs =
          Number.isInteger(numeric) && Math.abs(numeric) >= 10_000_000_000 ? numeric : Number.NaN
        const parsed = Number.isNaN(epochMs) ? Date.parse(trimmed) : epochMs
        const instant = Number.isNaN(parsed) ? null : new Date(parsed)
        normalized =
          instant && !Number.isNaN(instant.getTime())
            ? instant.toISOString()
            : normalizeClaimString(value)
      } else {
        normalized = normalizeClaimString(value)
      }
    } else if (fieldType === 'd' && (typeof value === 'number' || typeof value === 'bigint')) {
      // Epoch-milliseconds numeric date components claim the same
      // ISO instant as the clean row's ISO string. Out-of-Date-range
      // values claim their literal string form instead.
      const epochMs = typeof value === 'bigint' ? Number(value) : value
      const instant =
        Number.isFinite(epochMs) && Math.abs(epochMs) <= 8_640_000_000_000_000
          ? new Date(epochMs)
          : null
      normalized =
        instant && !Number.isNaN(instant.getTime()) ? instant.toISOString() : String(value)
    } else {
      // number/boolean/bigint components claim their decimal string
      // form (bigint explicitly included — no separate namespace).
      normalized = String(value)
    }
    if ((delegate === 'user' && (field === 'email' || field === 'username')) || field === 'slug') {
      // Slugs claim case-insensitively too: a case-variant slug is
      // an impersonation spelling even though the DB index is
      // case-sensitive.
      // Lowercase after NFC, then NFC again: lowercasing can itself
      // introduce combining sequences (e.g. 'İ' -> 'i̇').
      normalized = normalized.toLowerCase().normalize('NFC')
    }
    parts.push(normalized)
  }
  return `${constraint.join('+')}=${parts.join('\u0000')}`
}

/**
 * Insert-only, collision-safe JSON restore (Option A).
 *
 * This is an operator-run library function — there is NO automated
 * restore endpoint. Guarantees, all enforced here rather than by
 * runbook prose:
 * - The artifact is byte-capped before parsing, then sanitized and
 *   strictly row-validated; operational configuration lands in
 *   `referenceOnly` and is never read back, so quotas, tier
 *   thresholds, trusted hosts, and maintenance mode cannot be
 *   applied from an artifact. Invalid rows skip individually with
 *   precise reasons; they never roll back valid rows.
 * - Rows are only ever INSERTed (`createMany` + `skipDuplicates`).
 *   Nothing is updated, upserted, merged, or resolved by email
 *   matching, so an existing row — including the trusted Owner — is
 *   never overwritten, demoted, or re-linked to another identity.
 * - Identity attribution: a row may reference a user only if that
 *   user was inserted by this restore. Collided/blocked artifact
 *   identities and pre-existing users (Owner/Admin included) can
 *   never become the target of restored child records; referencing
 *   rows skip as blocked-identity / untrusted-identity-reference.
 * - Blocked parents propagate transitively: children of any artifact
 *   row that was not inserted skip as dependency-blocked instead of
 *   attaching to a pre-existing row or failing a foreign key.
 * - Unique constraints (slugs, pairs, ...) are pre-checked against
 *   the database and within the artifact. Restore-session ownership:
 *   a record becomes a valid parent only when createManyAndReturn
 *   proves this restore inserted it — never by ID existence — so a
 *   concurrent same-ID insert cannot be adopted and its would-be
 *   children block. Every non-user reference requires an owned
 *   parent (required: skip; optional: null), self-references to
 *   pre-existing rows are nulled, and composite checks stop
 *   cross-mod/cross-game attachment (category/game, file/version,
 *   comment/file parents, download file/link, report target).
 * - Privilege-adjacent fields are reset/stripped to safe values
 *   (JSON_BACKUP_RESTORE_FIELD_RESETS / _STRIPPED_FIELDS): content
 *   restores unpublished, unfeatured, unofficial, and uncounted.
 * - Everything runs in ONE transaction: a genuine database or
 *   infrastructure failure rolls the whole restore back, so a
 *   partial state cannot be left behind. Validation/collision/
 *   dependency skips are reported, not failures. The report is
 *   returned only after the transaction commits.
 */
export async function restoreJsonBackup(
  payload: unknown,
  client: JsonBackupRestoreClient = db as unknown as JsonBackupRestoreClient,
): Promise<JsonBackupRestoreReport> {
  const {
    payload: sanitized,
    invalidRows,
    cleanRowIndexes,
  } = sanitizeJsonBackupPayloadInternal(payload)
  if (typeof client.$transaction !== 'function') {
    throw new Error('[backup] JSON restore requires a transactional client; refusing to run')
  }
  return client.$transaction(
    async (tx) => {
      const inserted: Record<string, number> = {}
      const skipped: JsonBackupRestoreSkip[] = []
      const blocked = new Map<string, Set<string>>()
      const insertedIds = new Map<string, Set<string>>()
      // Restore-session ownership map: delegate -> id -> inserted row.
      // Only entries here may become parents of restored records.
      const ownership = new Map<string, Map<string, Record<string, unknown>>>()
      const existingIds = new Map<string, Set<string>>()
      const existingRows = new Map<string, Array<Record<string, unknown>>>()
      const artifactIds = new Map<string, Set<string>>()
      for (const delegate of JSON_BACKUP_DELEGATES) {
        blocked.set(delegate, new Set())
        insertedIds.set(delegate, new Set())
        ownership.set(delegate, new Map())
        existingIds.set(delegate, new Set())
        existingRows.set(delegate, [])
        artifactIds.set(
          delegate,
          new Set(
            (sanitized.data[delegate] ?? [])
              .map((row) => row.id)
              .filter((value): value is string => typeof value === 'string'),
          ),
        )
      }
      // Invalid rows are reported now but seed blocked/unique state
      // ORDER-AWARE inside each table's loop below: an invalid first
      // row claims its id and unique keys against later clean rows,
      // while an invalid row AFTER a clean row cannot poison the
      // clean row that already claimed the identity first.
      const pendingInvalid = new Map<string, JsonBackupInvalidRow[]>()
      for (const invalid of invalidRows) {
        const isReference = (JSON_BACKUP_REFERENCE_ONLY_DELEGATES as readonly string[]).includes(
          invalid.table,
        )
        if (!isReference) {
          skipped.push({
            table: invalid.table,
            key: invalid.key,
            reason: 'invalid-row',
            detail: invalid.detail,
          })
          if (!pendingInvalid.has(invalid.table)) pendingInvalid.set(invalid.table, [])
          pendingInvalid.get(invalid.table)?.push(invalid)
        }
      }

      // Serialize concurrent restores with a transaction-scoped
      // advisory lock (real PostgreSQL clients only; the in-memory
      // test client has no $executeRaw). Email/username uniqueness is
      // case-insensitive in policy but the database indexes are
      // case-sensitive, so two concurrent restores carrying
      // case-variant identities could otherwise both pass the
      // insensitive pre-check and both insert. Under the lock the
      // second restore's pre-checks run after the first commits and
      // see its rows. This serializes restores against each other;
      // it cannot lock out unrelated application writers.
      if (typeof tx.$executeRaw !== 'function') {
        throw new Error(
          '[backup] JSON restore requires a client with $executeRaw for the advisory lock; refusing to run unlocked',
        )
      }
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('games-arabic-json-backup-restore'))`

      // Targeted existence/unique lookups only: artifact ids, referenced
      // parent ids, and unique-constraint values — never a full-table scan
      // and never a guess. A parent is "available" only when this query
      // verified it exists or this restore verifiably inserted it.
      const referencedIds = new Map<string, Set<string>>()
      for (const delegate of JSON_BACKUP_RESTORABLE_DELEGATES) {
        for (const row of sanitized.data[delegate] ?? []) {
          for (const [field, parent] of Object.entries(JSON_BACKUP_FOREIGN_KEYS[delegate] ?? {})) {
            const value = row[field]
            if (typeof value !== 'string') continue
            if (!referencedIds.has(parent)) referencedIds.set(parent, new Set())
            referencedIds.get(parent)?.add(value)
          }
        }
      }
      const fetchExisting = async (delegate: JsonBackupDelegate): Promise<void> => {
        const table = tx[delegate] as JsonBackupRestoreDelegate | undefined
        const isRestorable = (JSON_BACKUP_RESTORABLE_DELEGATES as readonly string[]).includes(
          delegate,
        )
        if (!table || typeof table.findMany !== 'function') {
          if (isRestorable) {
            throw new Error(`[backup] JSON restore: missing Prisma delegate '${delegate}'`)
          }
          return
        }
        if (isRestorable && typeof table.createManyAndReturn !== 'function') {
          throw new Error(`[backup] JSON restore: missing Prisma delegate '${delegate}'`)
        }
        const keyField = delegate === 'creatorStorage' ? 'userId' : 'id'
        const select: Record<string, boolean> = { [keyField]: true }
        for (const constraint of JSON_BACKUP_UNIQUE_CONSTRAINTS[delegate] ?? []) {
          for (const field of constraint) select[field] = true
        }
        if (delegate === 'user') {
          select.email = true
          select.username = true
        }
        const conditions: Array<{ field: string; values: unknown[]; insensitive?: boolean }> = []
        // Dual-spelling lookup: artifact identities are canonical
        // NFC, but a PRE-EXISTING database row may be stored in NFD
        // spelling (legacy rows predate NFC storage). An exact-match
        // query for the NFC form would miss it, so the NFD twin of
        // every string lookup value is queried too; fetched rows are
        // then compared claim-normalized (NFC) below, so the NFD
        // pre-existing identity still collides/blocks. Without this,
        // an NFC artifact row could insert a byte-distinct duplicate
        // of an NFD-stored identity.
        const dualSpelling = (values: unknown[]): unknown[] => {
          const expanded = new Set<unknown>()
          for (const value of values) {
            expanded.add(value)
            if (typeof value === 'string') {
              const nfd = value.normalize('NFD')
              if (nfd !== value) expanded.add(nfd)
              const nfc = value.normalize('NFC')
              if (nfc !== value) expanded.add(nfc)
            }
          }
          return [...expanded]
        }
        const idValues = dualSpelling([
          ...new Set([
            ...(artifactIds.get(delegate) ?? []),
            ...(referencedIds.get(delegate) ?? []),
          ]),
        ])
        if (idValues.length > 0)
          conditions.push({ field: keyField, values: idValues, insensitive: true })
        const artifactRows = sanitized.data[delegate] ?? []
        for (const constraint of JSON_BACKUP_UNIQUE_CONSTRAINTS[delegate] ?? []) {
          for (const field of constraint) {
            const rawValues = [
              ...new Set(
                artifactRows
                  .map((row) => row[field])
                  .filter((value) => value !== null && value !== undefined),
              ),
            ]
            const values =
              JSON_BACKUP_FIELD_TYPES[delegate][field] === 'd'
                ? rawValues.map((value) => new Date(value as string))
                : dualSpelling(rawValues)
            if (values.length > 0) {
              conditions.push({
                field,
                values,
                insensitive:
                  (delegate === 'user' && (field === 'email' || field === 'username')) ||
                  field === 'slug',
              })
            }
          }
        }
        const seenRowKeys = new Set<string>()
        for (const condition of conditions) {
          for (let i = 0; i < condition.values.length; i += 1000) {
            const chunk = condition.values.slice(i, i + 1000)
            const rows = await table.findMany({
              where: {
                [condition.field]: condition.insensitive
                  ? { in: chunk, mode: 'insensitive' }
                  : { in: chunk },
              },
              select,
            })
            for (const row of rows) {
              const rowKey = String(row[keyField])
              if (seenRowKeys.has(rowKey)) continue
              seenRowKeys.add(rowKey)
              existingRows.get(delegate)?.push(row)
              if (typeof row[keyField] === 'string') {
                // Canonical NFC, matching clean artifact ids: a
                // fetched pre-existing row spelled NFD still
                // collides with / blocks the NFC artifact identity.
                existingIds.get(delegate)?.add((row[keyField] as string).normalize('NFC'))
              }
            }
          }
        }
      }
      for (const delegate of JSON_BACKUP_DELEGATES) {
        await fetchExisting(delegate)
      }

      const existingUniqueKeys = new Map<string, Set<string>>()
      for (const delegate of JSON_BACKUP_DELEGATES) {
        const keys = new Set<string>()
        for (const row of existingRows.get(delegate) ?? []) {
          for (const constraint of JSON_BACKUP_UNIQUE_CONSTRAINTS[delegate] ?? []) {
            const key = uniqueTupleKey(delegate, constraint, row)
            if (key) keys.add(key)
          }
        }
        existingUniqueKeys.set(delegate, keys)
      }
      const existingUserIds = existingIds.get('user') as Set<string>

      for (const delegate of JSON_BACKUP_RESTORE_ORDER) {
        const rows = sanitized.data[delegate] ?? []
        const table = tx[delegate] as JsonBackupRestoreDelegate
        const foreignKeys = JSON_BACKUP_FOREIGN_KEYS[delegate] ?? {}
        const selfField = Object.entries(foreignKeys).find(([, parent]) => parent === delegate)?.[0]
        // Duplicate tracking covers EVERY row encountered, not only
        // queued candidates: a blocked/invalid first row must never be
        // resurrected by a clean second row carrying the same id (or
        // the same unique identity — slug/email/username/pair), in any
        // order. Invalid rows dropped by the sanitizer seed id AND
        // unique keys order-aware via applyInvalidBefore below.
        const seenArtifactIds = new Set<string>()
        // Case-variant ids claim each other (impersonation spelling),
        // even though stored ids and DB indexes are case-sensitive.
        const seenArtifactIdClaims = new Set<string>()
        const existingIdClaims = new Set(
          [...(existingIds.get(delegate) ?? [])].map((v) => v.toLowerCase().normalize('NFC')),
        )
        const seenArtifactUniqueKeys = new Set<string>()
        const candidates: Array<Record<string, unknown>> = []
        const invalidQueue = [...(pendingInvalid.get(delegate) ?? [])].sort(
          (a, b) => (a.rowIndex ?? 0) - (b.rowIndex ?? 0),
        )
        let invalidCursor = 0
        const applyInvalidBefore = (rowIndex: number): void => {
          while (
            invalidCursor < invalidQueue.length &&
            (invalidQueue[invalidCursor].rowIndex ?? 0) < rowIndex
          ) {
            const invalid = invalidQueue[invalidCursor]
            invalidCursor += 1
            const seedId =
              invalid.seedId ??
              (invalid.key !== '(missing id)'
                ? normalizeClaimString(invalid.key) || undefined
                : undefined)
            if (seedId) {
              seenArtifactIds.add(seedId)
              seenArtifactIdClaims.add(seedId.toLowerCase().normalize('NFC'))
              blocked.get(delegate)?.add(seedId)
            }
            for (const key of invalid.uniqueKeys ?? []) seenArtifactUniqueKeys.add(key)
          }
        }

        const skipRow = (
          id: string,
          reason: JsonBackupRestoreSkip['reason'],
          detail?: string,
        ): void => {
          skipped.push({ table: delegate, key: id, reason, ...(detail ? { detail } : {}) })
          blocked.get(delegate)?.add(id)
        }

        for (let rowPos = 0; rowPos < rows.length; rowPos += 1) {
          const row = rows[rowPos]
          applyInvalidBefore(cleanRowIndexes[delegate]?.[rowPos] ?? rowPos)
          const id = row.id as string
          // Seed this row's unique keys BEFORE any outcome branch:
          // duplicate-id, id-collision, unique-conflict, dependency-
          // blocked, and inserted rows all claim their uniques, so a
          // later clean row can never resurrect the identity through
          // a different id. Conflict is judged against state from
          // strictly earlier rows (order-aware, first claim wins).
          const rowUniqueKeys: string[] = []
          let uniqueConflict: string | null = null
          for (const constraint of JSON_BACKUP_UNIQUE_CONSTRAINTS[delegate] ?? []) {
            const key = uniqueTupleKey(delegate, constraint, row)
            if (!key) continue
            rowUniqueKeys.push(key)
            if (!uniqueConflict && existingUniqueKeys.get(delegate)?.has(key)) {
              uniqueConflict = `${constraint.join('+')} already exists in target database`
            } else if (!uniqueConflict && seenArtifactUniqueKeys.has(key)) {
              uniqueConflict = `${constraint.join('+')} duplicated within artifact`
            }
          }
          for (const key of rowUniqueKeys) seenArtifactUniqueKeys.add(key)
          if (
            seenArtifactIds.has(id) ||
            seenArtifactIdClaims.has(id.toLowerCase().normalize('NFC'))
          ) {
            skipped.push({
              table: delegate,
              key: id,
              reason: 'duplicate-in-artifact',
              detail: 'id already encountered in artifact; duplicate identities never restore',
            })
            blocked.get(delegate)?.add(id)
            continue
          }
          seenArtifactIds.add(id)
          seenArtifactIdClaims.add(id.toLowerCase().normalize('NFC'))
          if (
            existingIds.get(delegate)?.has(id) ||
            existingIdClaims.has(id.toLowerCase().normalize('NFC'))
          ) {
            skipRow(id, 'id-collision', 'id already exists in target database')
            continue
          }
          if (uniqueConflict) {
            if (delegate === 'user' && uniqueConflict.startsWith('email')) {
              skipRow(id, 'email-collision', uniqueConflict)
            } else if (delegate === 'user' && uniqueConflict.startsWith('username')) {
              skipRow(id, 'username-collision', uniqueConflict)
            } else if (uniqueConflict.includes('duplicated within artifact')) {
              skipped.push({
                table: delegate,
                key: id,
                reason: 'duplicate-in-artifact',
                detail: uniqueConflict,
              })
              blocked.get(delegate)?.add(id)
            } else {
              skipRow(id, 'unique-collision', uniqueConflict)
            }
            continue
          }

          const insertRow: Record<string, unknown> = { ...row }
          // Privilege-adjacent state is reset/stripped before any
          // dependency decision, so stripped actor/reviewer references
          // neither restore nor block the content row itself.
          for (const field of JSON_BACKUP_RESTORE_STRIPPED_FIELDS[delegate] ?? []) {
            if (field in insertRow) insertRow[field] = null
          }
          for (const [field, value] of Object.entries(
            JSON_BACKUP_RESTORE_FIELD_RESETS[delegate] ?? {},
          )) {
            insertRow[field] = value
          }

          let skipReason: JsonBackupRestoreSkip['reason'] | null = null
          let skipDetail: string | undefined
          for (const [field, parent] of Object.entries(foreignKeys)) {
            if (field === selfField) continue // resolved in the self-reference pass
            const value = insertRow[field]
            if (value === null || value === undefined) continue
            const parentId = value as string
            const optional = JSON_BACKUP_OPTIONAL_FOREIGN_KEYS.has(`${delegate}.${field}`)
            if (parent === 'user') {
              if (insertedIds.get('user')?.has(parentId)) continue
              if (blocked.get('user')?.has(parentId) || artifactIds.get('user')?.has(parentId)) {
                skipReason = 'blocked-identity'
                skipDetail = `${field} references artifact user '${parentId}' that was not inserted`
              } else if (existingUserIds.has(parentId)) {
                skipReason = 'untrusted-identity-reference'
                skipDetail = `${field} references pre-existing user '${parentId}' not restored by this artifact`
              } else if (optional) {
                insertRow[field] = null
              } else {
                skipReason = 'missing-parent'
                skipDetail = `${field} references unknown user '${parentId}'`
              }
              if (skipReason) break
              continue
            }
            if (insertedIds.get(parent)?.has(parentId)) continue
            if (blocked.get(parent)?.has(parentId) || artifactIds.get(parent)?.has(parentId)) {
              skipReason = 'dependency-blocked'
              skipDetail = `${field} references ${parent} '${parentId}' that was not inserted`
              break
            }
            if (existingIds.get(parent)?.has(parentId)) {
              // Ownership policy: pre-existing parents are never valid
              // restore parents. Optional pointers are nulled; required
              // references skip the row. No categorisation/interaction
              // exception remains.
              if (optional) {
                insertRow[field] = null
                continue
              }
              skipReason = 'dependency-blocked'
              skipDetail = `${field} references pre-existing ${parent} '${parentId}'; restored records may only attach to parents inserted by this restore`
              break
            }
            if (optional) {
              insertRow[field] = null
            } else {
              skipReason = 'missing-parent'
              skipDetail = `${field} references unknown ${parent} '${parentId}'`
              break
            }
          }
          if (skipReason) {
            skipRow(id, skipReason, skipDetail)
            continue
          }
          // Composite (cross-parent) consistency: an inserted parent is
          // not enough — it must belong to the same aggregate. A mod's
          // category must belong to the mod's game; a file's version to
          // the file's mod; a download's file/link to the download's
          // mod; a report's target comment to its target mod.
          const owned = (parent: string, parentId: unknown) =>
            typeof parentId === 'string' ? ownership.get(parent)?.get(parentId) : undefined
          if (delegate === 'mod' && insertRow.categoryId) {
            const category = owned('category', insertRow.categoryId)
            if (!category || category.gameId !== insertRow.gameId) insertRow.categoryId = null
          }
          if (delegate === 'modFile' && insertRow.versionId) {
            const version = owned('modVersion', insertRow.versionId)
            if (!version || version.modId !== insertRow.modId) insertRow.versionId = null
          }
          if (delegate === 'downloadClick') {
            if (insertRow.fileId) {
              const file = owned('modFile', insertRow.fileId)
              if (!file || file.modId !== insertRow.modId) insertRow.fileId = null
            }
            if (insertRow.linkId) {
              const link = owned('modFileLink', insertRow.linkId)
              const linkFile = link ? owned('modFile', link.fileId) : undefined
              if (!link || !linkFile || linkFile.modId !== insertRow.modId) {
                insertRow.linkId = null
              }
            }
          }
          if (delegate === 'uploadAsset' && insertRow.modId) {
            const mod = owned('mod', insertRow.modId)
            if (!mod || mod.authorId !== insertRow.userId) insertRow.modId = null
          }
          if (delegate === 'report') {
            // Exactly one target, matching targetType; a team target has
            // no column, so it cannot carry a mod/comment/user pointer.
            const targets = [
              ['mod', insertRow.targetModId],
              ['comment', insertRow.targetCommentId],
              ['user', insertRow.targetUserId],
            ].filter(([, v]) => v !== null && v !== undefined)
            if (targets.length !== 1 || targets[0][0] !== insertRow.targetType) {
              skipRow(
                id,
                'dependency-blocked',
                'report must have exactly one target matching targetType',
              )
              continue
            }
          }
          if (delegate === 'report' && insertRow.targetCommentId) {
            const comment = owned('modComment', insertRow.targetCommentId)
            if (!comment || (insertRow.targetModId && comment.modId !== insertRow.targetModId)) {
              insertRow.targetCommentId = null
            }
          }
          // Convert JSON string forms back to Prisma types.
          for (const [field, value] of Object.entries(insertRow)) {
            const type = JSON_BACKUP_FIELD_TYPES[delegate][field]
            if (value === null || value === undefined) continue
            if (type === 'd' && typeof value === 'string') insertRow[field] = new Date(value)
            if (type === 'g' && typeof value === 'string') insertRow[field] = BigInt(value)
          }
          candidates.push(insertRow)
        }
        applyInvalidBefore(Number.POSITIVE_INFINITY)

        // Self-references (mod.previousVersionId, modFile.parentId,
        // modComment.parentId): a parent in this batch must itself be a
        // surviving candidate; insertion below is level-by-level so a
        // child is only attempted after its parent is verified
        // inserted by this restore. A blocked artifact parent blocks
        // the child; a pre-existing/unknown parent is nulled (all
        // self fields optional).
        let ordered = candidates
        if (selfField) {
          let survivors = [...candidates]
          let changed = true
          while (changed) {
            changed = false
            const survivorIds = new Set(survivors.map((row) => row.id as string))
            survivors = survivors.filter((row) => {
              const parentId = row[selfField]
              if (typeof parentId !== 'string') return true
              if (survivorIds.has(parentId)) return true
              if (
                blocked.get(delegate)?.has(parentId) ||
                artifactIds.get(delegate)?.has(parentId)
              ) {
                skipRow(
                  row.id as string,
                  'dependency-blocked',
                  `${selfField} references ${delegate} '${parentId}' that was not inserted`,
                )
                changed = true
                return false
              }
              // Pre-existing or unknown self-parent: nulled, never kept.
              // A restored record never attaches to a pre-existing row.
              row[selfField] = null
              return true
            })
          }
          // Cross-aggregate self-parents are nulled: a comment's parent
          // must be on the same mod, a file's parent in the same mod, a
          // mod's previous version for the same game and author.
          const survivorById = new Map(survivors.map((row) => [row.id as string, row]))
          for (const row of survivors) {
            const parentId = row[selfField]
            if (typeof parentId !== 'string') continue
            if (parentId === row.id) {
              row[selfField] = null
              continue
            }
            const parent = survivorById.get(parentId)
            if (!parent) continue
            const sameAggregate =
              delegate === 'mod'
                ? parent.gameId === row.gameId && parent.authorId === row.authorId
                : parent.modId === row.modId
            if (!sameAggregate) row[selfField] = null
          }
          ordered = survivors
        }

        // Level-by-level insertion. A row is ready only when its
        // self-reference parent (if any) is already positively
        // verified as inserted by THIS restore (createManyAndReturn
        // returned it in an earlier level). Parent and child therefore
        // never share a statement: a concurrent same-ID parent insert
        // or a database-skipped parent (unique conflict) cannot be
        // adopted by the child and cannot FK-fail the transaction —
        // the child blocks as dependency-blocked instead. Cycles
        // never become ready and block the same way.
        let verifiedCount = 0
        // Column-aware chunking: PostgreSQL allows 65,535 bind
        // parameters per statement; chunk so rows x fields stays
        // under 30,000 parameters (mod, ~86 fields -> 348 rows).
        const fieldCount = Math.max(1, JSON_BACKUP_FIELD_ALLOWLIST[delegate].length)
        const chunkSize = Math.max(1, Math.min(1000, Math.floor(30_000 / fieldCount)))
        let remaining = [...ordered]
        while (remaining.length > 0) {
          const ready = remaining.filter((row) => {
            if (!selfField) return true
            const parentId = row[selfField]
            return (
              typeof parentId !== 'string' || (insertedIds.get(delegate)?.has(parentId) ?? false)
            )
          })
          if (ready.length === 0) {
            for (const row of remaining) {
              const parentId = selfField ? row[selfField] : null
              skipRow(
                row.id as string,
                'dependency-blocked',
                `${selfField} references ${delegate} '${String(parentId)}' that was not inserted by this restore (blocked, database-skipped, concurrent, or cyclic parent)`,
              )
            }
            break
          }
          const returnedIds = new Set<string>()
          for (let i = 0; i < ready.length; i += chunkSize) {
            const chunk = ready.slice(i, i + chunkSize)
            const returned = await table.createManyAndReturn({
              data: chunk,
              skipDuplicates: true,
              select: { id: true },
            })
            for (const row of returned) {
              if (typeof row.id === 'string') returnedIds.add(row.id)
            }
          }
          for (const row of ready) {
            const id = row.id as string
            if (returnedIds.has(id) && !existingIds.get(delegate)?.has(id)) {
              insertedIds.get(delegate)?.add(id)
              ownership.get(delegate)?.set(id, row)
              verifiedCount += 1
            } else {
              skipRow(id, 'database-duplicate', 'row was skipped by the database on insert')
            }
          }
          const readySet = new Set(ready)
          remaining = remaining.filter((row) => !readySet.has(row))
        }
        inserted[delegate] = verifiedCount
      }

      return {
        inserted,
        skipped,
        blockedIdentities: [...(blocked.get('user') ?? [])].filter(
          (id) => !insertedIds.get('user')?.has(id),
        ),
        referenceOnlyIgnored: { ...sanitized.referenceOnly.tables },
      }
    },
    // Operator-run bulk restore: allow a long single transaction so a
    // large artifact is not rolled back by the interactive default.
    { maxWait: 10_000, timeout: 120_000 },
  )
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

  // Every delegate is queried with an explicit select of exactly its
  // allowlisted fields — never a full-row fetch — so credential or
  // privilege columns are not even read into memory on export, and
  // allowlist/schema drift fails loudly instead of leaking.
  const results = await Promise.all(
    JSON_BACKUP_DELEGATES.map((delegate) => {
      const table = client[delegate]
      if (!table || typeof table.findMany !== 'function') {
        throw new Error(`[backup] JSON fallback: missing Prisma delegate '${delegate}'`)
      }
      const select = Object.fromEntries(
        JSON_BACKUP_FIELD_ALLOWLIST[delegate].map((field) => [field, true]),
      )
      return table.findMany({ select })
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
      if (existsSync(/*turbopackIgnore: true*/ partial))
        unlinkSync(/*turbopackIgnore: true*/ partial)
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
