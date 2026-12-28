/**
 * Comments perf batch: DB keyset pagination + groupBy reply counts.
 * Synthetic datasets through a faithful in-memory Prisma fake
 * (comments-fake-db.ts) — asserts ordering/visibility/API shape are
 * preserved while queries and rows transferred stay bounded as N grows.
 */
import {
  adminListComments,
  creatorListComments,
  listVisibleComments,
  reactToComment,
  setCommentPinned,
} from '@/lib/comments/repository'
import { createFakeCommentTable, type FakeCommentRow } from './comments-fake-db'

jest.mock('@/lib/db', () => ({
  db: {
    mod: { findUnique: jest.fn(), update: jest.fn() },
    modComment: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      groupBy: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    commentLike: { findUnique: jest.fn(), create: jest.fn(), delete: jest.fn(), update: jest.fn() },
    $transaction: jest.fn(async (ops: any) => Promise.all(ops)),
  },
}))

import { db } from '@/lib/db'

const mc = db.modComment as any

function installFake(rows: FakeCommentRow[], modId = 'mod-1') {
  const fake = createFakeCommentTable(rows, { modId })
  mc.findMany.mockImplementation(fake.findMany)
  mc.findFirst.mockImplementation(fake.findFirst)
  mc.count.mockImplementation(fake.count)
  mc.groupBy.mockImplementation(fake.groupBy)
  return fake
}

const BASE = new Date('2026-01-01T00:00:00Z').getTime()
const at = (minutes: number) => new Date(BASE + minutes * 60_000)

function root(id: string, over: FakeCommentRow = {}): FakeCommentRow {
  return { id, parentId: null, createdAt: at(0), ...over }
}

/** Expected public ordering: pinned first, then sort key, then tiebreakers. */
function expectedOrder(rows: FakeCommentRow[], sort: string): string[] {
  const visibleRoots = rows.filter(
    (r) => (r.parentId ?? null) === null && !r.isHidden && (r.modId ?? 'mod-1') === 'mod-1',
  )
  const time = (r: FakeCommentRow) => new Date(r.createdAt).getTime()
  const idCmp = (a: FakeCommentRow, b: FakeCommentRow, dir: 1 | -1) =>
    a.id === b.id ? 0 : a.id < b.id ? -dir : dir
  return [...visibleRoots]
    .sort((a, b) => {
      if (!!a.isPinned !== !!b.isPinned) return a.isPinned ? -1 : 1
      if (sort === 'oldest') return time(a) - time(b) || idCmp(a, b, 1)
      if (sort === 'popular')
        return (b.likes ?? 0) - (a.likes ?? 0) || time(b) - time(a) || idCmp(a, b, -1)
      return time(b) - time(a) || idCmp(a, b, -1)
    })
    .map((r) => r.id)
}

async function walkAll(sort: string, limit: number) {
  const ids: string[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const res = await listVisibleComments('mod-1', { sort, limit, cursor })
    ids.push(...res.comments.map((c: any) => c.id))
    cursor = res.nextCursor
    pages += 1
    if (pages > 100) throw new Error('pagination did not terminate')
  } while (cursor)
  return ids
}

beforeEach(() => {
  jest.resetAllMocks()
  ;(db.$transaction as jest.Mock).mockImplementation(async (ops: any) => Promise.all(ops))
})

