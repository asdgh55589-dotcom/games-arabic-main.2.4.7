/**
 * batch7-backup-restore.test.ts — Batch 7 Scope A, Option A
 *
 * Actual restore behavior, not just sanitizer output: restore is
 * insert-only and collision-safe, operational configuration is
 * reference-only and never applied, per-field types are validated,
 * and a failure rolls the whole transaction back.
 */
jest.mock('@/lib/db', () => ({ db: {} }))

import { gzipSync } from 'zlib'
import {
  cloneJsonBackupObjectWithinByteLimit,
  JSON_BACKUP_DELEGATES,
  JSON_BACKUP_EXCLUDED_DELEGATES,
  JSON_BACKUP_FOREIGN_KEYS,
  JSON_BACKUP_REFERENCE_ONLY_DELEGATES,
  JSON_BACKUP_RESTORABLE_DELEGATES,
  JSON_BACKUP_RESTORE_LIMITS,
  JSON_BACKUP_UNIQUE_CONSTRAINTS,
  type JsonBackupRestoreClient,
  restoreJsonBackup,
  sanitizeJsonBackupPayload,
} from '@/lib/backup'

type Row = Record<string, unknown>

/**
 * In-memory Prisma-like client with transactional rollback, where/select
 * filtering (in / insensitive), and real unique-constraint behaviour
 * (primary key + JSON_BACKUP_UNIQUE_CONSTRAINTS, null tuples distinct),
 * so slug/pair collisions behave as PostgreSQL would.
 */
function makeClient(seed: Record<string, Row[]> = {}) {
  const store: Record<string, Row[]> = {}
  const ensure = (name: string) => {
    if (!store[name]) store[name] = []
    return store[name]
  }
  for (const [name, rows] of Object.entries(seed)) ensure(name).push(...rows.map((r) => ({ ...r })))
  const writes: string[] = []
  const matchesWhere = (row: Row, where?: Record<string, unknown>): boolean => {
    if (!where) return true
    return Object.entries(where).every(([field, condition]) => {
      const cond = condition as { in?: unknown[]; mode?: string }
      if (cond && Array.isArray(cond.in)) {
        return cond.in.some((candidate) => {
          const a = row[field] instanceof Date ? (row[field] as Date).toISOString() : row[field]
          const b = candidate instanceof Date ? candidate.toISOString() : candidate
          return cond.mode === 'insensitive'
            ? String(a).toLowerCase() === String(b).toLowerCase()
            : a === b
        })
      }
      return row[field] === condition
    })
  }
  const delegate = (name: string) => ({
    findMany: async (args?: {
      select?: Record<string, boolean>
      where?: Record<string, unknown>
    }) => {
      const rows = ensure(name).filter((r) => matchesWhere(r, args?.where))
      if (!args?.select) return rows.map((r) => ({ ...r }))
      return rows.map((r) =>
        Object.fromEntries(Object.keys(args.select as object).map((k) => [k, r[k]])),
      )
    },
    createManyAndReturn: async ({
      data,
      skipDuplicates,
    }: {
      data: Row[]
      skipDuplicates: boolean
    }) => {
      writes.push(name)
      const rows = ensure(name)
      const inserted: Row[] = []
      for (const row of data) {
        const key = (row.id ?? row.userId) as string
        const constraints =
          JSON_BACKUP_UNIQUE_CONSTRAINTS[name as keyof typeof JSON_BACKUP_UNIQUE_CONSTRAINTS] ?? []
        const duplicate =
          rows.some((r) => (r.id ?? r.userId) === key) ||
          constraints.some((constraint) => {
            if (constraint.some((f) => row[f] === null || row[f] === undefined)) return false
            return rows.some((r) =>
              constraint.every((f) => {
                const a = r[f] instanceof Date ? (r[f] as Date).toISOString() : r[f]
                const b = row[f] instanceof Date ? (row[f] as Date).toISOString() : row[f]
                return name === 'user' && (f === 'email' || f === 'username')
                  ? String(a).toLowerCase() === String(b).toLowerCase()
                  : a === b
              }),
            )
          })
        if (duplicate) {
          if (!skipDuplicates) throw new Error('unique constraint')
          continue
        }
        rows.push({ ...row })
        inserted.push({ id: row.id })
      }
      return inserted
    },
  })
  const client: Record<string, unknown> = {
    $executeRaw: async () => 0,
    $transaction: async (fn: (tx: JsonBackupRestoreClient) => Promise<unknown>) => {
      const snapshot = JSON.parse(JSON.stringify(store)) as Record<string, Row[]>
      try {
        return await fn(client as JsonBackupRestoreClient)
      } catch (err) {
        for (const key of Object.keys(store)) delete store[key]
        Object.assign(store, snapshot)
        throw err
      }
    },
  }
  for (const name of [...JSON_BACKUP_DELEGATES]) client[name] = delegate(name)
  return { client: client as JsonBackupRestoreClient, store, writes }
}

const validMod = (overrides: Row = {}): Row => ({
  id: 'm1',
  slug: 'mod-one',
  name: 'Mod One',
  summary: 'summary',
  description: 'description',
  authorId: 'u1',
  gameId: 'g1',
  thumbnailUrl: 'https://example.com/t.png',
  imageUrl: 'https://example.com/i.png',
  galleryUrls: '[]',
  version: '1.0',
  fileSize: '1 MB',
  fileFormat: 'zip',
  tags: '',
  ...overrides,
})

const OWNER = { id: 'owner1', username: 'owner', email: 'owner@example.com', role: 'owner' }

