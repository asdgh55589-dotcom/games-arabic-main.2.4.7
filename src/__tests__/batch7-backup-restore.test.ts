/**
 * batch7-backup-restore.test.ts — Batch 7 Scope A, Option A
 *
 * Actual restore behavior, not just sanitizer output: restore is
 * insert-only and collision-safe, operational configuration is
 * reference-only and never applied, per-field types are validated,
 * and a failure rolls the whole transaction back.
 */
jest.mock('@/lib/db', () => ({ db: {} }))

import {
  JSON_BACKUP_DELEGATES,
  JSON_BACKUP_EXCLUDED_DELEGATES,
  JSON_BACKUP_REFERENCE_ONLY_DELEGATES,
  JSON_BACKUP_RESTORABLE_DELEGATES,
  JSON_BACKUP_RESTORE_LIMITS,
  type JsonBackupRestoreClient,
  restoreJsonBackup,
  sanitizeJsonBackupPayload,
} from '@/lib/backup'

type Row = Record<string, unknown>

/** In-memory Prisma-like client with transactional rollback. */
function makeClient(seed: Record<string, Row[]> = {}) {
  const store: Record<string, Row[]> = {}
  const ensure = (name: string) => {
    if (!store[name]) store[name] = []
    return store[name]
  }
  for (const [name, rows] of Object.entries(seed)) ensure(name).push(...rows.map((r) => ({ ...r })))
  const writes: string[] = []
  const delegate = (name: string) => ({
    findMany: async (args?: { select?: Record<string, boolean> }) => {
      const rows = ensure(name)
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
        const duplicate = rows.some((r) => (r.id ?? r.userId) === key)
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
          tierRule: [{ id: 't1', tier: 1, requiredMods: 0, requiredDownloads: 0 }],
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

  it('type confusion is dropped, never coerced; invalid identity rows are skipped', async () => {
    const { client, store } = makeClient()
    const clean = sanitizeJsonBackupPayload({
      data: {
        user: [
          { id: 42, username: 'numeric', email: 'n@example.com' },
          { id: 'u1', username: 'alice', email: ['owner@example.com'] },
          { id: 'u2', username: 'bob', email: 'bob@example.com', joinedAt: 'not-a-date' },
        ],
        mod: [
          {
            id: 'm1',
            name: 'Mod',
            downloads: '999999',
            rating: 'five',
            isFeatured: 'yes',
            views: 12.5,
            fileSize: { bytes: 1 },
            tags: ['nested', 'array'],
          },
        ],
      },
    })
    expect(clean.data.user[0].id).toBeUndefined()
    expect(clean.data.user[1].email).toBeUndefined()
    expect(clean.data.user[2].joinedAt).toBeUndefined()
    expect(clean.data.mod[0]).toEqual({ id: 'm1', name: 'Mod' })

    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 42, username: 'numeric', email: 'n@example.com' },
            { id: 'u1', username: 'alice', email: ['owner@example.com'] },
          ],
        },
      },
      client,
    )
    expect(store.user).toEqual([])
    expect(report.skipped.map((s) => s.reason)).toContain('missing-primary-key')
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
      user: [{ id: 'u1', username: 'alice', email: 'alice@example.com' }],
      game: [{ id: 'g1', slug: 'game', name: 'Game' }],
    })
    const report = await restoreJsonBackup(
      {
        data: {
          mod: [
            // Optional sectionId points at reference-only config that
            // does not exist in the target: nulled, row still inserts.
            { id: 'm1', name: 'Mod', authorId: 'u1', gameId: 'g1', sectionId: 'sec-missing' },
            // Required parent missing: skipped, not fatal.
            { id: 'm2', name: 'Orphan', authorId: 'ghost', gameId: 'g1' },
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
    expect(report.skipped).toContainEqual({ table: 'mod', key: 'm2', reason: 'missing-parent' })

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
            game: [{ id: 'g9', slug: 'g9', name: 'G9' }],
            mod: [{ id: 'm9', name: 'M9', authorId: 'u9', gameId: 'g9' }],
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
    expect(clean.data.user[0].username).toBeUndefined()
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
