/**
 * batch7-backup-sensitive-data.test.ts — Batch 7 Scope A
 *
 * JSON backup fallback must never export credential material:
 * sessions (raw ledger tokens), API keys (legacy raw `key` + `keyHash`),
 * password-reset / email-verification token hashes, OAuth account linkage,
 * team-invitation token hashes, Telegram bot tokens, or sensitive fields
 * nested inside otherwise-safe rows. Legacy (pre-fix) payloads must be
 * sanitizable before a manual restore so credentials cannot be reintroduced.
 */
import { execFile } from 'child_process'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { gunzipSync } from 'zlib'
import { db } from '@/lib/db'

jest.mock('child_process', () => ({
  execFile: jest.fn(),
}))

jest.mock('@/lib/db', () => {
  const delegates: Record<string, { findMany: jest.Mock }> = {}
  const names = [
    'user',
    'creatorRequest',
    'oAuthAccount',
    'apiKey',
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
    'userAction',
    'tierRule',
    'tierHistory',
    'specialRole',
    'news',
    'newsView',
    'newsClick',
    'modComment',
    'modRequest',
    'auditLog',
    'siteSetting',
    'homepageAd',
    'adClick',
    'notification',
    'notificationPreference',
    'notificationLog',
    'notificationJob',
    'notificationTemplate',
    'ipBan',
    'userTrustScore',
    'report',
    'reportFraudSignal',
    'reportStatusHistory',
    'bookmark',
    'commentLike',
    'section',
    'downloadClick',
    'modView',
    'commentSectionClick',
    'scheduledJob',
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
    'session',
    'uploadAsset',
    'quotaPolicy',
    'quotaOverride',
    'uploadUsageDaily',
    'creatorStorage',
    'passwordResetToken',
    'emailVerificationToken',
    'teamInvitation',
    'socialTelegramBot',
    'telegramDestination',
    'staffPageAccess',
  ]
  for (const n of names) delegates[n] = { findMany: jest.fn().mockResolvedValue([]) }
  return { db: delegates }
})

const mockExecFile = execFile as unknown as jest.Mock
const delegates = db as unknown as Record<string, { findMany: jest.Mock }>

const SECRETS = {
  sessionToken: 'RAW-SESSION-TOKEN-aaaa1111',
  apiKeyRaw: 'sk_live_RAWAPIKEYbbbb2222',
  apiKeyHash: 'APIKEYHASHcccc3333',
  resetHash: 'RESETHASHdddd4444',
  oauthId: 'OAUTH-PROVIDER-ID-eeee5555',
  userPassword: 'USER-PASSWORD-HASH-ffff6666',
  totp: 'TOTP-SECRET-gggg7777',
  storageKey: 'FREEIMAGE-DELETE-HASH-hhhh8888',
  nestedToken: 'NESTED-ACCESS-TOKEN-iiii9999',
  settingSecret: 'SETTING-SECRET-VALUE-jjjj0000',
}

let backupDir: string
const origEnv = { ...process.env }

beforeAll(() => {
  backupDir = mkdtempSync(join(tmpdir(), 'batch7-backup-'))
  process.env.BACKUP_DIR = backupDir
  process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/db'
  delete process.env.DIRECT_URL
})

afterAll(() => {
  process.env = origEnv
  rmSync(backupDir, { recursive: true, force: true })
})

beforeEach(() => {
  jest.clearAllMocks()
  for (const d of Object.values(delegates)) d.findMany.mockResolvedValue([])
  // pg_dump fails -> JSON fallback path
  const err = Object.assign(new Error('pg_dump: error: connection refused'), {
    code: 1,
    stderr: 'pg_dump: error: connection refused',
  })
  mockExecFile.mockImplementation(
    (_f: string, _a: string[], _o: unknown, cb: (e: unknown, out: string, e2: string) => void) =>
      cb(err, '', 'pg_dump: error: connection refused'),
  )
  jest.spyOn(console, 'warn').mockImplementation(() => {
    // silence expected fallback warnings
  })
  jest.spyOn(console, 'error').mockImplementation(() => {
    // silence expected fallback errors
  })
})

afterEach(() => {
  jest.restoreAllMocks()
})

function poisonDelegates() {
  delegates.session.findMany.mockResolvedValue([
    { id: 's1', token: SECRETS.sessionToken, userId: 'u1' },
  ])
  delegates.apiKey.findMany.mockResolvedValue([
    { id: 'k1', key: SECRETS.apiKeyRaw, keyHash: SECRETS.apiKeyHash, userId: 'u1' },
  ])
  delegates.passwordResetToken.findMany.mockResolvedValue([
    { id: 'p1', tokenHash: SECRETS.resetHash, userId: 'u1' },
  ])
  delegates.oAuthAccount.findMany.mockResolvedValue([
    { id: 'o1', provider: 'google', providerAccountId: SECRETS.oauthId, userId: 'u1' },
  ])
  // Even if a delegate returns credential fields (schema drift / select
  // regression), the serializer must scrub them.
  delegates.user.findMany.mockResolvedValue([
    {
      id: 'u1',
      username: 'alice',
      email: 'alice@example.com',
      role: 'member',
      password: SECRETS.userPassword,
      totpSecret: SECRETS.totp,
      securityKey: 'SECURITY-KEY-kkkk',
      recoveryCodes: 'RECOVERY-llll',
      supabaseId: 'SUPABASE-ID-mmmm',
      tokenVersion: 3,
    },
  ])
  delegates.modFileLink.findMany.mockResolvedValue([
    { id: 'f1', url: 'https://example.com/f.zip', storageKey: SECRETS.storageKey },
  ])
  delegates.notification.findMany.mockResolvedValue([
    { id: 'n1', title: 'hi', data: { accessToken: SECRETS.nestedToken, modId: 'm1' } },
  ])
  delegates.siteSetting.findMany.mockResolvedValue([
    { id: 'ss1', key: 'site_name', value: 'Games Arabic' },
    { id: 'ss2', key: 'telegram_bot_token', value: SECRETS.settingSecret },
  ])
}