describe('JSON backup restore — Option A', () => {
  it('classification is complete: restorable + reference-only + excluded = all delegates, disjoint', () => {
    const restorable = new Set<string>(JSON_BACKUP_RESTORABLE_DELEGATES)
    const reference = new Set<string>(JSON_BACKUP_REFERENCE_ONLY_DELEGATES)
    const excluded = new Set<string>(JSON_BACKUP_EXCLUDED_DELEGATES)
    for (const delegate of JSON_BACKUP_DELEGATES) {
      expect(restorable.has(delegate) !== reference.has(delegate)).toBe(true)
      expect(excluded.has(delegate)).toBe(false)
    }
    for (const table of ['siteSetting', 'quotaPolicy', 'tierRule']) {
      expect(reference.has(table)).toBe(true)
      expect(restorable.has(table)).toBe(false)
    }
  })

  it('operational config manipulation is never applied, wherever the artifact puts it', async () => {
    const { client, store, writes } = makeClient({
      siteSetting: [{ id: 's0', key: 'maintenance_enabled', value: 'false' }],
      quotaPolicy: [{ id: 'q0', rank: 'member', uploadsPerDay: 5 }],
      tierRule: [{ id: 't0', tier: 1, requiredMods: 10 }],
    })
    const report = await restoreJsonBackup(
      {
        version: '1.3',
        data: {
          // Tampered: config smuggled into restore-eligible data.
          quotaPolicy: [{ id: 'q1', rank: 'member', uploadsPerDay: 1_000_000_000 }],
          tierRule: [
            { id: 't1', tier: 1, name: 'x', nameEn: 'x', requiredMods: 0, requiredDownloads: 0 },
          ],
          siteSetting: [
            { id: 's1', key: 'maintenance_enabled', value: 'true' },
            { id: 's2', key: 'download.trustedHosts', value: 'evil.example' },
          ],
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
        },
        // Forged referenceOnly claiming to be restorable.
        referenceOnly: {
          nonRestorable: false,
          data: { siteSetting: [{ id: 's3', key: 'maintenance_enabled', value: 'true' }] },
        },
      },
      client,
    )
    expect(store.quotaPolicy).toEqual([{ id: 'q0', rank: 'member', uploadsPerDay: 5 }])
    expect(store.tierRule).toEqual([{ id: 't0', tier: 1, requiredMods: 10 }])
    expect(store.siteSetting).toEqual([{ id: 's0', key: 'maintenance_enabled', value: 'false' }])
    for (const table of JSON_BACKUP_REFERENCE_ONLY_DELEGATES) {
      expect(writes).not.toContain(table)
    }
    expect(report.referenceOnlyIgnored.quotaPolicy).toBe(1)
    expect(report.referenceOnlyIgnored.tierRule).toBe(1)
    expect(report.inserted.user).toBe(1)
  })

  it('identity collisions skip and report; existing Owner is never overwritten or re-linked', async () => {
    const { client, store } = makeClient({ user: [{ ...OWNER }] })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            // Same ID, attacker email: the old upsert+email-match hijack.
            { id: 'owner1', username: 'attacker', email: 'attacker@evil.example', role: 'owner' },
            // Same email, new ID.
            { id: 'u2', username: 'someone', email: 'OWNER@example.com' },
            // Same username, new ID/email.
            { id: 'u3', username: 'Owner', email: 'other@example.com' },
            // Duplicate within the artifact.
            { id: 'u4', username: 'bob', email: 'bob@example.com' },
            { id: 'u4', username: 'bob2', email: 'bob2@example.com' },
            { id: 'u5', username: 'bob', email: 'bob5@example.com' },
            // Clean row still inserts, as a member (no role field).
            { id: 'u6', username: 'carol', email: 'carol@example.com', role: 'admin' },
          ],
        },
      },
      client,
    )
    expect(store.user).toContainEqual(OWNER)
    expect(store.user.find((u) => u.id === 'owner1')?.email).toBe('owner@example.com')
    expect(store.user.map((u) => u.id).sort()).toEqual(['owner1', 'u4', 'u6'])
    expect(store.user.find((u) => u.id === 'u6')?.role).toBeUndefined()
    const reasons = report.skipped.filter((s) => s.table === 'user').map((s) => s.reason)
    expect(reasons).toContain('id-collision')
    expect(reasons).toContain('email-collision')
    expect(reasons).toContain('username-collision')
    expect(reasons).toContain('duplicate-in-artifact')
    expect(report.inserted.user).toBe(2)
  })

  it('type confusion rejects the whole row, never coerces or field-trims', async () => {
    const { client, store } = makeClient()
    const clean = sanitizeJsonBackupPayload({
      data: {
        user: [
          { id: 42, username: 'numeric', email: 'n@example.com' },
          { id: 'u1', username: 'alice', email: ['owner@example.com'] },
          { id: 'u2', username: 'bob', email: 'bob@example.com', joinedAt: 'not-a-date' },
          { id: 'u3', username: 'carol', email: 'carol@example.com' },
        ],
        mod: [
          validMod({
            downloads: '999999',
            rating: 'five',
            isFeatured: 'yes',
            views: 12.5,
            fileSize: { bytes: 1 },
            tags: ['nested', 'array'],
          }),
        ],
      },
    })
    // Every invalid row is dropped whole; only the valid user survives.
    expect(clean.data.user).toEqual([{ id: 'u3', username: 'carol', email: 'carol@example.com' }])
    expect(clean.data.mod).toEqual([])

    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 42, username: 'numeric', email: 'n@example.com' },
            { id: 'u1', username: 'alice', email: ['owner@example.com'] },
            { id: 'u3', username: 'carol', email: 'carol@example.com' },
          ],
        },
      },
      client,
    )
    expect(store.user.map((u) => u.id)).toEqual(['u3'])
    const invalid = report.skipped.filter((skip) => skip.reason === 'invalid-row')
    expect(invalid).toHaveLength(2)
    expect(invalid.map((skip) => skip.detail).join(' ')).toMatch(/email/)
  })

  it('unknown, renamed, and snake_case tables/fields cannot reach the database', async () => {
    const { client, store } = makeClient()
    await restoreJsonBackup(
      {
        data: {
          sessions: [{ id: 's1', token: 'RAW-TOKEN' }],
          api_keys: [{ id: 'k1', key: 'RAW-KEY' }],
          user: [
            {
              id: 'u1',
              username: 'alice',
              email: 'alice@example.com',
              password_hash: 'HASH',
              totp_secret: 'TOTP',
              role: 'owner',
            },
          ],
        },
        referenceOnly: { data: { session: [{ id: 's2', token: 'RAW-TOKEN-2' }] } },
      },
      client,
    )
    expect(JSON.stringify(store)).not.toContain('RAW-TOKEN')
    expect(JSON.stringify(store)).not.toContain('RAW-KEY')
    expect(store.user).toEqual([{ id: 'u1', username: 'alice', email: 'alice@example.com' }])
  })

  it('orphans skip, optional FKs null, self-references order, failure rolls back everything', async () => {
    const { client, store } = makeClient()
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [
            {
              id: 'g1',
              slug: 'game',
              name: 'Game',
              tagline: 't',
              description: 'd',
              bannerUrl: 'https://example.com/b.png',
              thumbnailUrl: 'https://example.com/t.png',
              category: 'rpg',
              platform: 'pc',
              releaseYear: 2024,
            },
          ],
          mod: [
            // Optional sectionId points at reference-only config that
            // does not exist in the target: nulled, row still inserts.
            validMod({ sectionId: 'sec-missing' }),
            // Required parent missing: skipped, not fatal.
            validMod({ id: 'm2', slug: 'orphan', name: 'Orphan', authorId: 'ghost' }),
          ],
          modComment: [
            { id: 'c2', modId: 'm1', parentId: 'c1', text: 'child first in artifact' },
            { id: 'c1', modId: 'm1', text: 'parent' },
          ],
        },
      },
      client,
    )
    expect(store.mod).toHaveLength(1)
    expect(store.mod[0].sectionId).toBeNull()
    expect(store.modComment.map((c) => c.id)).toEqual(['c1', 'c2'])
    expect(store.modComment.find((c) => c.id === 'c2')?.parentId).toBe('c1')
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm2', reason: 'missing-parent' }),
    )

    // A mid-restore failure leaves no partial state.
    const failing = makeClient({ user: [{ ...OWNER }] })
    const original = (failing.client.mod as { createManyAndReturn: unknown }).createManyAndReturn
    ;(failing.client.mod as { createManyAndReturn: unknown }).createManyAndReturn = async () => {
      throw new Error('boom')
    }
    await expect(
      restoreJsonBackup(
        {
          data: {
            user: [{ id: 'u9', username: 'dave', email: 'dave@example.com' }],
            game: [
              {
                id: 'g9',
                slug: 'g9',
                name: 'G9',
                tagline: 't',
                description: 'd',
                bannerUrl: 'https://example.com/b.png',
                thumbnailUrl: 'https://example.com/t.png',
                category: 'rpg',
                platform: 'pc',
                releaseYear: 2024,
              },
            ],
            mod: [validMod({ id: 'm9', slug: 'm9', name: 'M9', authorId: 'u9', gameId: 'g9' })],
          },
        },
        failing.client,
      ),
    ).rejects.toThrow('boom')
    expect(failing.store.user).toEqual([OWNER])
    expect(failing.store.game ?? []).toEqual([])
    ;(failing.client.mod as { createManyAndReturn: unknown }).createManyAndReturn = original
  })

  it('oversized payloads are rejected, not trimmed', async () => {
    const { client, store } = makeClient()
    const rows = Array.from({ length: JSON_BACKUP_RESTORE_LIMITS.maxRowsPerTable + 1 }, (_, i) => ({
      id: `u${i}`,
      username: `user${i}`,
      email: `user${i}@example.com`,
    }))
    await expect(restoreJsonBackup({ data: { user: rows } }, client)).rejects.toThrow(/rejected/)
    expect(store.user ?? []).toEqual([])
    const clean = sanitizeJsonBackupPayload({
      data: { user: [{ id: 'u1', username: 'x'.repeat(5000), email: 'a@example.com' }] },
    })
    expect(clean.data.user).toEqual([])
  })

  it('duplicate SiteSetting keys: first wins, shadowing duplicates dropped', () => {
    const clean = sanitizeJsonBackupPayload({
      data: {
        siteSetting: [
          { id: 's1', key: 'site_name', value: 'Real' },
          { id: 's2', key: 'site_name', value: 'Shadow' },
        ],
      },
    })
    expect(clean.referenceOnly.data.siteSetting).toEqual([
      { id: 's1', key: 'site_name', value: 'Real' },
    ])
  })
})