describe('keyset pagination preserves ordering across pages', () => {
  // 53 visible roots: pinned cluster, createdAt/likes ties, hidden + foreign noise
  const rows: FakeCommentRow[] = []
  for (let i = 0; i < 53; i++) {
    rows.push(
      root(`r${String(i).padStart(2, '0')}`, {
        createdAt: at(Math.floor(i / 3) * 10), // groups of 3 share a timestamp
        likes: i % 5,
        isPinned: i % 17 === 0,
      }),
    )
  }
  rows.push(root('hidden-root', { isHidden: true, createdAt: at(9999), likes: 999 }))
  rows.push(root('foreign-root', { modId: 'other-mod', createdAt: at(9999), likes: 999 }))
  rows.push({ id: 'reply-1', parentId: 'r00', createdAt: at(1) })

  it.each(['newest', 'oldest', 'popular'])(
    'sort=%s: walking limit=7 yields every visible root exactly once, in order',
    async (sort) => {
      installFake(rows)
      const ids = await walkAll(sort, 7)
      expect(ids).toEqual(expectedOrder(rows, sort))
      expect(new Set(ids).size).toBe(53)
    },
  )

  it('unknown sort falls back to newest (legacy behavior)', async () => {
    installFake(rows)
    const res = await listVisibleComments('mod-1', { sort: 'bogus', limit: 5 })
    expect(res.comments.map((c: any) => c.id)).toEqual(expectedOrder(rows, 'newest').slice(0, 5))
  })

  it('totals: total counts visible roots+replies, totalRoots visible roots only', async () => {
    installFake(rows)
    const res = await listVisibleComments('mod-1', { sort: 'newest', limit: 5 })
    expect(res.totalRoots).toBe(53)
    expect(res.total).toBe(54)
    expect(res.nextCursor).toBe(res.comments[4].id)
  })

  it('last page: nextCursor null; cursor at final root returns empty page with totals', async () => {
    installFake(rows)
    const order = expectedOrder(rows, 'newest')
    const res = await listVisibleComments('mod-1', {
      sort: 'newest',
      limit: 5,
      cursor: order[order.length - 1],
    })
    expect(res.comments).toEqual([])
    expect(res.nextCursor).toBeNull()
    expect(res.totalRoots).toBe(53)
  })

  it.each([
    ['nonexistent', 'ghost'],
    ['hidden root', 'hidden-root'],
    ['foreign-mod root', 'foreign-root'],
    ['a reply id', 'reply-1'],
  ])('invalid cursor (%s) returns the first page, as before', async (_label, cursor) => {
    installFake(rows)
    const res = await listVisibleComments('mod-1', { sort: 'newest', limit: 5, cursor })
    expect(res.comments.map((c: any) => c.id)).toEqual(expectedOrder(rows, 'newest').slice(0, 5))
  })
})

describe('visibility, replies and rating shape', () => {
  it('replyCount counts direct visible replies only; rating passes through', async () => {
    installFake([
      root('a', { createdAt: at(10), rating: { rating: 4 } }),
      root('b', { createdAt: at(5) }),
      { id: 'a1', parentId: 'a', createdAt: at(11) },
      { id: 'a2', parentId: 'a', createdAt: at(12) },
      { id: 'a2x', parentId: 'a2', createdAt: at(13) }, // nested: not in a.replyCount
      { id: 'a-hidden', parentId: 'a', createdAt: at(14), isHidden: true },
      { id: 'b-hidden', parentId: 'b', createdAt: at(15), isHidden: true },
    ])
    const res = await listVisibleComments('mod-1', { sort: 'newest', limit: 20 })
    const byId = Object.fromEntries(res.comments.map((c: any) => [c.id, c]))
    expect(byId.a.replyCount).toBe(2)
    expect(byId.b.replyCount).toBe(0)
    expect(byId.a.rating).toBe(4)
    expect(byId.b.rating).toBeNull()
    expect(byId.a.canReply).toBe(true)
    expect(res.total).toBe(5) // a, b, a1, a2, a2x — hidden excluded
    expect(res.totalRoots).toBe(2)
  })

  it('issues one bounded page query (take=limit+1), two counts, one groupBy', async () => {
    const fake = installFake(
      Array.from({ length: 30 }, (_, i) => root(`r${i}`, { createdAt: at(i) })),
    )
    await listVisibleComments('mod-1', { sort: 'popular', limit: 10 })
    const methods = fake.stats.calls.map((c) => c.method)
    expect(methods).toEqual(['findMany', 'count', 'count', 'groupBy'])
    const page = fake.stats.calls[0].args
    expect(page.take).toBe(11)
    expect(page.orderBy).toEqual([
      { isPinned: 'desc' },
      { likes: 'desc' },
      { createdAt: 'desc' },
      { id: 'desc' },
    ])
    expect(page.where).toMatchObject({ modId: 'mod-1', isHidden: false, parentId: null })
    const group = fake.stats.calls[3].args
    expect(group.by).toEqual(['parentId'])
    expect(group.where.isHidden).toBe(false)
    expect(group.where.parentId.in).toHaveLength(10)
  })

  it('non-finite / fractional limit is clamped instead of reaching Prisma take', async () => {
    const fake = installFake(
      Array.from({ length: 30 }, (_, i) => root(`r${i}`, { createdAt: at(i) })),
    )
    const nan = await listVisibleComments('mod-1', { sort: 'newest', limit: Number.NaN })
    expect(nan.comments).toHaveLength(20) // default page size
    const frac = await listVisibleComments('mod-1', { sort: 'newest', limit: 5.9 })
    expect(frac.comments).toHaveLength(5)
    const takes = fake.stats.calls.filter((c) => c.method === 'findMany').map((c) => c.args.take)
    expect(takes).toEqual([21, 6])
  })

  it('empty mod: no groupBy, zero totals, null cursor', async () => {
    const fake = installFake([])
    const res = await listVisibleComments('mod-1', { sort: 'newest', limit: 20 })
    expect(res).toEqual({ comments: [], total: 0, totalRoots: 0, nextCursor: null })
    expect(fake.stats.calls.map((c) => c.method)).toEqual(['findMany', 'count', 'count'])
  })
})