describe('JSON backup safe-export policy (Batch 7 Scope A)', () => {
  it('excluded delegates are not in the export list and are named in policy', async () => {
    const { JSON_BACKUP_DELEGATES, JSON_BACKUP_EXCLUDED_DELEGATES } = await import('@/lib/backup')
    for (const excluded of [
      'session',
      'apiKey',
      'passwordResetToken',
      'emailVerificationToken',
      'oAuthAccount',
      'teamInvitation',
      'socialTelegramBot',
      'telegramDestination',
      'staffPageAccess',
    ]) {
      expect(JSON_BACKUP_DELEGATES).not.toContain(excluded)
      expect(JSON_BACKUP_EXCLUDED_DELEGATES).toContain(excluded)
    }
  })

  it('JSON fallback artifact contains no credential material', async () => {
    poisonDelegates()
    const { createDatabaseBackup } = await import('@/lib/backup')
    const result = await createDatabaseBackup()
    expect(result.status).toBe('partial')
    expect(result.path).toBeTruthy()

    const json = gunzipSync(readFileSync(result.path as string)).toString('utf-8')
    for (const secret of Object.values(SECRETS)) {
      expect(json).not.toContain(secret)
    }
    expect(json).not.toContain('SECURITY-KEY-kkkk')
    expect(json).not.toContain('SUPABASE-ID-mmmm')

    const payload = JSON.parse(json)
    for (const table of ['session', 'apiKey', 'passwordResetToken', 'oAuthAccount']) {
      expect(payload.data[table]).toBeUndefined()
      expect(payload.tables[table]).toBeUndefined()
    }
    // Non-sensitive content still exported.
    expect(payload.data.user[0].username).toBe('alice')
    expect(payload.data.modFileLink[0].url).toBe('https://example.com/f.zip')
    expect(payload.data.notification[0].data.modId).toBe('m1')
    expect(payload.data.siteSetting).toContainEqual(
      expect.objectContaining({ key: 'site_name', value: 'Games Arabic' }),
    )
    // Policy is self-describing in the artifact.
    expect(payload.exportPolicy.excludedTables).toContain('session')
    expect(payload.exportPolicy.excludedTables).toContain('apiKey')
    // Sensitive delegates were never even queried.
    expect(delegates.session.findMany).not.toHaveBeenCalled()
    expect(delegates.apiKey.findMany).not.toHaveBeenCalled()
    expect(delegates.passwordResetToken.findMany).not.toHaveBeenCalled()
    expect(delegates.oAuthAccount.findMany).not.toHaveBeenCalled()
  })

  it('sanitizeJsonBackupPayload strips credentials from a legacy payload', async () => {
    const { sanitizeJsonBackupPayload } = await import('@/lib/backup')
    const legacy = {
      version: '1.0',
      partial: true,
      tables: { user: 1, session: 1, apiKey: 1, mod: 1 },
      data: {
        user: [{ id: 'u1', username: 'alice', password: SECRETS.userPassword }],
        session: [{ id: 's1', token: SECRETS.sessionToken }],
        apiKey: [{ id: 'k1', key: SECRETS.apiKeyRaw, keyHash: SECRETS.apiKeyHash }],
        passwordResetToken: [{ id: 'p1', tokenHash: SECRETS.resetHash }],
        oAuthAccount: [{ id: 'o1', providerAccountId: SECRETS.oauthId }],
        mod: [{ id: 'm1', title: 'Mod', data: { refreshToken: SECRETS.nestedToken } }],
      },
    }
    const clean = sanitizeJsonBackupPayload(legacy)
    const serialized = JSON.stringify(clean)
    for (const secret of Object.values(SECRETS)) {
      expect(serialized).not.toContain(secret)
    }
    expect(clean.data.session).toBeUndefined()
    expect(clean.data.apiKey).toBeUndefined()
    expect(clean.data.passwordResetToken).toBeUndefined()
    expect(clean.data.oAuthAccount).toBeUndefined()
    expect(clean.data.user[0].username).toBe('alice')
    expect(clean.data.mod[0].title).toBe('Mod')
    expect(clean.tables.session).toBeUndefined()
    expect(clean.tables.user).toBe(1)
    // Input is not mutated.
    expect(legacy.data.session).toHaveLength(1)
  })
})
