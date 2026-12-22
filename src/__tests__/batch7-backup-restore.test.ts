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
    createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates: boolean }) => {
      writes.push(name)
      const rows = ensure(name)
      let count = 0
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
        count += 1
      }
      return { count }
    },
  })
  const client: Record<string, unknown> = {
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
    const { client, store } = makeClient({
      game: [{ id: 'g1', slug: 'game', name: 'Game' }],
    })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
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
    const original = (failing.client.mod as { createMany: unknown }).createMany
    ;(failing.client.mod as { createMany: unknown }).createMany = async () => {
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
    ;(failing.client.mod as { createMany: unknown }).createMany = original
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
      game: [gameRow()],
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
              provider: 'x',
              originalUrl: 'https://e/x',
            },
            {
              id: 'ua2',
              userId: 'u1',
              modId: 'm-evil',
              kind: 'image',
              provider: 'x',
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
      createMany: (a: unknown) => Promise<{ count: number }>
    }
    const realCreate = gameDelegate.createMany
    gameDelegate.createMany = async () => ({ count: 0 })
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
    gameDelegate.createMany = realCreate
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
              targetType: 'mod',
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
})