describe('synthetic benchmark: bounded transfer as N grows', () => {
  // N comments: half roots, half direct replies spread over the roots.
  function dataset(n: number): FakeCommentRow[] {
    const roots = Math.floor(n / 2)
    const rows: FakeCommentRow[] = []
    for (let i = 0; i < roots; i++) {
      rows.push(root(`root-${i}`, { createdAt: at(i), likes: i % 9, isPinned: i === roots - 1 }))
    }
    for (let i = 0; i < n - roots; i++) {
      rows.push({ id: `reply-${i}`, parentId: `root-${i % roots}`, createdAt: at(i) })
    }
    return rows
  }

  /** Rows the legacy implementation transferred for the same first page. */
  function legacyRows(rows: FakeCommentRow[], limit: number): number {
    const visibleRoots = rows.filter((r) => r.parentId === null && !r.isHidden)
    const pageIds = new Set(expectedOrder(rows, 'newest').slice(0, limit))
    const directReplies = rows.filter(
      (r) => r.parentId !== null && pageIds.has(r.parentId) && !r.isHidden,
    ).length
    return visibleRoots.length + pageIds.size + directReplies
  }

  it.each([100, 1000, 10000])('N=%i: first page (limit=20) stays bounded', async (n) => {
    const rows = dataset(n)
    const fake = installFake(rows)
    const t0 = performance.now()
    const res = await listVisibleComments('mod-1', { sort: 'newest', limit: 20 })
    const ms = performance.now() - t0
    const legacy = legacyRows(rows, 20)
    // eslint-disable-next-line no-console
    console.log(
      `BENCH comments N=${n}: queries=${fake.stats.queries} rowsReturned=${fake.stats.rowsReturned} ` +
        `legacyRows=${legacy} fakeMs=${ms.toFixed(1)}`,
    )
    expect(res.comments).toHaveLength(20)
    expect(res.total).toBe(n)
    expect(res.totalRoots).toBe(Math.floor(n / 2))
    expect(fake.stats.queries).toBe(4)
    // ≤ (limit+1) page rows + ≤ limit groupBy rows, independent of N
    expect(fake.stats.rowsReturned).toBeLessThanOrEqual(41)
    if (n >= 1000) expect(fake.stats.rowsReturned).toBeLessThan(legacy / 10)
  })

  it('cursor page adds exactly one bounded lookup query', async () => {
    const rows = dataset(10000)
    const fake = installFake(rows)
    const page1 = await listVisibleComments('mod-1', { sort: 'newest', limit: 20 })
    const before = { ...fake.stats }
    const page2 = await listVisibleComments('mod-1', {
      sort: 'newest',
      limit: 20,
      cursor: page1.nextCursor,
    })
    expect(fake.stats.queries - before.queries).toBe(5)
    expect(fake.stats.rowsReturned - before.rowsReturned).toBeLessThanOrEqual(42)
    const overlap = page2.comments.filter((c: any) =>
      page1.comments.some((p: any) => p.id === c.id),
    )
    expect(overlap).toEqual([])
  })
})