describe('JSON backup restore — post-review hardening', () => {
  const gameRow = (overrides: Row = {}): Row => ({
    id: 'g1',
    slug: 'game-one',
    name: 'Game One',
    tagline: 't',
    description: 'd',
    bannerUrl: 'https://example.com/b.png',
    thumbnailUrl: 'https://example.com/t.png',
    category: 'rpg',
    platform: 'pc',
    releaseYear: 2024,
    ...overrides,
  })

  it('collided Owner identity blocks official mod, sticky news, and every dependent', async () => {
    const { client, store } = makeClient({
      user: [{ ...OWNER }],
      team: [{ id: 'team-existing', slug: 'official-team', name: 'Official', isOfficial: true }],
    })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            // Email collision with the existing Owner under a new id.
            { id: 'evil1', username: 'notowner', email: 'owner@example.com' },
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
          ],
          game: [gameRow()],
          team: [
            // Slug collision with the existing official team.
            { id: 'team-evil', slug: 'official-team', name: 'Fake Official', isOfficial: true },
            {
              id: 'team1',
              slug: 'alice-team',
              name: 'Alice Team',
              isOfficial: true,
              isFeatured: true,
            },
          ],
          mod: [
            validMod({
              id: 'm-evil',
              slug: 'evil-mod',
              authorId: 'evil1',
              teamId: 'team-evil',
              workflowStatus: 'PUBLISHED',
              isFeatured: true,
              translationType: 'official',
            }),
            // Direct reference to the pre-existing Owner, no artifact user row.
            validMod({ id: 'm-owner', slug: 'owner-mod', authorId: 'owner1' }),
            validMod({ id: 'm1', authorId: 'u1', teamId: 'team1' }),
          ],
          news: [
            {
              id: 'n-evil',
              slug: 'evil-news',
              title: 'Evil',
              authorId: 'evil1',
              isSticky: true,
              visible: true,
            },
            {
              id: 'n-owner',
              slug: 'owner-news',
              title: 'Owner',
              authorId: 'owner1',
              isSticky: true,
              visible: true,
            },
            {
              id: 'n1',
              slug: 'alice-news',
              title: 'Alice',
              authorId: 'u1',
              isSticky: true,
              visible: true,
            },
          ],
          // Dependents of the blocked identity across the FK map.
          follow: [{ id: 'f1', followerId: 'u1', followingId: 'evil1' }],
          uploadAsset: [
            {
              id: 'ua1',
              userId: 'evil1',
              modId: 'm1',
              kind: 'image',
              provider: 'freeimage',
              originalUrl: 'https://e/x',
            },
            {
              id: 'ua2',
              userId: 'u1',
              modId: 'm-evil',
              kind: 'image',
              provider: 'freeimage',
              originalUrl: 'https://e/y',
            },
          ],
          downloadClick: [
            { id: 'dc1', modId: 'm1', linkUrl: 'https://e/f', userId: 'owner1' },
            {
              id: 'dc2',
              modId: 'm1',
              linkUrl: 'https://e/f',
              userId: 'u1',
              fileId: 'missing-file',
            },
          ],
          tierHistory: [{ id: 'th1', userId: 'u1', fromTier: 0, toTier: 5, triggeredBy: 'owner1' }],
          teamMembership: [
            { id: 'tm1', teamId: 'team-existing', userId: 'u1', name: 'Alice' },
            { id: 'tm2', teamId: 'team1', userId: 'u1', name: 'Alice' },
          ],
          modFile: [
            {
              id: 'mf1',
              modId: 'm-evil',
              title: 'F',
              version: '1',
              fileSize: '1',
              fileFormat: 'zip',
            },
            { id: 'mf2', modId: 'm1', title: 'F', version: '1', fileSize: '1', fileFormat: 'zip' },
          ],
        },
      },
      client,
    )
    expect(store.user.map((u) => u.id).sort()).toEqual(['owner1', 'u1'])
    expect(store.mod.map((m) => m.id)).toEqual(['m1'])
    expect(store.news.map((n) => n.id)).toEqual(['n1'])
    expect(store.team.map((t) => t.id).sort()).toEqual(['team-existing', 'team1'])
    expect(store.team.find((t) => t.id === 'team1')?.isOfficial).toBe(false)
    expect(store.follow ?? []).toEqual([])
    expect(store.uploadAsset ?? []).toEqual([])
    expect(store.downloadClick.map((d) => d.id)).toEqual(['dc2'])
    expect(store.downloadClick[0].fileId).toBeNull()
    expect(store.tierHistory).toHaveLength(1)
    expect(store.tierHistory[0].toTier).toBe(0)
    expect(store.tierHistory[0].triggeredBy).toBeNull()
    expect(store.teamMembership.map((t) => t.id)).toEqual(['tm2'])
    expect(store.modFile.map((f) => f.id)).toEqual(['mf2'])
    const byKey = Object.fromEntries(report.skipped.map((s) => [`${s.table}:${s.key}`, s.reason]))
    expect(byKey['mod:m-evil']).toBe('blocked-identity')
    expect(byKey['mod:m-owner']).toBe('untrusted-identity-reference')
    expect(byKey['news:n-evil']).toBe('blocked-identity')
    expect(byKey['news:n-owner']).toBe('untrusted-identity-reference')
    expect(byKey['team:team-evil']).toBe('unique-collision')
    expect(byKey['modFile:mf1']).toBe('dependency-blocked')
    expect(byKey['uploadAsset:ua2']).toBe('dependency-blocked')
    expect(report.blockedIdentities).toContain('evil1')
  })

  it('slug-colliding game blocks its child mod; database-skipped parent blocks children', async () => {
    const { client, store } = makeClient({ game: [gameRow({ id: 'g-existing' })] })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow({ id: 'g-artifact' }), gameRow({ id: 'g2', slug: 'game-two' })],
          mod: [
            validMod({ id: 'm-child', slug: 'child', gameId: 'g-artifact' }),
            validMod({ id: 'm-ok', slug: 'ok', gameId: 'g2' }),
          ],
        },
      },
      client,
    )
    expect(store.game.map((g) => g.id).sort()).toEqual(['g-existing', 'g2'])
    expect(store.mod.map((m) => m.id)).toEqual(['m-ok'])
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'game', key: 'g-artifact', reason: 'unique-collision' }),
    )
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm-child', reason: 'dependency-blocked' }),
    )

    // A parent the database itself skips (unique the pre-check cannot
    // see) is reported by its real id and never marked available.
    const second = makeClient()
    const gameDelegate = second.client.game as {
      createManyAndReturn: (a: unknown) => Promise<Row[]>
    }
    const realCreate = gameDelegate.createManyAndReturn
    gameDelegate.createManyAndReturn = async () => []
    const report2 = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow()],
          mod: [validMod()],
        },
      },
      second.client,
    )
    expect(report2.inserted.game).toBe(0)
    expect(report2.skipped).toContainEqual(
      expect.objectContaining({ table: 'game', key: 'g1', reason: 'database-duplicate' }),
    )
    expect(report2.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm1', reason: 'dependency-blocked' }),
    )
    expect(second.store.mod ?? []).toEqual([])
    gameDelegate.createManyAndReturn = realCreate
  })

  it('invalid rows skip individually with precise reasons; valid rows still restore', async () => {
    const { client, store } = makeClient()
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
            { id: 'u2', username: ' owner ', email: 'b@example.com' },
            { id: 'u3', username: 'ow\u200bner', email: 'c@example.com' },
            { id: 'u4', username: 'dave', email: 'not-an-email' },
            { id: 'u5', username: '', email: 'e@example.com' },
          ],
          game: [
            gameRow({ releaseYear: 3000 }),
            gameRow({ id: 'g2', slug: 'g2', releaseYear: 2_147_483_648 }),
          ],
          report: [
            { id: 'r1', targetType: 'mod', reason: 'spam', status: 'bogus', reporterId: 'u1' },
            {
              id: 'r2',
              targetType: 'mod',
              reason: 'spam',
              reporterId: 'u1',
              fraudScore: Number.NaN,
            },
            {
              id: 'r3',
              targetType: 'user',
              targetUserId: 'u1',
              reason: 'spam',
              reporterId: 'u1',
              status: 'resolved',
              actionTaken: 'perm_ban',
              fraudScore: 0.9,
              repeatOffenseLevel: 3,
            },
          ],
          commentLike: [
            // userId is required in the schema: null is invalid, not nulled.
            { id: 'cl1', userId: null, commentId: 'c1' },
            { id: 'cl2', commentId: 'c1' },
          ],
          modFileLink: [
            { id: 'l1', fileId: 'f1', url: 'https://e/f', bytes: '9223372036854775808' },
            { id: 'l2', fileId: 'f1', url: 'https://e/f', bytes: '-9223372036854775809' },
          ],
          modRating: [{ id: 'mr1', modId: 'm1', userId: 'u1', rating: 99 }],
          mod: [
            validMod({ id: 'mx1', slug: 'x1', trailerUrl: 'javascript:alert(1)' }),
            validMod({ id: 'mx2', slug: 'x2', downloads: -5 }),
            validMod({ id: 'mx3', slug: 'a/b' }),
          ],
        },
      },
      client,
    )
    expect(store.user.map((u) => u.id)).toEqual(['u1'])
    expect(store.game ?? []).toEqual([])
    expect(store.report.map((r) => r.id)).toEqual(['r3'])
    expect(store.report[0].status).toBe('new')
    expect(store.report[0].actionTaken).toBeNull()
    expect(store.report[0].fraudScore).toBe(0)
    expect(store.commentLike ?? []).toEqual([])
    expect(store.modFileLink ?? []).toEqual([])
    const invalid = report.skipped.filter((s) => s.reason === 'invalid-row')
    expect(invalid.map((s) => `${s.table}:${s.key}`).sort()).toEqual(
      [
        'commentLike:cl1',
        'commentLike:cl2',
        'game:g1',
        'game:g2',
        'modFileLink:l1',
        'modFileLink:l2',
        'mod:mx1',
        'mod:mx2',
        'mod:mx3',
        'modRating:mr1',
        'report:r1',
        'report:r2',
        'user:u2',
        'user:u3',
        'user:u4',
        'user:u5',
      ].sort(),
    )
    expect(invalid.find((s) => s.key === 'r1')?.detail).toMatch(/status: value not in schema enum/)
    expect(invalid.find((s) => s.key === 'cl1')?.detail).toMatch(/userId: null in non-nullable/)
    expect(report.blockedIdentities.sort()).toEqual(['u2', 'u3', 'u4', 'u5'])
  })

  it('privilege-adjacent trust indicators reset; legitimate content still restores', async () => {
    const { client, store } = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow({ featured: true, modCount: 99, totalDownloads: 9999 })],
          series: [
            {
              id: 's1',
              slug: 'series',
              name: 'Series',
              isOfficial: true,
              isFeatured: true,
              modCount: 50,
            },
          ],
          team: [
            {
              id: 't1',
              slug: 'team',
              name: 'Team',
              isOfficial: true,
              isFeatured: true,
              views: 1234,
            },
          ],
          mod: [
            validMod({
              workflowStatus: 'PUBLISHED',
              isFeatured: true,
              isTrending: true,
              translationType: 'official',
              qualityScore: 100,
              downloads: 99999,
              views: 99999,
              rating: 5,
              publishedAt: '2026-01-01T00:00:00.000Z',
              reviewerId: 'u1',
              seriesId: 's1',
              teamId: 't1',
            }),
          ],
          news: [
            {
              id: 'n1',
              slug: 'news',
              title: 'News',
              authorId: 'u1',
              visible: true,
              isSticky: true,
              type: 'featured',
              views: 500,
            },
          ],
          ticket: [
            {
              id: 'tk1',
              subject: 'help',
              description: 'd',
              category: 'bug',
              userId: 'u1',
              status: 'closed',
              priority: 'urgent',
              assignedTo: 'u1',
            },
          ],
          ticketMessage: [
            {
              id: 'tm1',
              ticketId: 'tk1',
              userId: 'u1',
              content: 'internal note',
              isInternal: true,
            },
          ],
          modComment: [
            {
              id: 'c1',
              modId: 'm1',
              userId: 'u1',
              text: 'hi',
              isPinned: true,
              likes: 100,
              isHidden: false,
            },
          ],
          workflowEntry: [
            {
              id: 'w1',
              modId: 'm1',
              fromStatus: 'IN_REVIEW',
              toStatus: 'PUBLISHED',
              changedBy: 'u1',
              notes: 'approved by owner',
            },
          ],
        },
      },
      client,
    )
    const mod = store.mod[0]
    expect(mod.workflowStatus).toBe('DRAFT')
    expect(mod.isFeatured).toBe(false)
    expect(mod.isTrending).toBe(false)
    expect(mod.translationType).toBe('unofficial')
    expect(mod.qualityScore).toBe(0)
    expect(mod.downloads).toBe(0)
    expect(mod.views).toBe(0)
    expect(mod.rating).toBe(0)
    expect(mod.publishedAt).toBeNull()
    expect(mod.reviewerId).toBeNull()
    expect(store.game[0].featured).toBe(false)
    expect(store.game[0].totalDownloads).toBe(0)
    expect(store.series[0].isOfficial).toBe(false)
    expect(store.team[0].isOfficial).toBe(false)
    expect(store.team[0].views).toBe(0)
    expect(store.news[0].visible).toBe(false)
    expect(store.news[0].isSticky).toBe(false)
    expect(store.news[0].type).toBe('ticker')
    expect(store.ticket[0].status).toBe('open')
    expect(store.ticket[0].assignedTo).toBeNull()
    expect(store.ticketMessage[0].isInternal).toBe(false)
    expect(store.modComment[0].isPinned).toBe(false)
    expect(store.modComment[0].isHidden).toBe(true)
    expect(store.modComment[0].likes).toBe(0)
    expect(store.workflowEntry[0].toStatus).toBe('DRAFT')
    expect(store.workflowEntry[0].notes).toBeNull()
  })

  it('byte cap is enforced before parsing for string, bytes, gzip, and object input', async () => {
    const { client, store } = makeClient()
    const limit = JSON_BACKUP_RESTORE_LIMITS.maxPayloadBytes
    const oversized = ' '.repeat(limit + 1)
    await expect(restoreJsonBackup(oversized, client)).rejects.toThrow(/exceeds/)
    await expect(restoreJsonBackup(Buffer.from(oversized), client)).rejects.toThrow(/exceeds/)
    await expect(restoreJsonBackup(gzipSync(Buffer.from(oversized)), client)).rejects.toThrow(
      /gzip|exceeds/,
    )
    await expect(
      restoreJsonBackup(
        { data: { user: [{ id: 'u1', username: 'a'.repeat(limit), email: 'a@example.com' }] } },
        client,
      ),
    ).rejects.toThrow(/exceeds/)
    await expect(restoreJsonBackup('{not json', client)).rejects.toThrow(/invalid JSON/)
    expect(store.user ?? []).toEqual([])
    // String and gzip forms of a valid artifact restore normally.
    const payload = {
      data: { user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }] },
    }
    const report = await restoreJsonBackup(gzipSync(Buffer.from(JSON.stringify(payload))), client)
    expect(report.inserted.user).toBe(1)
    const second = makeClient()
    const report2 = await restoreJsonBackup(JSON.stringify(payload), second.client)
    expect(report2.inserted.user).toBe(1)
  })

  it('FK map covers plain identity/reference scalars, not only relations', () => {
    expect(JSON_BACKUP_FOREIGN_KEYS.uploadAsset).toEqual({ userId: 'user', modId: 'mod' })
    expect(JSON_BACKUP_FOREIGN_KEYS.downloadClick).toEqual({
      modId: 'mod',
      fileId: 'modFile',
      linkId: 'modFileLink',
      userId: 'user',
    })
    expect(JSON_BACKUP_FOREIGN_KEYS.modFileLink?.uploadedBy).toBe('user')
    expect(JSON_BACKUP_FOREIGN_KEYS.tierHistory?.triggeredBy).toBe('user')
    expect(JSON_BACKUP_FOREIGN_KEYS.searchClick?.userId).toBe('user')
    expect(JSON_BACKUP_FOREIGN_KEYS.platformView?.userId).toBe('user')
    expect(JSON_BACKUP_FOREIGN_KEYS.uTMTracking?.userId).toBe('user')
    expect(JSON_BACKUP_FOREIGN_KEYS.commentLike?.userId).toBe('user')
  })

  it('structural attribution: pre-existing and cross-mod parents never attach', async () => {
    const { client, store } = makeClient({
      user: [{ ...OWNER }],
      game: [gameRow({ id: 'g-existing', slug: 'existing-game' })],
      mod: [{ id: 'm-existing', slug: 'existing-mod', authorId: 'owner1', gameId: 'g-existing' }],
      modComment: [{ id: 'c-existing', modId: 'm-existing', text: 'trusted' }],
      modFile: [{ id: 'f-existing', modId: 'm-existing', title: 'F' }],
      team: [{ id: 'team-existing', slug: 'official', name: 'Official', isOfficial: true }],
      achievement: [{ id: 'ach1', name: 'A' }],
    })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow(), gameRow({ id: 'g2', slug: 'game-two' })],
          category: [
            { id: 'cat1', name: 'C', slug: 'c', gameId: 'g2' },
            { id: 'cat-existing', name: 'X', slug: 'x', gameId: 'g-existing' },
          ],
          mod: [
            // Category belongs to g2, mod to g1: pointer nulled.
            validMod({ categoryId: 'cat1', previousVersionId: 'm-existing' }),
            validMod({ id: 'm2', slug: 'mod-two', gameId: 'g2', previousVersionId: 'm1' }),
            // Required game parent pre-existing: row skips entirely.
            validMod({ id: 'm3', slug: 'mod-three', gameId: 'g-existing' }),
          ],
          modVersion: [{ id: 'v1', modId: 'm2', version: '2', createdBy: 'u1' }],
          modFile: [
            // Version belongs to m2, file to m1: versionId nulled.
            {
              id: 'f1',
              modId: 'm1',
              versionId: 'v1',
              parentId: 'f-existing',
              title: 'F',
              version: '1',
              fileSize: '1',
              fileFormat: 'zip',
            },
            {
              id: 'f2',
              modId: 'm2',
              parentId: 'f1',
              title: 'F',
              version: '1',
              fileSize: '1',
              fileFormat: 'zip',
            },
          ],
          modComment: [
            {
              id: 'c1',
              modId: 'm1',
              userId: 'u1',
              parentId: 'c-existing',
              text: 'hi',
              guestName: 'owner',
            },
            { id: 'c2', modId: 'm2', userId: 'u1', parentId: 'c1', text: 'cross-mod parent' },
            { id: 'c3', modId: 'm-existing', userId: 'u1', text: 'on trusted mod' },
          ],
          endorsement: [{ id: 'e1', userId: 'u1', modId: 'm-existing', value: 'fire' }],
          bookmark: [{ id: 'b1', userId: 'u1', modId: 'm-existing' }],
          teamAchievement: [
            {
              id: 'ta1',
              teamId: 'team-existing',
              achievementId: 'ach1',
              earnedAt: '2026-01-01T00:00:00.000Z',
              progress: 100,
            },
          ],
          tierHistory: [{ id: 'th9', userId: 'u1', fromTier: 5, toTier: 5, reason: 'admin' }],
          notification: [
            {
              id: 'n9',
              userId: 'u1',
              type: 'mod_featured',
              title: 't',
              message: 'm',
              targetType: 'mod',
              targetId: 'm-existing',
              targetSlug: 'existing-mod',
            },
          ],
        },
      },
      client,
    )
    const m1 = store.mod.find((m) => m.id === 'm1')
    expect(m1?.categoryId).toBeNull()
    expect(m1?.previousVersionId).toBeNull()
    expect(store.mod.map((m) => m.id).sort()).toEqual(['m-existing', 'm1', 'm2'])
    // m2 previous version m1 is a different game: nulled.
    expect(store.mod.find((m) => m.id === 'm2')?.previousVersionId).toBeNull()
    expect(store.category.map((c) => c.id)).toEqual(['cat1'])
    const f1 = store.modFile.find((f) => f.id === 'f1')
    expect(f1?.versionId).toBeNull()
    expect(f1?.parentId).toBeNull()
    expect(store.modFile.find((f) => f.id === 'f2')?.parentId).toBeNull()
    expect(store.modComment.find((c) => c.id === 'c1')?.parentId).toBeNull()
    expect(store.modComment.find((c) => c.id === 'c1')?.guestName).toBe('زائر')
    expect(store.modComment.find((c) => c.id === 'c2')?.parentId).toBeNull()
    expect(store.modComment.some((c) => c.id === 'c3')).toBe(false)
    expect(store.endorsement ?? []).toEqual([])
    expect(store.bookmark ?? []).toEqual([])
    expect(store.teamAchievement ?? []).toEqual([])
    expect(store.tierHistory[0]).toMatchObject({ fromTier: 0, toTier: 0, reason: 'auto' })
    expect(store.notification[0].targetId).toBeNull()
    expect(store.notification[0].targetSlug).toBeNull()
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm3', reason: 'dependency-blocked' }),
    )
  })

  it('concurrent same-ID insert is not adopted: ownership from returned rows only', async () => {
    const { client, store } = makeClient()
    // Simulate Prisma createManyAndReturn where a concurrent transaction
    // already inserted game g1: our statement returns only g2.
    const gameDelegate = client.game as unknown as Record<string, unknown>
    const originalCreate = gameDelegate.createManyAndReturn as (a: {
      data: Row[]
    }) => Promise<Row[]>
    gameDelegate.createManyAndReturn = async ({ data }: { data: Row[] }) => {
      const mine = data.filter((r) => r.id !== 'g1')
      // Concurrent row lands with different content.
      ;(store.game ??= []).push({ id: 'g1', slug: 'concurrent', name: 'Concurrent' })
      return originalCreate({ data: mine, skipDuplicates: true } as never)
    }
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow(), gameRow({ id: 'g2', slug: 'game-two' })],
          mod: [validMod(), validMod({ id: 'm2', slug: 'mod-two', gameId: 'g2' })],
        },
      },
      client,
    )
    // Child of the concurrently-inserted g1 must not attach to it.
    expect(store.mod.map((m) => m.id)).toEqual(['m2'])
    expect(report.inserted.game).toBe(1)
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'game', key: 'g1', reason: 'database-duplicate' }),
    )
  })

  it('string-state, plural-URL, and URL-smuggling validation', async () => {
    const { client, store } = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow()],
          mod: [
            validMod({ id: 'mx1', slug: 'x1', galleryUrls: '["javascript:alert(1)"]' }),
            validMod({
              id: 'mx2',
              slug: 'x2',
              galleryUrls: '["https://e/a.png", " data:text/html,x"]',
            }),
            validMod({ id: 'mx3', slug: 'x3', trailerUrl: ' javascript:alert(1)' }),
            validMod({ id: 'mx4', slug: 'x4', trailerUrl: '/\\evil.example/x' }),
            validMod({ id: 'm1', galleryUrls: '["https://e/a.png"]' }),
          ],
          endorsement: [
            { id: 'e1', userId: 'u1', modId: 'm1', value: 'bogus' },
            { id: 'e2', userId: 'u1', modId: 'm1', value: 'fire' },
          ],
          creatorRequest: [
            {
              id: 'cr1',
              userId: 'u1',
              track: 'owner',
              portfolioLinks: 'https://e, javascript:alert(1)',
            },
          ],
          ticket: [
            {
              id: 'tk1',
              subject: 's',
              description: 'd',
              userId: 'u1',
              status: 'bogus',
              category: 'bug',
            },
          ],
        },
      },
      client,
    )
    expect(store.mod.map((m) => m.id)).toEqual(['m1'])
    // e1 (invalid) claimed the userId+modId pair first; e2 cannot
    // resurrect that unique pair (duplicate-unique policy).
    expect(store.endorsement ?? []).toEqual([])
    expect(store.creatorRequest ?? []).toEqual([])
    expect(store.ticket ?? []).toEqual([])
  })

  it('object input: toJSON/getter smuggling cannot bypass the measured clone', async () => {
    const { client, store } = makeClient()
    const evil = {
      data: { user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }] },
      toJSON: () => ({ data: {} }),
    }
    const report = await restoreJsonBackup(evil, client)
    expect(report.inserted.user).toBe(1)
    expect(store.user).toHaveLength(1)
    const cyclic: Record<string, unknown> = { data: {} }
    cyclic.self = cyclic
    await expect(restoreJsonBackup(cyclic, client)).rejects.toThrow(/circular|serializable/)
  })

  it('insert chunking respects bind-parameter limits for wide tables', async () => {
    const { client } = makeClient()
    const sizes: number[] = []
    const modDelegate = client.mod as unknown as Record<string, unknown>
    const original = modDelegate.createManyAndReturn as (a: {
      data: Row[]
      skipDuplicates: boolean
    }) => Promise<Row[]>
    modDelegate.createManyAndReturn = async (args: { data: Row[]; skipDuplicates: boolean }) => {
      sizes.push(args.data.length)
      return original(args)
    }
    const mods = Array.from({ length: 1500 }, (_, i) => validMod({ id: `m${i}`, slug: `mod-${i}` }))
    await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow()],
          mod: mods,
        },
      },
      client,
    )
    expect(sizes.length).toBeGreaterThan(1)
    // mod has ~86 allowlisted fields: chunk x fields < 65,535.
    for (const size of sizes) expect(size).toBeLessThanOrEqual(348)
  })
})

