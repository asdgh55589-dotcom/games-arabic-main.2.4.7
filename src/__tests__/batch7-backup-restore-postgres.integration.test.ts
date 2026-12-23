/**
 * batch7-backup-restore-postgres.integration.test.ts — Batch 7 Scope A
 *
 * Real-PostgreSQL restore integration test. Skipped unless
 * BACKUP_RESTORE_PG_TEST_URL points at a throwaway local database
 * (host must be 127.0.0.1 or localhost; anything else fails the suite
 * rather than touching a real database). Prepare it with:
 *
 *   initdb /tmp/pgdata && pg_ctl -D /tmp/pgdata -o '-p 55432' start
 *   createdb -h 127.0.0.1 -p 55432 backup_restore_test
 *   DATABASE_URL=postgresql://postgres@127.0.0.1:55432/backup_restore_test \
 *   DIRECT_URL=postgresql://postgres@127.0.0.1:55432/backup_restore_test \
 *     npx prisma migrate deploy
 *   BACKUP_RESTORE_PG_TEST_URL=postgresql://postgres@127.0.0.1:55432/backup_restore_test \
 *     npx jest src/__tests__/batch7-backup-restore-postgres.integration.test.ts
 */
// restoreJsonBackup is always called with the explicit throwaway
// client below; mock the app singleton so importing backup.ts does
// not require DATABASE_URL when this suite is skipped.
jest.mock('@/lib/db', () => ({ db: {} }))

import { PrismaClient } from '@prisma/client'
import { type JsonBackupRestoreClient, restoreJsonBackup } from '@/lib/backup'

const testUrl = process.env.BACKUP_RESTORE_PG_TEST_URL
// CI sets BACKUP_RESTORE_PG_REQUIRED=1: a missing URL there must fail
// loudly, never silently skip the whole PostgreSQL suite green.
if (!testUrl && process.env.BACKUP_RESTORE_PG_REQUIRED === '1') {
  throw new Error('BACKUP_RESTORE_PG_TEST_URL is required but not set; refusing to skip')
}
const describePg = testUrl ? describe : describe.skip

