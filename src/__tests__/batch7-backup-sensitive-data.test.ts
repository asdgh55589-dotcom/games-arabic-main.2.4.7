/**
 * batch7-backup-sensitive-data.test.ts — Batch 7 Scope A
 *
 * JSON backup fallback must never export credential material:
 * sessions (raw ledger tokens), API keys (legacy raw `key` + `keyHash`),
 * password-reset / email-verification token hashes, OAuth account linkage,
 * team-invitation token hashes, Telegram bot tokens, or sensitive fields
 * nested inside otherwise-safe rows. Export uses one explicit
 * allowlist; restore-eligible data is a strictly smaller subset —
 * operational configuration is reference-only, never restorable
 * (Option A). Unknown/renamed/snake_case structures and
 * privilege fields must never survive, and artifacts remain
 * confidential because allowlisted rows can contain sensitive PII.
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
  apiKeyRaw: 'RAW-API-KEY-bbbb2222',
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
      role: 'owner',
      specialRoles: 'reviewer,team_lead',
      tier: 5,
      banStatus: 'active',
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
    // Innocuous-looking unknown key: still not allowlisted, still dropped.
    { id: 'ss3', key: 'homepage_banner', value: SECRETS.settingSecret },
  ])
}

describe('JSON backup allowlist policy (Batch 7 Scope A)', () => {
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
      'auditLog',
      'ipBan',
      'scheduledJob',
      'notificationJob',
      'quotaOverride',
      'userTrustScore',
      'userAction',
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
    // Privilege never leaves in an artifact either.
    expect(payload.data.user[0].role).toBeUndefined()
    expect(payload.data.user[0].specialRoles).toBeUndefined()
    expect(payload.data.user[0].tier).toBeUndefined()
    expect(payload.data.modFileLink[0].url).toBe('https://example.com/f.zip')
    // Free-form Json columns are not allowlisted at all.
    expect(payload.data.notification[0].data).toBeUndefined()
    expect(payload.data.notification[0].title).toBe('hi')
    // SiteSetting is operational configuration: reference-only (Option A),
    // never in restore-eligible data.
    expect(payload.data.siteSetting).toBeUndefined()
    expect(payload.referenceOnly.nonRestorable).toBe(true)
    expect(payload.referenceOnly.data.siteSetting).toContainEqual(
      expect.objectContaining({ key: 'site_name', value: 'Games Arabic' }),
    )
    expect(payload.exportPolicy.operationalConfigRestorable).toBe(false)
    expect(payload.exportPolicy.referenceOnlyTables).toContain('siteSetting')
    expect(payload.exportPolicy.restorableTables).not.toContain('siteSetting')
    // Policy is self-describing in the artifact, and honest about PII:
    // allowlisted rows still carry emails etc., so it is confidential.
    expect(payload.exportPolicy.mode).toBe('allowlist')
    expect(payload.exportPolicy.confidential).toBe(true)
    expect(payload.exportPolicy.privilegeFieldsStripped).toBe(true)
    expect(payload.exportPolicy.excludedTables).toContain('session')
    expect(payload.exportPolicy.excludedTables).toContain('apiKey')
    expect(payload.caveat).toMatch(/CONFIDENTIAL/)
    expect(payload.caveat).toMatch(/sensitive PII/)
    expect(json).not.toMatch(/credential-free|safe to share/i)
    // Unknown SiteSetting keys dropped even when innocuous-looking.
    expect(payload.referenceOnly.data.siteSetting).toHaveLength(1)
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
        user: [
          {
            id: 'u1',
            username: 'alice',
            email: 'alice@example.com',
            password: SECRETS.userPassword,
          },
        ],
        session: [{ id: 's1', token: SECRETS.sessionToken }],
        apiKey: [{ id: 'k1', key: SECRETS.apiKeyRaw, keyHash: SECRETS.apiKeyHash }],
        passwordResetToken: [{ id: 'p1', tokenHash: SECRETS.resetHash }],
        oAuthAccount: [{ id: 'o1', providerAccountId: SECRETS.oauthId }],
        mod: [
          {
            id: 'm1',
            slug: 'mod',
            name: 'Mod',
            summary: 's',
            description: 'd',
            authorId: 'u1',
            gameId: 'g1',
            thumbnailUrl: 'https://example.com/t.png',
            imageUrl: 'https://example.com/i.png',
            galleryUrls: '[]',
            version: '1',
            fileSize: '1',
            fileFormat: 'zip',
            tags: '',
            data: { refreshToken: SECRETS.nestedToken },
          },
        ],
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
    expect(clean.data.mod[0].name).toBe('Mod')
    expect(clean.tables.session).toBeUndefined()
    expect(clean.tables.user).toBe(1)
    // Input is not mutated.
    expect(legacy.data.session).toHaveLength(1)
  })
  it('allowlist is complete and contains no credential/Json/privilege fields', async () => {
    const {
      JSON_BACKUP_DELEGATES,
      JSON_BACKUP_EXCLUDED_DELEGATES,
      JSON_BACKUP_FIELD_ALLOWLIST,
      JSON_BACKUP_SITE_SETTING_KEYS,
    } = await import('@/lib/backup')
    for (const delegate of JSON_BACKUP_DELEGATES) {
      expect(JSON_BACKUP_FIELD_ALLOWLIST[delegate].length).toBeGreaterThan(0)
      expect(JSON_BACKUP_EXCLUDED_DELEGATES).not.toContain(delegate)
    }
    expect(JSON_BACKUP_FIELD_ALLOWLIST.user).toEqual(['id', 'username', 'email', 'joinedAt'])
    const allFields = Object.values(JSON_BACKUP_FIELD_ALLOWLIST).flat()
    for (const banned of [
      'password',
      'supabaseId',
      'securityKey',
      'totpSecret',
      'webauthnCredentials',
      'recoveryCodes',
      'tokenVersion',
      'specialRoles',
      'storageKey',
      'ipHash',
      'data',
      'typePreferences',
      'variables',
      'payload',
      'filters',
      'requirement',
      'evidenceUrls',
      'snapshot',
    ]) {
      expect(allFields).not.toContain(banned)
    }
    expect(JSON_BACKUP_FIELD_ALLOWLIST.teamMembership).not.toContain('role')
    expect(JSON_BACKUP_FIELD_ALLOWLIST.creatorRequest).not.toContain('status')
    expect(JSON_BACKUP_FIELD_ALLOWLIST.team).not.toContain('ownerId')
    expect(JSON_BACKUP_SITE_SETTING_KEYS).toContain('site_name')
    expect(JSON_BACKUP_SITE_SETTING_KEYS).not.toContain('telegram_bot_token')
  })

  it('adversarial payload: renamed/snake_case/unknown structures cannot survive', async () => {
    const { sanitizeJsonBackupPayload } = await import('@/lib/backup')
    const tampered = {
      version: '1.0',
      partial: false,
      // Unknown top-level structures, including a bare credential table.
      session: [{ id: 's1', token: SECRETS.sessionToken }],
      credentials: { apiKey: SECRETS.apiKeyRaw },
      exportPolicy: { mode: 'trust-me', confidential: false },
      tables: { session: 1, api_keys: 1, user: 99 },
      data: {
        // Renamed / snake_case / pluralised credential tables.
        sessions: [{ id: 's2', token: SECRETS.sessionToken }],
        api_keys: [{ id: 'k1', key: SECRETS.apiKeyRaw, key_hash: SECRETS.apiKeyHash }],
        oauth_accounts: [{ id: 'o1', provider_account_id: SECRETS.oauthId }],
        password_reset_tokens: [{ id: 'p1', token_hash: SECRETS.resetHash }],
        credentialVault: [{ id: 'v1', value: SECRETS.totp }],
        // Approved table, unapproved fields in every spelling.
        user: [
          {
            id: 'u1',
            username: 'alice',
            email: 'alice@example.com',
            joinedAt: '2026-01-01T00:00:00.000Z',
            role: 'owner',
            special_roles: 'reviewer',
            supabase_id: 'SUPABASE-ID-mmmm',
            password_hash: SECRETS.userPassword,
            nested: { access_token: SECRETS.nestedToken },
          },
        ],
        mod: [
          {
            id: 'm1',
            title: 'not-a-field',
            name: 'Mod',
            // Nested object under an approved scalar field.
            description: { refresh_token: SECRETS.nestedToken },
            // Array of objects under an approved field.
            galleryUrls: [{ url: 'x', token: SECRETS.nestedToken }],
            unknown_field: SECRETS.apiKeyRaw,
          },
          'not-a-row',
          null,
          [{ token: SECRETS.sessionToken }],
        ],
        notification: [{ id: 'n1', title: 'hi', data: { accessToken: SECRETS.nestedToken } }],
        siteSetting: [
          { id: 'ss1', key: 'site_name', value: 'Games Arabic' },
          { id: 'ss2', key: 'telegram_bot_token', value: SECRETS.settingSecret },
          { id: 'ss3', key: 'innocuous_flag', value: SECRETS.settingSecret },
          { id: 'ss4', key: 'siteName', value: SECRETS.settingSecret },
        ],
      },
    }
    const clean = sanitizeJsonBackupPayload(tampered)
    const serialized = JSON.stringify(clean)
    for (const secret of Object.values(SECRETS)) {
      expect(serialized).not.toContain(secret)
    }
    expect(serialized).not.toContain('SUPABASE-ID-mmmm')
    expect(Object.keys(clean).sort()).toEqual(
      [
        'caveat',
        'data',
        'exportPolicy',
        'legacyAliases',
        'partial',
        'referenceOnly',
        'tables',
        'version',
      ].sort(),
    )
    expect(clean.partial).toBe(true)
    expect(clean.exportPolicy.mode).toBe('allowlist')
    expect(clean.exportPolicy.confidential).toBe(true)
    for (const table of ['session', 'sessions', 'api_keys', 'oauth_accounts', 'credentialVault']) {
      expect(clean.data[table]).toBeUndefined()
      expect(clean.tables[table]).toBeUndefined()
    }
    expect(clean.data.user).toEqual([
      {
        id: 'u1',
        username: 'alice',
        email: 'alice@example.com',
        joinedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    // Rows with nested objects under approved scalar fields (and
    // missing required fields) are invalid as a whole and dropped,
    // never field-trimmed into a partial row.
    expect(clean.data.mod).toEqual([])
    expect(clean.data.notification).toEqual([])
    expect(clean.data.siteSetting).toBeUndefined()
    expect(clean.referenceOnly.data.siteSetting).toEqual([
      { id: 'ss1', key: 'site_name', value: 'Games Arabic' },
    ])
    expect(clean.tables.user).toBe(1)
    expect(clean.tables.mod).toBe(0)
  })

  it('tampered artifact cannot create/promote owner or admin, or alter privilege state', async () => {
    const { sanitizeJsonBackupPayload } = await import('@/lib/backup')
    const tampered = {
      version: '1.2',
      data: {
        user: [
          { id: 'attacker', username: 'attacker', email: 'attacker@example.com', role: 'owner' },
          {
            id: 'attacker2',
            username: 'attacker2',
            email: 'a2@example.com',
            role: 'admin',
            specialRoles: 'reviewer,team_lead',
            tier: 5,
            banStatus: 'active',
            emailVerified: true,
            supabaseId: 'SUPABASE-ID-mmmm',
          },
        ],
        team: [{ id: 't1', slug: 'team', name: 'Team', ownerId: 'attacker' }],
        teamMembership: [
          {
            id: 'tm1',
            teamId: 't1',
            userId: 'attacker',
            name: 'A',
            role: 'owner',
            status: 'active',
          },
        ],
        creatorRequest: [{ id: 'cr1', userId: 'attacker', status: 'approved', reviewedBy: 'x' }],
        mod: [
          {
            id: 'm1',
            slug: 'mod',
            name: 'Mod',
            summary: 's',
            description: 'd',
            authorId: 'attacker',
            gameId: 'g1',
            thumbnailUrl: 'https://example.com/t.png',
            imageUrl: 'https://example.com/i.png',
            galleryUrls: '[]',
            version: '1',
            fileSize: '1',
            fileFormat: 'zip',
            tags: '',
            scheduledPost: true,
            socialPostId: 'sp1',
          },
        ],
        staffPageAccess: [{ id: 'spa1', userId: 'attacker', pageKey: 'backup' }],
        quotaOverride: [{ id: 'q1', userId: 'attacker', uploadsPerDay: 99999 }],
        ipBan: [{ id: 'b1', ipAddress: '203.0.113.1' }],
        scheduledJob: [{ id: 'j1', type: 'backup', payload: { token: SECRETS.sessionToken } }],
      },
    }
    const clean = sanitizeJsonBackupPayload(tampered)
    // Identity rows survive (content restore), privilege does not: with
    // no role field, the insert-only restore creates members by schema
    // default, and colliding rows are skipped — never upserted or
    // email-matched onto an existing trusted Owner (restore behavior is
    // proven in batch7-backup-restore.test.ts).
    expect(clean.data.user).toHaveLength(2)
    for (const row of clean.data.user) {
      expect(row.role).toBeUndefined()
      expect(row.specialRoles).toBeUndefined()
      expect(row.tier).toBeUndefined()
      expect(row.banStatus).toBeUndefined()
      expect(row.emailVerified).toBeUndefined()
      expect(row.supabaseId).toBeUndefined()
    }
    expect(clean.data.team[0].ownerId).toBeUndefined()
    expect(clean.data.teamMembership[0].role).toBeUndefined()
    expect(clean.data.teamMembership[0].status).toBeUndefined()
    expect(clean.data.creatorRequest[0].status).toBeUndefined()
    expect(clean.data.mod[0].scheduledPost).toBeUndefined()
    expect(clean.data.mod[0].socialPostId).toBeUndefined()
    for (const table of ['staffPageAccess', 'quotaOverride', 'ipBan', 'scheduledJob']) {
      expect(clean.data[table]).toBeUndefined()
    }
    expect(JSON.stringify(clean)).not.toContain(SECRETS.sessionToken)
  })

  it('malformed payloads sanitize to an empty partial artifact; invalid JSON is rejected', async () => {
    const { sanitizeJsonBackupPayload } = await import('@/lib/backup')
    expect(() => sanitizeJsonBackupPayload('x')).toThrow(/invalid JSON/)
    for (const bad of [null, undefined, 42, [], { data: 'x' }, { data: { user: 'x' } }]) {
      const clean = sanitizeJsonBackupPayload(bad)
      expect(clean.partial).toBe(true)
      expect(clean.data).toEqual({})
      expect(clean.tables).toEqual({})
      expect(clean.exportPolicy.confidential).toBe(true)
    }
  })
})