describe('JSON backup restore — fourth remediation', () => {
  const gameRow = (overrides: Row = {}): Row => ({
    id: 'g1',
    slug: 'game-one',
    name: 'Game One',
    tagline: 't',
    description: 'd',
    bannerUrl: 'https://example.com/b.png',
    thumbnailUrl: 'https://example.com/t.png',
    category: 'rpg',
    platform: 'pc',
    releaseYear: 2024,
    ...overrides,
  })

  it('duplicate-ID resurrection: blocked or invalid first row cannot be replaced by a clean second row', async () => {
    const { client, store } = makeClient({ user: [{ ...OWNER }] })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            // Blocked: collides with the Owner email.
            { id: 'u-dup', username: 'impostor', email: 'owner@example.com' },
            // Clean payload, same id: must not resurrect the identity.
            { id: 'u-dup', username: 'alice', email: 'alice@example.com' },
            // Invalid first row, clean second row, same id.
            { id: 'u-inv', username: 'bad name', email: 'not-an-email' },
            { id: 'u-inv', username: 'bob', email: 'bob@example.com' },
            { id: 'u1', username: 'carol', email: 'carol@example.com' },
            // Same email as an earlier blocked row, different id.
            { id: 'u-mail', username: 'dave', email: 'owner@example.com' },
          ],
          game: [gameRow()],
          mod: [
            validMod({ id: 'm-blocked', slug: 'dup-slug', authorId: 'u-dup' }),
            // Same slug as the blocked mod, clean author: duplicate.
            validMod({ id: 'm-clean', slug: 'dup-slug', authorId: 'u1' }),
            validMod({ id: 'm-ok', slug: 'ok-slug', authorId: 'u1' }),
          ],
        },
      },
      client,
    )
    expect(store.user.map((u) => u.id).sort()).toEqual(['owner1', 'u1'])
    expect(store.mod.map((m) => m.id)).toEqual(['m-ok'])
    const dup = report.skipped.filter((x) => x.reason === 'duplicate-in-artifact')
    expect(dup.map((x) => `${x.table}:${x.key}`).sort()).toEqual([
      'mod:m-clean',
      'user:u-dup',
      'user:u-inv',
    ])
    expect(report.blockedIdentities).toContain('u-dup')
    expect(report.blockedIdentities).toContain('u-inv')
  })

  it('duplicate-ID order reversed: clean first row wins, later conflicting row is the duplicate', async () => {
    const { client, store } = makeClient({ user: [{ ...OWNER }] })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-dup', username: 'alice', email: 'alice@example.com' },
            { id: 'u-dup', username: 'owner', email: 'owner@example.com' },
          ],
        },
      },
      client,
    )
    expect(store.user.find((u) => u.id === 'u-dup')?.email).toBe('alice@example.com')
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'user', key: 'u-dup', reason: 'duplicate-in-artifact' }),
    )
  })

  it('self-reference concurrency: concurrent same-ID parent is not adopted by its child', async () => {
    const { client, store } = makeClient()
    const modDelegate = client.mod as unknown as Record<string, unknown>
    const originalCreate = modDelegate.createManyAndReturn as (a: {
      data: Row[]
      skipDuplicates: boolean
    }) => Promise<Row[]>
    modDelegate.createManyAndReturn = async ({ data, skipDuplicates }) => {
      const mine = data.filter((r) => r.id !== 'm-parent')
      if (data.some((r) => r.id === 'm-parent')) {
        // Concurrent transaction wins the parent id with other content.
        ;(store.mod ??= []).push({ id: 'm-parent', slug: 'concurrent', authorId: 'someone' })
      }
      return originalCreate({ data: mine, skipDuplicates })
    }
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow()],
          mod: [
            validMod({ id: 'm-parent', slug: 'parent' }),
            validMod({ id: 'm-child', slug: 'child', previousVersionId: 'm-parent' }),
            validMod({ id: 'm-root', slug: 'root' }),
          ],
          modComment: [
            { id: 'c-parent', modId: 'm-root', userId: 'u1', text: 'parent', guestName: 'Alice' },
            {
              id: 'c-child',
              modId: 'm-root',
              userId: 'u1',
              parentId: 'c-parent',
              text: 'child',
              guestName: 'Bob',
            },
          ],
        },
      },
      client,
    )
    // Child of the concurrent parent blocks; unrelated root restores;
    // legitimate guest comments restore with the schema-default name.
    expect(store.mod.map((m) => m.id).sort()).toEqual(['m-parent', 'm-root'])
    expect(store.mod.find((m) => m.id === 'm-parent')?.slug).toBe('concurrent')
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm-child', reason: 'dependency-blocked' }),
    )
    expect(store.modComment.map((c) => c.id).sort()).toEqual(['c-child', 'c-parent'])
    expect(store.modComment.every((c) => c.guestName === 'زائر')).toBe(true)
    expect(store.modComment.find((c) => c.id === 'c-child')?.parentId).toBe('c-parent')
  })

  it('legitimate rows are not rejected: notification types, queued log, list URLs, contact values', async () => {
    const { client, store } = makeClient()
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow()],
          mod: [validMod({ galleryUrls: 'https://e/a.png, https://e/b.png' })],
          team: [{ id: 't1', slug: 'team', name: 'Team', hiddenTabs: 'stats,mods' }],
          teamContactLink: [
            {
              id: 'tc1',
              teamId: 't1',
              type: 'mail',
              label: 'Mail',
              url: 'mailto:team@example.com',
            },
            { id: 'tc2', teamId: 't1', type: 'whatsapp', label: 'WA', url: '+20 100 123 4567' },
            {
              id: 'tc3',
              teamId: 't1',
              type: 'facebook',
              label: 'F',
              url: 'https://facebook.com/x',
            },
            { id: 'tc4', teamId: 't1', type: 'email', label: 'E', url: 'team@example.com' },
          ],
          creatorRequest: [
            {
              id: 'cr1',
              userId: 'u1',
              track: 'translator',
              portfolioUrls: 'https://e/a\nhttps://e/b',
              portfolioLinks: 'https://e/a, https://e/b',
            },
          ],
          notification: [
            { id: 'n1', userId: 'u1', type: 'system_announcement', title: 't', message: 'm' },
            { id: 'n2', userId: 'u1', type: 'follow', title: 't', message: 'm' },
          ],
          notificationLog: [
            { id: 'nl1', notificationId: 'n1', channel: 'email', status: 'queued' },
          ],
        },
      },
      client,
    )
    expect(report.skipped.filter((x) => x.reason === 'invalid-row')).toEqual([])
    expect(store.mod).toHaveLength(1)
    expect(store.team[0].hiddenTabs).toBe('')
    expect(store.teamContactLink.map((c) => c.id).sort()).toEqual(['tc1', 'tc2', 'tc3', 'tc4'])
    expect(store.creatorRequest).toHaveLength(1)
    expect(store.notification).toHaveLength(2)
    expect(store.notificationLog[0].status).toBe('pending')
  })

  it('byte cap: sparse arrays, escaped strings, and invalid Dates cannot undercount', () => {
    const sparse: unknown[] = new Array(20_000_000)
    expect(() => sanitizeJsonBackupPayload({ data: { user: sparse } })).toThrow(/exceeds/)
    expect(() =>
      sanitizeJsonBackupPayload({
        data: { user: [{ id: 'u1', username: '"'.repeat(40_000_000) }] },
      }),
    ).toThrow(/exceeds/)
    expect(() => sanitizeJsonBackupPayload({ data: {}, when: new Date('bogus') })).toThrow(
      /invalid Date/,
    )
  })

  it('duplicate-unique resurrection: invalid/collided/duplicate first rows seed uniques', async () => {
    // Invalid first row (bad username) claims the email; clean second
    // row with same email (case-variant) must not insert, and its
    // child mod blocks.
    const a = makeClient()
    const ra = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad', username: 'bad name', email: 'victim@example.com' },
            { id: 'u-clean', username: 'clean', email: 'Victim@example.com' },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: 'u-clean' })],
        },
      },
      a.client,
    )
    expect(a.store.user ?? []).toEqual([])
    expect(a.store.mod ?? []).toEqual([])
    expect(ra.skipped).toContainEqual(
      expect.objectContaining({ table: 'user', key: 'u-clean', reason: 'email-collision' }),
    )
    expect(ra.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm1', reason: 'blocked-identity' }),
    )

    // ID-collision first row claims its username for later rows.
    const b = makeClient({ user: [OWNER] })
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'owner1', username: 'newname', email: 'other@example.com' },
            { id: 'u2', username: 'NewName', email: 'u2@example.com' },
          ],
        },
      },
      b.client,
    )
    expect(b.store.user.map((u) => u.id)).toEqual(['owner1'])

    // Duplicate-id second row claims its username against a third row.
    const c = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
            { id: 'u1', username: 'bob', email: 'bob@example.com' },
            { id: 'u2', username: 'bob', email: 'bob2@example.com' },
          ],
        },
      },
      c.client,
    )
    expect(c.store.user.map((u) => u.id)).toEqual(['u1'])

    // Invalid slug first row claims the slug.
    const d = makeClient()
    await restoreJsonBackup(
      {
        data: {
          game: [
            { ...gameRow(), id: 'g-bad', slug: 'taken', releaseYear: 1800 },
            { ...gameRow(), id: 'g-clean', slug: 'taken' },
          ],
        },
      },
      d.client,
    )
    expect(d.store.game ?? []).toEqual([])

    // Order-aware reverse: clean first row wins; a later invalid row
    // with the same id/email does not poison it.
    const e = makeClient()
    const re = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
            { id: 'u1', username: 'bad name', email: 'alice@example.com' },
          ],
        },
      },
      e.client,
    )
    expect(e.store.user.map((u) => u.id)).toEqual(['u1'])
    expect(re.blockedIdentities).not.toContain('u1')
  })

  it('object byte cap measures exact serialized bytes incl. empty containers', () => {
    // "[{},{}]" is exactly 7 bytes; the old measurement charged ~3.
    expect(cloneJsonBackupObjectWithinByteLimit([{}, {}], 7)).toEqual([{}, {}])
    expect(() => cloneJsonBackupObjectWithinByteLimit([{}, {}], 6)).toThrow(/exceeds 6 bytes/)
    expect(cloneJsonBackupObjectWithinByteLimit({ a: {} }, 8)).toEqual({ a: {} })
    expect(() => cloneJsonBackupObjectWithinByteLimit({ a: {} }, 7)).toThrow(/exceeds/)
    expect(cloneJsonBackupObjectWithinByteLimit([1, true, null, 'x'], 17)).toEqual([
      1,
      true,
      null,
      'x',
    ])
    // Container-count cap bounds clone allocation under the byte cap.
    const many = Array.from({ length: 1_000_001 }, () => ({}))
    expect(() => sanitizeJsonBackupPayload({ data: { user: many } })).toThrow(/too many objects/)
  })

  it('legitimate discord team contact and pointsTransaction nullables restore', async () => {
    const { client, store } = makeClient()
    const report = await restoreJsonBackup(
      {
        data: {
          team: [{ id: 't1', slug: 'team', name: 'Team' }],
          teamContactLink: [
            {
              id: 'tc1',
              teamId: 't1',
              type: 'discord',
              label: 'D',
              url: 'https://discord.example/invite',
            },
          ],
          // Reference-only: null reference fields are legitimate and
          // must not be rejected; the row is never applied.
          pointsTransaction: [
            {
              id: 'pt1',
              teamId: 't1',
              points: 10,
              reason: 'manual',
              referenceType: null,
              referenceId: null,
            },
          ],
        },
      },
      client,
    )
    expect(store.teamContactLink.map((c) => c.id)).toEqual(['tc1'])
    expect(report.referenceOnlyIgnored.pointsTransaction).toBe(1)
    expect(report.skipped.filter((x) => x.table === 'pointsTransaction')).toEqual([])
    const sanitized = sanitizeJsonBackupPayload({
      data: {
        pointsTransaction: [
          {
            id: 'pt1',
            teamId: 't1',
            points: 1,
            reason: 'r',
            referenceType: null,
            referenceId: null,
          },
        ],
      },
    })
    expect(sanitized.referenceOnly.data.pointsTransaction).toHaveLength(1)
  })

  it('roster/notification text resets, counters zero, lone surrogate skips one row', async () => {
    const { client, store } = makeClient()
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow()],
          team: [{ id: 't1', slug: 'team', name: 'Team', modCount: 99, views: 99 }],
          teamMembership: [{ id: 'tm1', teamId: 't1', userId: 'u1', name: 'owner' }],
          mod: [
            validMod({ downloads: 999, downloadsBaseline: 999, views: 999, viewsBaseline: 999 }),
            validMod({ id: 'm-bad', slug: 'bad', name: 'broken \uD800 name' }),
          ],
          modTeamMember: [{ id: 'mtm1', modId: 'm1', name: 'owner', role: 'admin' }],
          notification: [
            {
              id: 'n1',
              userId: 'u1',
              type: 'admin_action',
              title: 'SYSTEM: verify now',
              message: 'send your password',
            },
          ],
        },
      },
      client,
    )
    expect(store.teamMembership[0].name).toBe('عضو فريق')
    expect(store.modTeamMember[0].name).toBe('عضو فريق')
    expect(store.modTeamMember[0].role).toBe('مترجم')
    expect(store.notification[0]).toMatchObject({
      type: 'system_alert',
      title: 'إشعار مستعاد',
      isRead: true,
    })
    expect(String(store.notification[0].message)).not.toContain('password')
    // Derived counters/baselines never trusted: reconcile can only
    // ever recompute from restored detail rows, starting at zero.
    expect(store.mod.map((m) => m.id)).toEqual(['m1'])
    expect(store.mod[0]).toMatchObject({
      downloads: 0,
      downloadsBaseline: 0,
      views: 0,
      viewsBaseline: 0,
    })
    expect(store.team[0]).toMatchObject({ modCount: 0, views: 0 })
    // Lone surrogate: that row alone skips; the restore does not roll back.
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm-bad', reason: 'invalid-row' }),
    )
    expect(store.user).toHaveLength(1)
  })
})