describe('reaction counters come from the transaction update (no refetch)', () => {
  beforeEach(() => {
    mc.findUnique.mockResolvedValue({ id: 'c1', likes: 5, dislikes: 1 })
  })

  it('create: returns post-increment counters, comment read once', async () => {
    ;(db.commentLike.findUnique as jest.Mock).mockResolvedValue(null)
    ;(db.commentLike.create as jest.Mock).mockResolvedValue({ id: 'l1' })
    mc.update.mockResolvedValue({ likes: 6, dislikes: 1 })
    const res = await reactToComment({ commentId: 'c1', userId: 'u1', value: 'like' })
    expect(res).toEqual({ value: 'like', liked: true, disliked: false, likes: 6, dislikes: 1 })
    expect(mc.findUnique).toHaveBeenCalledTimes(1)
    expect(mc.update).toHaveBeenCalledWith(
      expect.objectContaining({ select: { likes: true, dislikes: true } }),
    )
  })

  it('toggle off and switch use the same single update row', async () => {
    ;(db.commentLike.findUnique as jest.Mock).mockResolvedValue({ id: 'l1', value: 'like' })
    ;(db.commentLike.delete as jest.Mock).mockResolvedValue({ id: 'l1' })
    mc.update.mockResolvedValue({ likes: 4, dislikes: 1 })
    const off = await reactToComment({ commentId: 'c1', userId: 'u1', value: 'like' })
    expect(off).toEqual({ value: null, liked: false, disliked: false, likes: 4, dislikes: 1 })

    ;(db.commentLike.update as jest.Mock).mockResolvedValue({ id: 'l1', value: 'dislike' })
    mc.update.mockResolvedValue({ likes: 4, dislikes: 2 })
    const switched = await reactToComment({ commentId: 'c1', userId: 'u1', value: 'dislike' })
    expect(switched).toEqual({
      value: 'dislike',
      liked: false,
      disliked: true,
      likes: 4,
      dislikes: 2,
    })
    expect(mc.findUnique).toHaveBeenCalledTimes(2) // one existence read per call, no refetch
  })

  it('missing comment still returns null before any write', async () => {
    mc.findUnique.mockResolvedValue(null)
    const res = await reactToComment({ commentId: 'ghost', userId: 'u1', value: 'like' })
    expect(res).toBeNull()
    expect(db.$transaction).not.toHaveBeenCalled()
  })
})

describe('setCommentPinned query count', () => {
  it('explicit value: one update, no pre-read', async () => {
    mc.update.mockResolvedValue({ id: 'c1', isPinned: true })
    const res = await setCommentPinned('c1', true)
    expect(res).toEqual({ id: 'c1', isPinned: true })
    expect(mc.findUnique).not.toHaveBeenCalled()
    expect(mc.update).toHaveBeenCalledTimes(1)
  })

  it('explicit value on missing comment: P2025 maps to null (404 upstream)', async () => {
    mc.update.mockRejectedValue({ code: 'P2025' })
    await expect(setCommentPinned('ghost', true)).resolves.toBeNull()
  })

  it('undefined value: narrow read of isPinned only, then update', async () => {
    mc.findUnique.mockResolvedValue({ isPinned: true })
    mc.update.mockResolvedValue({ id: 'c1', isPinned: true })
    await setCommentPinned('c1')
    expect(mc.findUnique).toHaveBeenCalledWith({
      where: { id: 'c1' },
      select: { isPinned: true },
    })
    expect(mc.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { isPinned: true } })
  })
})

describe('admin/creator lists: deterministic tiebreakers, same page API', () => {
  it('admin orderBy ends with id desc', async () => {
    mc.findMany.mockResolvedValue([])
    mc.count.mockResolvedValue(0)
    await adminListComments({ search: '', page: 2, limit: 50 })
    expect(mc.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: 50,
        take: 50,
      }),
    )
  })

  it.each([
    ['newest', [{ createdAt: 'desc' }, { id: 'desc' }]],
    ['oldest', [{ createdAt: 'asc' }, { id: 'asc' }]],
    ['popular', [{ likes: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]],
  ])('creator sort=%s orderBy has tiebreakers, ownership filter intact', async (sort, orderBy) => {
    mc.findMany.mockResolvedValue([])
    mc.count.mockResolvedValue(0)
    await creatorListComments('author-1', { filter: 'visible', page: 1, limit: 20, sort })
    expect(mc.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { mod: { authorId: 'author-1' }, isHidden: false },
        orderBy,
        skip: 0,
        take: 20,
      }),
    )
  })
})