describePg('JSON backup restore — throwaway PostgreSQL', () => {
  let prisma: PrismaClient
  const client = () => prisma as unknown as JsonBackupRestoreClient

  beforeAll(async () => {
    const url = new URL(testUrl as string)
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) {
      throw new Error(`refusing non-local test database host: ${url.hostname}`)
    }
    // Test-only client against the throwaway database above; app code
    // always uses the @/lib/db singleton.
    prisma = new PrismaClient({ datasourceUrl: testUrl })
    await prisma.$connect()
    // Clean slate for the tables this suite touches, children first.
    await prisma.tierHistory.deleteMany()
    await prisma.notification.deleteMany()
    await prisma.endorsement.deleteMany()
    await prisma.teamAchievement.deleteMany()
    await prisma.achievement.deleteMany()
    await prisma.modComment.deleteMany()
    await prisma.category.deleteMany()
    await prisma.report.deleteMany()
    await prisma.modFileLink.deleteMany()
    await prisma.modFile.deleteMany()
    await prisma.downloadClick.deleteMany()
    await prisma.uploadAsset.deleteMany()
    await prisma.news.deleteMany()
    await prisma.mod.deleteMany()
    await prisma.team.deleteMany()
    await prisma.game.deleteMany()
    await prisma.siteSetting.deleteMany()
    await prisma.quotaPolicy.deleteMany()
    await prisma.user.deleteMany()
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  const game = (overrides: Record<string, unknown> = {}) => ({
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
  const mod = (overrides: Record<string, unknown> = {}) => ({
    id: 'm1',
    slug: 'mod-one',
    name: 'Mod One',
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
    ...overrides,
  })

  it('identity collisions, unique conflicts, invalid rows, resets, config isolation', async () => {
    await prisma.user.create({
      data: { id: 'owner1', username: 'owner', email: 'owner@example.com', role: 'owner' },
    })
    await prisma.game.create({ data: game({ id: 'g-existing' }) as never })
    await prisma.siteSetting.create({
      data: { id: 'ss0', key: 'maintenance_enabled', value: 'false' },
    })
    await prisma.quotaPolicy.create({ data: { id: 'q0', rank: 'member', uploadsPerDay: 5 } })

    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'evil1', username: 'notowner', email: 'owner@example.com' },
            { id: 'u1', username: 'alice', email: 'alice@example.com' },
            { id: 'u2', username: 'bad email', email: 'not-an-email' },
          ],
          game: [game({ id: 'g-artifact' }), game({ id: 'g2', slug: 'game-two' })],
          team: [{ id: 't1', slug: 'team', name: 'Team', isOfficial: true }],
          mod: [
            mod({ id: 'm-evil', slug: 'evil', authorId: 'evil1', workflowStatus: 'PUBLISHED' }),
            mod({ id: 'm-owner', slug: 'owner-mod', authorId: 'owner1' }),
            mod({ id: 'm-child', slug: 'child', gameId: 'g-artifact' }),
            mod({
              id: 'm1',
              gameId: 'g2',
              teamId: 't1',
              workflowStatus: 'PUBLISHED',
              isFeatured: true,
              translationType: 'official',
              downloads: 99999,
            }),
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
              id: 'n1',
              slug: 'news',
              title: 'News',
              authorId: 'u1',
              isSticky: true,
              visible: true,
            },
          ],
          modFile: [
            { id: 'mf1', modId: 'm1', title: 'F', version: '1', fileSize: '1', fileFormat: 'zip' },
          ],
          modFileLink: [
            {
              id: 'l1',
              fileId: 'mf1',
              url: 'https://e/f',
              bytes: '9223372036854775807',
              uploadedBy: 'u1',
            },
            { id: 'l2', fileId: 'mf1', url: 'https://e/g', bytes: '9223372036854775808' },
          ],
          report: [
            { id: 'r1', targetType: 'mod', reason: 'spam', status: 'bogus', reporterId: 'u1' },
            {
              id: 'r2',
              targetType: 'mod',
              targetModId: 'm1',
              reason: 'spam',
              reporterId: 'u1',
              status: 'resolved',
              actionTaken: 'perm_ban',
              fraudScore: 0.9,
            },
          ],
          // Operational config smuggled into data: never applied.
          siteSetting: [{ id: 'ss1', key: 'maintenance_enabled', value: 'true' }],
          quotaPolicy: [{ id: 'q1', rank: 'member', uploadsPerDay: 1000000 }],
        },
      },
      client(),
    )

    const users = await prisma.user.findMany({ orderBy: { id: 'asc' } })
    expect(users.map((u) => u.id)).toEqual(['owner1', 'u1'])
    expect(users[0].role).toBe('owner')
    expect(users[1].role).toBe('member')
    const mods = await prisma.mod.findMany()
    expect(mods.map((m) => m.id)).toEqual(['m1'])
    expect(mods[0].workflowStatus).toBe('DRAFT')
    expect(mods[0].isFeatured).toBe(false)
    expect(mods[0].translationType).toBe('unofficial')
    expect(mods[0].downloads).toBe(0)
    const news = await prisma.news.findMany()
    expect(news.map((n) => n.id)).toEqual(['n1'])
    expect(news[0].visible).toBe(false)
    expect(news[0].isSticky).toBe(false)
    expect((await prisma.team.findUnique({ where: { id: 't1' } }))?.isOfficial).toBe(false)
    expect(await prisma.modFileLink.count()).toBe(1)
    const reports = await prisma.report.findMany()
    expect(reports.map((r) => r.id)).toEqual(['r2'])
    expect(reports[0].status).toBe('new')
    expect(reports[0].actionTaken).toBeNull()
    expect(reports[0].fraudScore).toBe(0)
    expect(
      (await prisma.siteSetting.findUnique({ where: { key: 'maintenance_enabled' } }))?.value,
    ).toBe('false')
    expect(
      (await prisma.quotaPolicy.findUnique({ where: { rank: 'member' } }))?.uploadsPerDay,
    ).toBe(5)
    const byKey = Object.fromEntries(report.skipped.map((s) => [`${s.table}:${s.key}`, s.reason]))
    expect(byKey['mod:m-evil']).toBe('blocked-identity')
    expect(byKey['mod:m-owner']).toBe('untrusted-identity-reference')
    expect(byKey['mod:m-child']).toBe('dependency-blocked')
    expect(byKey['game:g-artifact']).toBe('unique-collision')
    expect(byKey['report:r1']).toBe('invalid-row')
    expect(byKey['modFileLink:l2']).toBe('invalid-row')
    expect(report.referenceOnlyIgnored.siteSetting).toBe(1)
  })

  it('genuine database failure rolls back the whole transaction', async () => {
    const wrap = (target: JsonBackupRestoreClient): JsonBackupRestoreClient =>
      new Proxy(target, {
        get(t, prop, receiver) {
          if (prop === '$transaction') {
            return (fn: (tx: JsonBackupRestoreClient) => Promise<unknown>) =>
              (t.$transaction as (f: typeof fn) => Promise<unknown>)((tx) => fn(wrap(tx)))
          }
          if (prop === 'mod') {
            const delegate = Reflect.get(t, prop, receiver) as Record<string, unknown>
            return {
              ...delegate,
              createManyAndReturn: async () => {
                throw new Error('simulated infrastructure failure')
              },
            }
          }
          const value = Reflect.get(t, prop, receiver)
          return typeof value === 'function' ? value.bind(t) : value
        },
      }) as JsonBackupRestoreClient
    const failing = wrap(client())
    await expect(
      restoreJsonBackup(
        {
          data: {
            user: [{ id: 'u9', username: 'dave', email: 'dave@example.com' }],
            game: [game({ id: 'g9', slug: 'game-nine' })],
            mod: [mod({ id: 'm9', slug: 'mod-nine', authorId: 'u9', gameId: 'g9' })],
          },
        },
        failing,
      ),
    ).rejects.toThrow('simulated infrastructure failure')
    expect(await prisma.user.findUnique({ where: { id: 'u9' } })).toBeNull()
    expect(await prisma.game.findUnique({ where: { id: 'g9' } })).toBeNull()
  })

  it('structural attribution, tier reset, and interaction isolation on real PG', async () => {
    const report = await restoreJsonBackup(
      {
        data: {
          user: [{ id: 'u10', username: 'bob', email: 'bob@example.com' }],
          game: [game({ id: 'g10', slug: 'game-ten' }), game({ id: 'g11', slug: 'game-eleven' })],
          category: [{ id: 'cat10', name: 'C', slug: 'c10', gameId: 'g11' }],
          mod: [
            mod({
              id: 'm10',
              slug: 'mod-ten',
              authorId: 'u10',
              gameId: 'g10',
              categoryId: 'cat10',
              previousVersionId: 'm1',
            }),
          ],
          modComment: [
            { id: 'c10', modId: 'm1', userId: 'u10', text: 'on pre-existing mod' },
            { id: 'c11', modId: 'm10', userId: 'u10', text: 'on restored mod' },
          ],
          endorsement: [{ id: 'e10', userId: 'u10', modId: 'm1', value: 'fire' }],
          tierHistory: [{ id: 'th10', userId: 'u10', fromTier: 5, toTier: 5, reason: 'admin' }],
        },
      },
      client(),
    )
    const m10 = await prisma.mod.findUnique({ where: { id: 'm10' } })
    expect(m10?.categoryId).toBeNull()
    expect(m10?.previousVersionId).toBeNull()
    expect(await prisma.modComment.findUnique({ where: { id: 'c10' } })).toBeNull()
    expect(await prisma.modComment.findUnique({ where: { id: 'c11' } })).not.toBeNull()
    expect(await prisma.endorsement.findUnique({ where: { id: 'e10' } })).toBeNull()
    const th = await prisma.tierHistory.findUnique({ where: { id: 'th10' } })
    expect(th).toMatchObject({ fromTier: 0, toTier: 0 })
    expect(report.inserted.mod).toBe(1)
  })

  it('concurrent same-ID restores: only the winner owns children', async () => {
    const artifact = (slug: string, modId: string, username: string) => ({
      data: {
        user: [{ id: `u-${username}`, username, email: `${username}@example.com` }],
        game: [game({ id: 'g-race', slug })],
        mod: [mod({ id: modId, slug: modId, authorId: `u-${username}`, gameId: 'g-race' })],
      },
    })
    const [a, b] = await Promise.all([
      restoreJsonBackup(artifact('race-a', 'm-race-a', 'racer-a'), client()),
      restoreJsonBackup(artifact('race-b', 'm-race-b', 'racer-b'), client()),
    ])
    const games = await prisma.game.findMany({ where: { id: 'g-race' } })
    expect(games).toHaveLength(1)
    const mods = await prisma.mod.findMany({
      where: { id: { in: ['m-race-a', 'm-race-b'] } },
    })
    // Exactly one child attached, belonging to the winning restore.
    expect(mods).toHaveLength(1)
    expect(a.inserted.game + b.inserted.game).toBe(1)
    expect(a.inserted.mod + b.inserted.mod).toBe(1)
    const winnerSlug = games[0].slug
    expect(mods[0].id).toBe(winnerSlug === 'race-a' ? 'm-race-a' : 'm-race-b')
  })

  it('realistic guest comments restore; duplicate identity cannot resurrect', async () => {
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u20', username: 'erin', email: 'erin@example.com' },
            { id: 'u-dup20', username: 'impostor', email: 'owner@example.com' },
            { id: 'u-dup20', username: 'frank', email: 'frank@example.com' },
          ],
          game: [game({ id: 'g20', slug: 'game-twenty' })],
          mod: [
            mod({ id: 'm20', slug: 'mod-twenty', authorId: 'u20', gameId: 'g20' }),
            mod({ id: 'm-dup20', slug: 'mod-dup20', authorId: 'u-dup20', gameId: 'g20' }),
          ],
          // Exactly as a real export carries them: guestName present
          // (non-nullable in PostgreSQL), guestAvatar, parent chain.
          modComment: [
            {
              id: 'c20',
              modId: 'm20',
              userId: null,
              guestName: 'Real Guest',
              guestAvatar: 'https://example.com/a.png',
              parentId: null,
              text: 'guest comment',
              likes: 42,
              isPinned: true,
            },
            {
              id: 'c21',
              modId: 'm20',
              userId: 'u20',
              guestName: 'owner',
              guestAvatar: null,
              parentId: 'c20',
              text: 'reply',
            },
          ],
        },
      },
      client(),
    )
    const comments = await prisma.modComment.findMany({
      where: { id: { in: ['c20', 'c21'] } },
      orderBy: { id: 'asc' },
    })
    expect(comments).toHaveLength(2)
    expect(comments[0].guestName).toBe('زائر')
    expect(comments[0].guestAvatar).toBeNull()
    expect(comments[0].likes).toBe(0)
    expect(comments[0].isPinned).toBe(false)
    expect(comments[1].parentId).toBe('c20')
    expect(await prisma.user.findUnique({ where: { id: 'u-dup20' } })).toBeNull()
    expect(await prisma.mod.findUnique({ where: { id: 'm-dup20' } })).toBeNull()
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'user', key: 'u-dup20', reason: 'duplicate-in-artifact' }),
    )
  })

  it('concurrent self-reference parents: children attach only to the winning restore', async () => {
    const artifact = (suffix: string) => ({
      data: {
        user: [
          {
            id: `u-race2-${suffix}`,
            username: `racer2-${suffix}`,
            email: `racer2-${suffix}@example.com`,
          },
        ],
        game: [game({ id: `g-race2-${suffix}`, slug: `race2-${suffix}` })],
        mod: [
          mod({
            id: `m-race2-root-${suffix}`,
            slug: `race2-root-${suffix}`,
            authorId: `u-race2-${suffix}`,
            gameId: `g-race2-${suffix}`,
          }),
          mod({
            id: 'm-race2-parent',
            slug: `race2-parent-${suffix}`,
            authorId: `u-race2-${suffix}`,
            gameId: `g-race2-${suffix}`,
          }),
          mod({
            id: `m-race2-child-${suffix}`,
            slug: `race2-child-${suffix}`,
            authorId: `u-race2-${suffix}`,
            gameId: `g-race2-${suffix}`,
            previousVersionId: 'm-race2-parent',
          }),
        ],
        modFile: [
          {
            id: 'f-race2-parent',
            modId: `m-race2-root-${suffix}`,
            title: 'F',
            version: '1',
            fileSize: '1',
            fileFormat: 'zip',
          },
          {
            id: `f-race2-child-${suffix}`,
            modId: `m-race2-root-${suffix}`,
            parentId: 'f-race2-parent',
            title: 'F2',
            version: '1',
            fileSize: '1',
            fileFormat: 'zip',
          },
        ],
        modComment: [
          {
            id: 'c-race2-parent',
            modId: `m-race2-root-${suffix}`,
            userId: `u-race2-${suffix}`,
            guestName: 'Guest',
            text: 'parent',
          },
          {
            id: `c-race2-child-${suffix}`,
            modId: `m-race2-root-${suffix}`,
            userId: `u-race2-${suffix}`,
            guestName: 'Guest',
            parentId: 'c-race2-parent',
            text: 'child',
          },
        ],
      },
    })
    const [a, b] = await Promise.all([
      restoreJsonBackup(artifact('a'), client()),
      restoreJsonBackup(artifact('b'), client()),
    ])
    const parentMods = await prisma.mod.findMany({ where: { id: 'm-race2-parent' } })
    expect(parentMods).toHaveLength(1)
    const winner = parentMods[0].slug.endsWith('-a') ? 'a' : 'b'
    const childMods = await prisma.mod.findMany({
      where: { id: { in: ['m-race2-child-a', 'm-race2-child-b'] } },
    })
    expect(childMods.map((m) => m.id)).toEqual([`m-race2-child-${winner}`])
    expect(childMods[0].previousVersionId).toBe('m-race2-parent')
    const parentFiles = await prisma.modFile.findMany({ where: { id: 'f-race2-parent' } })
    expect(parentFiles).toHaveLength(1)
    expect(parentFiles[0].modId).toBe(`m-race2-root-${winner}`)
    const childFiles = await prisma.modFile.findMany({
      where: { id: { in: ['f-race2-child-a', 'f-race2-child-b'] } },
    })
    expect(childFiles.map((f) => f.id)).toEqual([`f-race2-child-${winner}`])
    const parentComments = await prisma.modComment.findMany({
      where: { id: 'c-race2-parent' },
    })
    expect(parentComments).toHaveLength(1)
    expect(parentComments[0].modId).toBe(`m-race2-root-${winner}`)
    const childComments = await prisma.modComment.findMany({
      where: { id: { in: ['c-race2-child-a', 'c-race2-child-b'] } },
    })
    expect(childComments.map((c) => c.id)).toEqual([`c-race2-child-${winner}`])
    // The losing restore reports its children blocked, not adopted.
    const loser = winner === 'a' ? b : a
    const loserSuffix = winner === 'a' ? 'b' : 'a'
    expect(loser.skipped).toContainEqual(
      expect.objectContaining({
        table: 'mod',
        key: `m-race2-child-${loserSuffix}`,
        reason: 'dependency-blocked',
      }),
    )
  })

  it('duplicate-unique resurrection blocked; lone surrogate skips one row', async () => {
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            { id: 'u-bad30', username: 'bad name', email: 'victim30@example.com' },
            { id: 'u-clean30', username: 'clean30', email: 'Victim30@example.com' },
            { id: 'u30', username: 'gina', email: 'gina@example.com' },
          ],
          game: [
            { ...game({ id: 'g-bad30', slug: 'taken30' }), releaseYear: 1800 },
            game({ id: 'g-clean30', slug: 'taken30' }),
            game({ id: 'g30', slug: 'game-thirty' }),
          ],
          mod: [
            mod({ id: 'm30', slug: 'mod-thirty', authorId: 'u30', gameId: 'g30' }),
            mod({
              id: 'm-bad30',
              slug: 'mod-bad30',
              authorId: 'u30',
              gameId: 'g30',
              name: 'broken \uD800',
            }),
            mod({ id: 'm-child30', slug: 'mod-child30', authorId: 'u-clean30', gameId: 'g30' }),
          ],
        },
      },
      client(),
    )
    expect(await prisma.user.findUnique({ where: { id: 'u-clean30' } })).toBeNull()
    expect(await prisma.game.findUnique({ where: { id: 'g-clean30' } })).toBeNull()
    expect(await prisma.mod.findUnique({ where: { id: 'm-child30' } })).toBeNull()
    expect(await prisma.mod.findUnique({ where: { id: 'm30' } })).not.toBeNull()
    expect(await prisma.mod.findUnique({ where: { id: 'm-bad30' } })).toBeNull()
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'mod', key: 'm-bad30', reason: 'invalid-row' }),
    )
  })

  it('concurrent case-variant identities: exactly one restore inserts', async () => {
    const artifact = (id: string, username: string, email: string) => ({
      data: { user: [{ id, username, email }] },
    })
    const [a, b] = await Promise.all([
      restoreJsonBackup(artifact('u-case-a', 'CaseUser', 'Case@Example.com'), client()),
      restoreJsonBackup(artifact('u-case-b', 'caseuser', 'case@example.com'), client()),
    ])
    const users = await prisma.user.findMany({
      where: { id: { in: ['u-case-a', 'u-case-b'] } },
    })
    expect(users).toHaveLength(1)
    expect((a.inserted.user ?? 0) + (b.inserted.user ?? 0)).toBe(1)
    const loser = users[0].id === 'u-case-a' ? b : a
    expect(loser.skipped).toContainEqual(
      expect.objectContaining({
        table: 'user',
        reason: expect.stringMatching(/^(email|username)-collision$/),
      }),
    )
  })

  it('NFD/NFC, epoch-ms, zero-width and bigint variants cannot resurrect identities', async () => {
    const epochMs = Date.parse('2026-02-01T00:00:00.000Z')
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            // Invalid NFD-email row claims the NFC identity.
            { id: 'u-bad40', username: 'bad name', email: 'cafe\u0301-40@example.com' },
            { id: 'u-clean40', username: 'clean40', email: 'caf\u00e9-40@example.com' },
            // Invalid zero-width-email row claims the stripped identity.
            { id: 'u-bad41', username: 'bad41', email: 'victim41\u200b@example.com' },
            { id: 'u-clean41', username: 'clean41', email: 'victim41@example.com' },
            // Bigint id claims its decimal string form.
            { id: BigInt(424242), username: 'bad42', email: 'bad42@example.com' },
            { id: '424242', username: 'clean42', email: 'clean42@example.com' },
            // Clean NFD identity inserts stored NFC; NFD FK attaches.
            { id: 'cafe\u0301-43', username: 'alice43', email: 'alice43@example.com' },
          ],
          game: [game({ id: 'g40', slug: 'game-forty' })],
          mod: [
            mod({ id: 'm40', slug: 'mod-forty', authorId: 'cafe\u0301-43', gameId: 'g40' }),
            mod({ id: 'm-child40', slug: 'mod-child40', authorId: 'u-clean40', gameId: 'g40' }),
          ],
          downloadClick: [
            {
              id: 'dc-bad40',
              modId: 'm40',
              userId: 'caf\u00e9-43',
              linkUrl: 'javascript:alert(1)',
              dayBucket: epochMs,
            },
            {
              id: 'dc-clean40',
              modId: 'm40',
              userId: 'caf\u00e9-43',
              linkUrl: 'https://example.com/dl',
              dayBucket: '2026-02-01T00:00:00.000Z',
            },
          ],
        },
      },
      client(),
    )
    expect(await prisma.user.findUnique({ where: { id: 'u-clean40' } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: 'u-clean41' } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: '424242' } })).toBeNull()
    expect(await prisma.mod.findUnique({ where: { id: 'm-child40' } })).toBeNull()
    const stored = await prisma.user.findUnique({ where: { id: 'caf\u00e9-43' } })
    expect(stored).not.toBeNull()
    const storedMod = await prisma.mod.findUnique({ where: { id: 'm40' } })
    expect(storedMod?.authorId).toBe('caf\u00e9-43')
    expect(await prisma.downloadClick.findUnique({ where: { id: 'dc-clean40' } })).toBeNull()
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'downloadClick', key: 'dc-clean40' }),
    )
  })

  it('pre-existing NFD identities and Cf/variation-selector variants cannot be duplicated', async () => {
    // Legacy rows stored in NFD spelling, seeded directly (the app
    // now stores NFC, but old rows may not be).
    await prisma.user.create({
      data: {
        id: 'cafe\u0301-owner50',
        username: 'cafe\u0301owner50',
        email: 'cafe\u0301-50@example.com',
        role: 'owner',
      },
    })
    await prisma.game.create({
      data: game({ id: 'g-existing50', slug: 'cafe\u0301-game50' }) as never,
    })
    const report = await restoreJsonBackup(
      {
        data: {
          user: [
            // NFC spelling of the pre-existing NFD email.
            { id: 'u-new50', username: 'newcomer50', email: 'caf\u00e9-50@example.com' },
            // NFC spelling of the pre-existing NFD id.
            { id: 'caf\u00e9-owner50', username: 'impostor50', email: 'impostor50@example.com' },
            // Full-Cf (bidi isolate) and variation-selector variants
            // claim the clean identity; the clean row must not insert.
            { id: 'u-bad51', username: 'bad51', email: 'victim51\u2066@example.com' },
            { id: 'u-clean51', username: 'clean51', email: 'victim51@example.com' },
            { id: 'u-bad52', username: 'bad52', email: 'victim52\ufe0f@example.com' },
            { id: 'u-clean52', username: 'clean52', email: 'victim52@example.com' },
            { id: 'u-bad53', username: 'bad53', email: 'victim53\u{e0041}@example.com' },
            { id: 'u-clean53', username: 'clean53', email: 'victim53@example.com' },
          ],
          game: [
            game({ id: 'g-new50', slug: 'caf\u00e9-game50' }),
            game({ id: 'g-clean50', slug: 'clean-game50' }),
          ],
          mod: [
            mod({
              id: 'm-blocked50',
              slug: 'mod-blocked50',
              authorId: 'u-new50',
              gameId: 'g-clean50',
            }),
            mod({
              id: 'm-untrusted50',
              slug: 'mod-untrusted50',
              authorId: 'caf\u00e9-owner50',
              gameId: 'g-clean50',
            }),
            mod({
              id: 'm-child51',
              slug: 'mod-child51',
              authorId: 'u-clean51',
              gameId: 'g-clean50',
            }),
          ],
        },
      },
      client(),
    )
    expect(await prisma.user.findUnique({ where: { id: 'u-new50' } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: 'caf\u00e9-owner50' } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: 'u-clean51' } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: 'u-clean52' } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: 'u-clean53' } })).toBeNull()
    const owner = await prisma.user.findUnique({ where: { id: 'cafe\u0301-owner50' } })
    expect(owner?.role).toBe('owner')
    expect(await prisma.game.findUnique({ where: { id: 'g-new50' } })).toBeNull()
    expect(await prisma.mod.findUnique({ where: { id: 'm-blocked50' } })).toBeNull()
    expect(await prisma.mod.findUnique({ where: { id: 'm-untrusted50' } })).toBeNull()
    expect(await prisma.mod.findUnique({ where: { id: 'm-child51' } })).toBeNull()
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'user', key: 'u-new50', reason: 'email-collision' }),
    )
    expect(report.skipped).toContainEqual(
      expect.objectContaining({ table: 'user', key: 'caf\u00e9-owner50', reason: 'id-collision' }),
    )
  })

  it('__proto__ row, Date-object id, and Cf date spelling cannot resurrect identities', async () => {
    const bad: Record<string, unknown> = {
      id: 'u-bad60',
      username: ' alice60 ',
      email: 'alice60@example.com',
    }
    Object.defineProperty(bad, '__proto__', { value: { x: 1 }, enumerable: true })
    const iso = '2026-01-01T00:00:00.000Z'
    await restoreJsonBackup(
      {
        data: {
          user: [
            bad,
            { id: 'u-clean60', username: 'alice60', email: 'alice60@example.com' },
            { id: new Date(iso), username: 'bad61', email: 'bad61@example.com' },
            { id: iso, username: 'alice61', email: 'alice61@example.com' },
            { id: [['u-clean62']], username: 'bad62', email: 'bad62@example.com' },
            { id: 'u-clean62', username: 'alice62', email: 'alice62@example.com' },
            { id: 'u-bad63', username: 'bad63', email: [['alice63@example.com'], 'x'] },
            { id: 'u-clean63', username: 'alice63', email: 'alice63@example.com' },
            { id: 'u-clean64', username: 'alice64', email: 'alice64@example.com' },
            { id: ['u-clean64', 'x'], username: 'bad64', email: 'bad64@example.com' },
          ],
        },
      },
      client(),
    )
    expect(await prisma.user.findUnique({ where: { id: 'u-clean60' } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: iso } })).toBeNull()
    // Nested/multi-element array spellings claim recursively.
    expect(await prisma.user.findUnique({ where: { id: 'u-clean62' } })).toBeNull()
    expect(await prisma.user.findUnique({ where: { id: 'u-clean63' } })).toBeNull()
    // Clean-first is not poisoned by a later array spelling.
    expect(await prisma.user.findUnique({ where: { id: 'u-clean64' } })).not.toBeNull()
  })
})