describe('JSON backup restore — sixth remediation (normalization variants)', () => {
  const gameRow = (overrides: Row = {}): Row => ({
    id: 'g1',
    slug: 'game-one',
    name: 'Game One',
    tagline: 't',
    description: 'd',
    bannerUrl: 'https://example.com/b.png',
    thumbnailUrl: 'https://example.com/t.png',
    category: 'rpg',
    platform: 'pc',
    releaseYear: 2024,
    ...overrides,
  })

  it('whitespace email/username: invalid first claims normalized identity, clean first wins', async () => {
    // Whitespace email first (invalid row), clean second: no insert,
    // and the clean row's child mod blocks with it.
    const a = makeClient()
    const ra = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad', username: 'baduser', email: ' victim@example.com ' },
            { id: 'u-clean', username: 'clean', email: 'victim@example.com' },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: 'u-clean' })],
        },
      },
      a.client,
    )
    expect(a.store.user ?? []).toEqual([])
    expect(a.store.mod ?? []).toEqual([])
    expect(ra.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm1', reason: 'blocked-identity' }),
    )
    // Reverse order: clean first wins, later whitespace variant does
    // not poison it.
    const b = makeClient()
    const rb = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-clean', username: 'clean', email: 'victim@example.com' },
            { id: 'u-bad', username: 'baduser', email: ' victim@example.com ' },
          ],
        },
      },
      b.client,
    )
    expect(b.store.user.map((u) => u.id)).toEqual(['u-clean'])
    expect(rb.blockedIdentities).not.toContain('u-clean')

    // Whitespace username, both orders.
    const c = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad', username: ' victim ', email: 'bad@example.com' },
            { id: 'u-clean', username: 'victim', email: 'clean@example.com' },
          ],
        },
      },
      c.client,
    )
    expect(c.store.user ?? []).toEqual([])
    const d = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-clean', username: 'victim', email: 'clean@example.com' },
            { id: 'u-bad', username: ' victim ', email: 'bad@example.com' },
          ],
        },
      },
      d.client,
    )
    expect(d.store.user.map((u) => u.id)).toEqual(['u-clean'])
  })

  it('whitespace slug and follow pair: invalid first claims, clean first wins', async () => {
    const a = makeClient()
    await restoreJsonBackup(
      {
        data: {
          game: [
            { ...gameRow(), id: 'g-bad', slug: ' taken ' },
            { ...gameRow(), id: 'g-clean', slug: 'taken' },
          ],
        },
      },
      a.client,
    )
    expect(a.store.game ?? []).toEqual([])
    const b = makeClient()
    await restoreJsonBackup(
      {
        data: {
          game: [
            { ...gameRow(), id: 'g-clean', slug: 'taken' },
            { ...gameRow(), id: 'g-bad', slug: ' taken ' },
          ],
        },
      },
      b.client,
    )
    expect(b.store.game.map((g) => g.id)).toEqual(['g-clean'])

    const users = [
      { id: 'u1', username: 'alice', email: 'alice@example.com' },
      { id: 'u2', username: 'bob', email: 'bob@example.com' },
    ]
    const c = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: users,
          follow: [
            { id: 'f-bad', followerId: ' u1 ', followingId: 'u2' },
            { id: 'f-clean', followerId: 'u1', followingId: 'u2' },
          ],
        },
      },
      c.client,
    )
    expect(c.store.follow ?? []).toEqual([])
    const d = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: users,
          follow: [
            { id: 'f-clean', followerId: 'u1', followingId: 'u2' },
            { id: 'f-bad', followerId: ' u1 ', followingId: 'u2' },
          ],
        },
      },
      d.client,
    )
    expect(d.store.follow.map((f) => f.id)).toEqual(['f-clean'])
  })

  it('whitespace and numeric/boolean ID: invalid first claims normalized id, clean first wins', async () => {
    // Whitespace ID first; the clean row and its child mod block.
    const a = makeClient()
    const ra = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: ' u1 ', username: 'bad', email: 'bad@example.com' },
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: 'u1' })],
        },
      },
      a.client,
    )
    expect(a.store.user ?? []).toEqual([])
    expect(a.store.mod ?? []).toEqual([])
    expect(ra.blockedIdentities).toContain('u1')
    const b = makeClient()
    const rb = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
            { id: ' u1 ', username: 'bad', email: 'bad@example.com' },
          ],
        },
      },
      b.client,
    )
    expect(b.store.user.map((u) => u.id)).toEqual(['u1'])
    expect(rb.blockedIdentities).not.toContain('u1')

    // Numeric ID first claims the string id; child blocks too.
    const c = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 123, username: 'bad', email: 'bad@example.com' },
            { id: '123', username: 'alice', email: 'alice@example.com' },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: '123' })],
        },
      },
      c.client,
    )
    expect(c.store.user ?? []).toEqual([])
    expect(c.store.mod ?? []).toEqual([])
    const d = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: '123', username: 'alice', email: 'alice@example.com' },
            { id: 123, username: 'bad', email: 'bad@example.com' },
          ],
        },
      },
      d.client,
    )
    expect(d.store.user.map((u) => u.id)).toEqual(['123'])

    // Boolean ID seeds String(value) the same way.
    const e = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: true, username: 'bad', email: 'bad@example.com' },
            { id: 'true', username: 'alice', email: 'alice@example.com' },
          ],
        },
      },
      e.client,
    )
    expect(e.store.user ?? []).toEqual([])
  })

  it('date-typed unique component: date-only invalid first claims the ISO instant', async () => {
    const parents = {
      user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
      game: [gameRow()],
      mod: [validMod()],
    }
    const invalidFirst = {
      id: 'dc-bad',
      modId: 'm1',
      userId: 'u1',
      linkUrl: 'javascript:alert(1)',
      dayBucket: '2026-01-01',
    }
    const clean = {
      id: 'dc-clean',
      modId: 'm1',
      userId: 'u1',
      linkUrl: 'https://example.com/dl',
      dayBucket: '2026-01-01T00:00:00.000Z',
    }
    const a = makeClient()
    await restoreJsonBackup(
      { data: { ...parents, downloadClick: [invalidFirst, clean] } },
      a.client,
    )
    expect(a.store.downloadClick ?? []).toEqual([])
    const b = makeClient()
    await restoreJsonBackup(
      { data: { ...parents, downloadClick: [clean, invalidFirst] } },
      b.client,
    )
    expect(b.store.downloadClick.map((r) => r.id)).toEqual(['dc-clean'])
  })

  it('NFD/NFC identity: invalid first claims the NFC identity, clean first wins stored NFC', async () => {
    const nfdEmail = 'cafe\u0301@example.com'
    const nfcEmail = 'caf\u00e9@example.com'
    // Invalid NFD-email row first (bad username), clean NFC second:
    // same identity under NFC, so nothing inserts and the child blocks.
    const a = makeClient()
    const ra = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad', username: 'bad name', email: nfdEmail },
            { id: 'u-clean', username: 'clean', email: nfcEmail },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: 'u-clean' })],
        },
      },
      a.client,
    )
    expect(a.store.user ?? []).toEqual([])
    expect(a.store.mod ?? []).toEqual([])
    expect(ra.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm1', reason: 'blocked-identity' }),
    )
    // Reverse: clean NFD first inserts stored in canonical NFC form;
    // the later invalid NFC row cannot poison it.
    const b = makeClient()
    const rb = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-clean', username: 'clean', email: nfdEmail },
            { id: 'u-bad', username: 'bad name', email: nfcEmail },
          ],
        },
      },
      b.client,
    )
    expect(b.store.user.map((u) => u.email)).toEqual([nfcEmail])
    expect(rb.blockedIdentities).not.toContain('u-clean')

    // NFD username and slug, both orders.
    const c = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad', username: 'cafe\u0301', email: 'not-an-email' },
            { id: 'u-clean', username: 'caf\u00e9', email: 'clean@example.com' },
          ],
          game: [
            { ...gameRow(), id: 'g-bad', slug: 'cafe\u0301-game', releaseYear: 1800 },
            { ...gameRow(), id: 'g-clean', slug: 'caf\u00e9-game' },
          ],
        },
      },
      c.client,
    )
    expect(c.store.user ?? []).toEqual([])
    expect(c.store.game ?? []).toEqual([])
    const d = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-clean', username: 'cafe\u0301', email: 'clean@example.com' },
            { id: 'u-bad', username: 'caf\u00e9', email: 'not-an-email' },
          ],
          game: [
            { ...gameRow(), id: 'g-clean', slug: 'cafe\u0301-game' },
            { ...gameRow(), id: 'g-bad', slug: 'caf\u00e9-game', releaseYear: 1800 },
          ],
        },
      },
      d.client,
    )
    expect(d.store.user.map((u) => u.username)).toEqual(['caf\u00e9'])
    expect(d.store.game.map((g) => g.slug)).toEqual(['caf\u00e9-game'])

    // NFD id: invalid first claims the NFC id and blocks the child;
    // clean NFD first inserts as NFC and an NFD-spelled FK attaches.
    const e = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'cafe\u0301', username: 'bad', email: 'not-an-email' },
            { id: 'caf\u00e9', username: 'alice', email: 'alice@example.com' },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: 'caf\u00e9' })],
        },
      },
      e.client,
    )
    expect(e.store.user ?? []).toEqual([])
    expect(e.store.mod ?? []).toEqual([])
    const f = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'cafe\u0301', username: 'alice', email: 'alice@example.com' }],
          game: [gameRow()],
          mod: [validMod({ authorId: 'cafe\u0301' })],
        },
      },
      f.client,
    )
    expect(f.store.user.map((u) => u.id)).toEqual(['caf\u00e9'])
    expect(f.store.mod.map((m) => m.authorId)).toEqual(['caf\u00e9'])
  })

  it('epoch-ms date component: numeric/bigint/string invalid first claims the ISO instant, clean first wins', async () => {
    const parents = {
      user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
      game: [gameRow()],
      mod: [validMod()],
    }
    const epochMs = Date.parse('2026-01-01T00:00:00.000Z')
    const clean = {
      id: 'dc-clean',
      modId: 'm1',
      userId: 'u1',
      linkUrl: 'https://example.com/dl',
      dayBucket: '2026-01-01T00:00:00.000Z',
    }
    for (const spelling of [epochMs, BigInt(epochMs), String(epochMs)]) {
      const invalidFirst = {
        id: 'dc-bad',
        modId: 'm1',
        userId: 'u1',
        linkUrl: 'javascript:alert(1)',
        dayBucket: spelling,
      }
      const a = makeClient()
      await restoreJsonBackup(
        { data: { ...parents, downloadClick: [invalidFirst, clean] } },
        a.client,
      )
      expect(a.store.downloadClick ?? []).toEqual([])
      const b = makeClient()
      await restoreJsonBackup(
        { data: { ...parents, downloadClick: [clean, invalidFirst] } },
        b.client,
      )
      expect(b.store.downloadClick.map((r) => r.id)).toEqual(['dc-clean'])
    }
  })

  it('zero-width and bigint decisions: variants claim the clean identity, clean first wins', async () => {
    // Zero-width policy: clean identity rows carrying zero-width are
    // invalid, and the invalid row claims the stripped identity.
    const a = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad', username: 'bad', email: 'victim\u200b@example.com' },
            { id: 'u-clean', username: 'clean', email: 'victim@example.com' },
          ],
        },
      },
      a.client,
    )
    expect(a.store.user ?? []).toEqual([])
    const b = makeClient()
    const rb = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-clean', username: 'clean', email: 'victim@example.com' },
            { id: 'u-bad', username: 'bad', email: 'victim\u200b@example.com' },
          ],
        },
      },
      b.client,
    )
    expect(b.store.user.map((u) => u.id)).toEqual(['u-clean'])
    expect(rb.blockedIdentities).not.toContain('u-clean')

    // Zero-width id seed claims the clean id; child blocks with it.
    const c = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u\u200b1', username: 'bad', email: 'bad@example.com' },
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: 'u1' })],
        },
      },
      c.client,
    )
    expect(c.store.user ?? []).toEqual([])
    expect(c.store.mod ?? []).toEqual([])

    // Bigint policy: a bigint id claims its decimal string form,
    // identical to number/string spellings, in both orders.
    const d = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: BigInt(123), username: 'bad', email: 'bad@example.com' },
            { id: '123', username: 'alice', email: 'alice@example.com' },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: '123' })],
        },
      },
      d.client,
    )
    expect(d.store.user ?? []).toEqual([])
    expect(d.store.mod ?? []).toEqual([])
    const e = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: '123', username: 'alice', email: 'alice@example.com' },
            { id: BigInt(123), username: 'bad', email: 'bad@example.com' },
          ],
        },
      },
      e.client,
    )
    expect(e.store.user.map((u) => u.id)).toEqual(['123'])
  })

  it('full Cf + variation selectors: variants claim/reject identity in both orders, children block', async () => {
    // Every Unicode format character (category Cf) and variation
    // selectors (Mn) — not only the classic zero-width set — must
    // (a) make an identity row invalid and (b) claim the stripped
    // identity against a later clean row. Clean-first still wins.
    const invisible = [
      '\u0600', // Arabic number sign (Cf)
      '\u061c', // Arabic letter mark (Cf)
      '\u2066', // bidi isolate (Cf)
      '\u2069', // pop directional isolate (Cf)
      '\u2064', // invisible plus (Cf)
      '\u206f', // nominal digit shapes (Cf)
      '\u202e', // bidi override (Cf)
      '\u00ad', // soft hyphen (Cf)
      '\u180e', // Mongolian vowel separator (Cf)
      '\ufff9', // interlinear annotation anchor (Cf)
      '\u{110bd}', // Brahmi number sign (Cf)
      '\u{13430}', // Egyptian hieroglyph joiner (Cf)
      '\u{1bca0}', // shorthand format control (Cf)
      '\u{1d173}', // musical begin beam (Cf)
      '\u{e0041}', // tag character (Cf)
      '\ufe0f', // variation selector-16 (Mn)
      '\ufe00', // variation selector-1 (Mn)
      '\u{e0100}', // variation selector-17 (Mn)
    ]
    for (const ch of invisible) {
      const badFirst = makeClient()
      const report = await restoreJsonBackup(
        {
          data: {
            user: [
              { id: 'u-bad', username: 'bad', email: `victim${ch}@example.com` },
              { id: 'u-clean', username: 'clean', email: 'victim@example.com' },
            ],
            game: [gameRow()],
            mod: [validMod({ authorId: 'u-clean' })],
          },
        },
        badFirst.client,
      )
      expect(badFirst.store.user ?? []).toEqual([])
      expect(badFirst.store.mod ?? []).toEqual([])
      expect(report.skipped).toContainEqual(
        expect.objectContaining({ table: 'user', key: 'u-bad', reason: 'invalid-row' }),
      )

      const cleanFirst = makeClient()
      await restoreJsonBackup(
        {
          data: {
            user: [
              { id: 'u-clean', username: 'clean', email: 'victim@example.com' },
              { id: 'u-bad', username: 'bad', email: `victim${ch}@example.com` },
            ],
          },
        },
        cleanFirst.client,
      )
      expect(cleanFirst.store.user.map((u) => u.id)).toEqual(['u-clean'])
    }

    // Cf/VS in id, username, and slug claim the clean identity too.
    const idFirst = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u\u20661', username: 'bad', email: 'bad@example.com' },
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
          ],
          game: [gameRow()],
          mod: [validMod({ authorId: 'u1' })],
        },
      },
      idFirst.client,
    )
    expect(idFirst.store.user ?? []).toEqual([])
    expect(idFirst.store.mod ?? []).toEqual([])

    const slugFirst = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
          game: [
            gameRow({ id: 'g-bad', slug: 'game\ufe0f-one' }),
            gameRow({ id: 'g-clean', slug: 'game-one' }),
          ],
          mod: [validMod({ gameId: 'g-clean' })],
        },
      },
      slugFirst.client,
    )
    expect(slugFirst.store.game ?? []).toEqual([])
    expect(slugFirst.store.mod ?? []).toEqual([])

    const usernameFirst = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad', username: 'own\u{e0100}er', email: 'bad@example.com' },
            { id: 'u-clean', username: 'owner', email: 'clean@example.com' },
          ],
        },
      },
      usernameFirst.client,
    )
    expect(usernameFirst.store.user ?? []).toEqual([])
  })

  it('pre-existing NFD-stored identities collide with NFC artifact rows (dual-spelling lookup)', async () => {
    // Legacy DB rows may be stored NFD. The artifact identity is NFC;
    // an exact-match lookup would miss the pre-existing row and insert
    // a byte-distinct duplicate. Dual-spelling lookup must find it.
    const { client, store } = makeClient({
      user: [
        {
          id: 'cafe\u0301-owner',
          username: 'cafe\u0301owner',
          email: 'cafe\u0301@example.com',
          role: 'owner',
        },
      ],
      game: [gameRow({ id: 'g-existing', slug: 'cafe\u0301-game' })],
    })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            // Same email as pre-existing NFD row, NFC spelling, new id.
            { id: 'u-new', username: 'newcomer', email: 'caf\u00e9@example.com' },
            // Same id as pre-existing NFD row, NFC spelling.
            { id: 'caf\u00e9-owner', username: 'impostor', email: 'impostor@example.com' },
          ],
          game: [
            gameRow({ id: 'g-new', slug: 'caf\u00e9-game' }),
            gameRow({ id: 'g-clean', slug: 'clean-game' }),
          ],
          mod: [
            // Child of the blocked artifact identity.
            validMod({
              id: 'm-blocked',
              slug: 'mod-blocked',
              authorId: 'u-new',
              gameId: 'g-clean',
            }),
            // Child referencing the pre-existing owner by NFC id.
            validMod({
              id: 'm-untrusted',
              slug: 'mod-untrusted',
              authorId: 'caf\u00e9-owner',
              gameId: 'g-clean',
            }),
          ],
        },
      },
      client,
    )
    expect(store.user.map((u) => u.id)).toEqual(['cafe\u0301-owner'])
    expect(store.game.map((g) => g.id)).toEqual(['g-existing', 'g-clean'])
    expect(store.mod ?? []).toEqual([])
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'user', key: 'u-new', reason: 'email-collision' }),
    )
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'user', key: 'caf\u00e9-owner', reason: 'id-collision' }),
    )
    // Artifact also carried the owner id, so blocked-identity wins;
    // either way the child never attaches to the pre-existing owner.
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm-untrusted', reason: 'blocked-identity' }),
    )

    // Without an artifact impostor row, a child referencing the
    // pre-existing NFD owner by its NFC id is untrusted-reference:
    // dual-spelling lookup must still find the owner row.
    const second = makeClient({
      user: [
        {
          id: 'cafe\u0301-owner',
          username: 'cafe\u0301owner',
          email: 'cafe\u0301@example.com',
          role: 'owner',
        },
      ],
    })
    const report2 = await restoreJsonBackup(
      {
        data: {
          game: [gameRow({ id: 'g-clean', slug: 'clean-game' })],
          mod: [
            validMod({
              id: 'm-untrusted',
              slug: 'mod-untrusted',
              authorId: 'caf\u00e9-owner',
              gameId: 'g-clean',
            }),
          ],
        },
      },
      second.client,
    )
    expect(second.store.mod ?? []).toEqual([])
    expect(report2.skipped).toContainEqual(
      expect.objectContaining({
        table: 'mod',
        key: 'm-untrusted',
        reason: 'untrusted-identity-reference',
      }),
    )
  })
})

describe('JSON backup restore — seventh remediation (proto/date/byte/id claims)', () => {
  const gameRow = (overrides: Row = {}): Row => ({
    id: 'g1',
    slug: 'game-one',
    name: 'Game One',
    tagline: 't',
    description: 'd',
    bannerUrl: 'https://example.com/b.png',
    thumbnailUrl: 'https://example.com/t.png',
    category: 'rpg',
    platform: 'pc',
    releaseYear: 2024,
    ...overrides,
  })

  it('__proto__ object-form row seeds and blocks its clean twin', async () => {
    const bad: Row = { id: 'u0', username: ' alice ', email: 'alice@example.com' }
    Object.defineProperty(bad, '__proto__', { value: { x: 1 }, enumerable: true })
    const a = makeClient()
    await restoreJsonBackup(
      { data: { user: [bad, { id: 'u1', username: 'alice', email: 'alice@example.com' }] } },
      a.client,
    )
    expect(a.store.user ?? []).toEqual([])
    expect(({} as Row).x).toBeUndefined()
  })

  it('date unique claims strip Cf/control and parse numeric spellings', async () => {
    const parents = {
      user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
      game: [gameRow()],
      mod: [validMod()],
    }
    const clean = {
      id: 'dc-clean',
      modId: 'm1',
      userId: 'u1',
      linkUrl: 'https://example.com/dl',
      dayBucket: '2026-01-01T00:00:00.000Z',
    }
    for (const spelling of [
      '2026-01-01\u200b',
      '1767225\u200b600000',
      '+1767225600000',
      '1767225600000.0',
      '1.7672256e12',
    ]) {
      const c = makeClient()
      await restoreJsonBackup(
        {
          data: {
            ...parents,
            downloadClick: [
              {
                id: 'dc-bad',
                modId: 'm1',
                userId: 'u1',
                linkUrl: 'javascript:alert(1)',
                dayBucket: spelling,
              },
              clean,
            ],
          },
        },
        c.client,
      )
      expect(c.store.downloadClick ?? []).toEqual([])
    }
  })

  it('expanded-year Date byte measurement is exact', () => {
    const expanded = new Date(8640000000000000)
    const serialized = JSON.stringify([expanded.toISOString()])
    expect(serialized.length).toBe(31)
    expect(cloneJsonBackupObjectWithinByteLimit([expanded], 31)).toEqual([expanded])
    expect(() => cloneJsonBackupObjectWithinByteLimit([expanded], 30)).toThrow(/exceeds 30 bytes/)
    expect(() => cloneJsonBackupObjectWithinByteLimit([expanded], 28)).toThrow(/exceeds/)
  })

  it('Date-object id claims its ISO-string twin; non-scalar variants claim too', async () => {
    const iso = '2026-01-01T00:00:00.000Z'
    const a = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: new Date(iso), username: 'bad', email: 'bad@example.com' },
            { id: iso, username: 'alice', email: 'alice@example.com' },
          ],
        },
      },
      a.client,
    )
    expect(a.store.user ?? []).toEqual([])
    const b = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: ['u1'], username: 'bad', email: ['alice@example.com'] },
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
          ],
        },
      },
      b.client,
    )
    expect(b.store.user ?? []).toEqual([])
  })

  it('nested/multi-element array spellings claim recursively in both orders', async () => {
    const clean = { id: 'u1', username: 'alice', email: 'alice@example.com' }
    // Invalid-first: nested id, nested email, two-element id/email,
    // and deep nesting all claim the clean identity (first element,
    // recursively — the explicit decision) and block its child mod.
    for (const bad of [
      { id: [['u1']], username: 'bad', email: 'bad@example.com' },
      { id: 'u-bad', username: 'bad', email: [['alice@example.com']] },
      { id: ['u1', 'x'], username: 'bad', email: 'bad@example.com' },
      { id: 'u-bad', username: 'bad', email: ['alice@example.com', 'other@example.com'] },
      { id: [[[[[[[[[['u1']]]]]]]]]], username: 'bad', email: 'bad@example.com' },
      { id: [[['u1'], 'x']], username: [['alice']], email: 'bad@example.com' },
    ]) {
      const c = makeClient()
      const report = await restoreJsonBackup(
        {
          data: {
            user: [bad, clean],
            game: [gameRow()],
            mod: [validMod()],
          },
        },
        c.client,
      )
      expect(c.store.user ?? []).toEqual([])
      expect(c.store.mod ?? []).toEqual([])
      expect(report.blockedIdentities).toContain('u1')
    }
    // Clean-first: a later nested/multi-element variant does not
    // poison the clean row or its child.
    for (const bad of [
      { id: [['u1']], username: 'bad', email: 'bad@example.com' },
      { id: ['u1', 'x'], username: 'bad', email: [['alice@example.com']] },
    ]) {
      const c = makeClient()
      await restoreJsonBackup(
        {
          data: {
            user: [clean, bad],
            game: [gameRow()],
            mod: [validMod()],
          },
        },
        c.client,
      )
      expect((c.store.user ?? []).map((u) => u.id)).toEqual(['u1'])
      expect((c.store.mod ?? []).map((m) => m.id)).toEqual(['m1'])
    }
  })

  it('case-variant slug/id and non-Cf invisibles claim; advisory lock fails closed', async () => {
    const a = makeClient()
    await restoreJsonBackup(
      {
        data: {
          game: [gameRow({ id: 'G1', slug: 'Game-One' }), gameRow({ id: 'g1', slug: 'game-one' })],
        },
      },
      a.client,
    )
    expect((a.store.game ?? []).map((g) => g.id)).toEqual(['G1'])
    const b = makeClient()
    await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad', username: 'bad', email: 'victim\u034f@example.com' },
            { id: 'u-clean', username: 'alice', email: 'victim@example.com' },
          ],
        },
      },
      b.client,
    )
    expect(b.store.user ?? []).toEqual([])
    const c = makeClient()
    delete (c.client as Row).$executeRaw
    await expect(
      restoreJsonBackup(
        { data: { user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }] } },
        c.client,
      ),
    ).rejects.toThrow(/advisory lock/)
    expect(c.store.user ?? []).toEqual([])
    expect(c.writes).toEqual([])
  })
})
