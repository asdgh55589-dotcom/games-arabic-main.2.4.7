/**
 * Broadcast fan-out (perf/batch2-broadcast): sendNotification must write
 * in bounded chunks with bulk inserts, not one create per recipient per
 * channel. The all/role broadcast stays recipient-uncapped (PR #111);
 * these tests pin the query-count shape and the pre-existing semantics
 * (preferences, telegram filtering, dedup, skipped-before-deduplicated,
 * lazy template load, honest counts) at chunk scale.
 */

jest.mock('@/lib/db', () => {
  const db = {
    user: { findMany: jest.fn() },
    notificationPreference: { findMany: jest.fn() },
    notification: {
      groupBy: jest.fn(),
      create: jest.fn(),
      createManyAndReturn: jest.fn(),
    },
    notificationJob: { create: jest.fn(), createMany: jest.fn() },
    notificationLog: { create: jest.fn(), createMany: jest.fn() },
    notificationTemplate: { findFirst: jest.fn() },
    // Transaction-local timeout settings (set_config) — accepted, not simulated.
    $executeRaw: jest.fn(async () => 1),
  }
  return {
    db: {
      ...db,
      $transaction: jest.fn(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db)),
    },
  }
})

import { db } from '@/lib/db'
import { NOTIFICATION_FANOUT_CHUNK_SIZE, sendNotification } from '@/lib/notifications/service'
import { NotificationType } from '@/lib/notifications/types'

const mockDb = db as unknown as {
  user: { findMany: jest.Mock }
  notificationPreference: { findMany: jest.Mock }
  notification: { groupBy: jest.Mock; create: jest.Mock; createManyAndReturn: jest.Mock }
  notificationJob: { create: jest.Mock; createMany: jest.Mock }
  notificationLog: { create: jest.Mock; createMany: jest.Mock }
  notificationTemplate: { findFirst: jest.Mock }
  $executeRaw: jest.Mock
  $transaction: jest.Mock
}

interface UserRow {
  id: string
  username: string
  displayName: string | null
  telegramUrl: string | null
}

let usersById: Map<string, UserRow>
let prefsById: Map<string, Record<string, unknown>>
let recentIds: Set<string>
let insertedSeq: number
let reverseInserted: boolean
let inFlight: number
let maxInFlight: number

function track<T>(fn: () => T): Promise<T> {
  inFlight++
  maxInFlight = Math.max(maxInFlight, inFlight)
  return new Promise((resolve) =>
    setTimeout(() => {
      inFlight--
      resolve(fn())
    }, 1),
  )
}

function seedUsers(ids: string[], telegramUrl: string | null = null) {
  for (const id of ids) {
    usersById.set(id, { id, username: `user-${id}`, displayName: null, telegramUrl })
  }
}

function recipients(ids: string[], channels: Array<'in_app' | 'email' | 'telegram'> = ['in_app']) {
  return ids.map((userId) => ({ userId, channels }))
}

function ids(n: number, prefix = 'u') {
  return Array.from({ length: n }, (_, i) => `${prefix}${i}`)
}

beforeEach(() => {
  jest.clearAllMocks()
  usersById = new Map()
  prefsById = new Map()
  recentIds = new Set()
  insertedSeq = 0
  reverseInserted = false
  inFlight = 0
  maxInFlight = 0

  mockDb.user.findMany.mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
    track(() =>
      where.id.in.flatMap((id) => {
        const user = usersById.get(id)
        return user ? [user] : []
      }),
    ),
  )
  mockDb.notificationPreference.findMany.mockImplementation(
    ({ where }: { where: { userId: { in: string[] } } }) =>
      track(() =>
        where.userId.in.flatMap((id) => {
          const pref = prefsById.get(id)
          return pref ? [{ userId: id, ...pref }] : []
        }),
      ),
  )
  mockDb.notification.groupBy.mockImplementation(
    ({ where }: { where: { userId: { in: string[] } } }) =>
      track(() =>
        where.userId.in
          .filter((id) => recentIds.has(id))
          .map((userId) => ({ userId, _count: { _all: 1 } })),
      ),
  )
  mockDb.notificationTemplate.findFirst.mockImplementation(() => track(() => null))
  mockDb.notification.createManyAndReturn.mockImplementation(
    ({ data }: { data: Array<{ userId: string }> }) =>
      track(() => {
        const rows = data.map((row) => ({ id: `n${insertedSeq++}`, userId: row.userId }))
        return reverseInserted ? rows.reverse() : rows
      }),
  )
  mockDb.notificationJob.createMany.mockImplementation(() => track(() => ({ count: 0 })))
  mockDb.notificationLog.createMany.mockImplementation(() => track(() => ({ count: 0 })))
  mockDb.$transaction.mockImplementation(async (fn: (tx: typeof mockDb) => Promise<unknown>) =>
    fn(mockDb),
  )
})

describe('broadcast fan-out query counts (synthetic)', () => {
  it('N=10000 in_app: O(chunks) queries, zero per-recipient creates', async () => {
    const all = ids(10_000)
    seedUsers(all)

    const result = await sendNotification({
      type: NotificationType.SystemAlert,
      title: 't',
      message: 'm',
      recipients: recipients(all),
    })

    const chunks = Math.ceil(10_000 / NOTIFICATION_FANOUT_CHUNK_SIZE)
    expect(result).toEqual({
      created: 10_000,
      skipped: 0,
      queued: 0,
      deduplicated: 0,
      alreadyDelivered: 0,
      failed: 0,
      failures: [],
      failuresTruncated: false,
      broadcastId: null,
      actorDropped: false,
    })
    expect(mockDb.notificationPreference.findMany).toHaveBeenCalledTimes(chunks)
    expect(mockDb.user.findMany).toHaveBeenCalledTimes(chunks)
    // system_alert has no dedup window: no groupBy at all, as before.
    expect(mockDb.notification.groupBy).not.toHaveBeenCalled()
    expect(mockDb.notificationTemplate.findFirst).toHaveBeenCalledTimes(1)
    expect(mockDb.$transaction).toHaveBeenCalledTimes(chunks)
    expect(mockDb.notification.createManyAndReturn).toHaveBeenCalledTimes(chunks)
    expect(mockDb.notificationJob.createMany).toHaveBeenCalledTimes(chunks)
    expect(mockDb.notificationLog.createMany).toHaveBeenCalledTimes(chunks)
    expect(mockDb.notification.create).not.toHaveBeenCalled()
    expect(mockDb.notificationJob.create).not.toHaveBeenCalled()
    expect(mockDb.notificationLog.create).not.toHaveBeenCalled()
    // Every bulk write is chunk-bounded.
    for (const call of mockDb.notification.createManyAndReturn.mock.calls) {
      expect(call[0].data.length).toBeLessThanOrEqual(NOTIFICATION_FANOUT_CHUNK_SIZE)
    }
    // Pool bound: never more than the 2 parallel reads in flight, however
    // large the broadcast (connection_limit=5 must serve the whole app).
    expect(maxInFlight).toBeLessThanOrEqual(2)
  })

  it('N=1000 x 3 channels: job/log rows bulk-written, queued counted per channel', async () => {
    const all = ids(1000)
    seedUsers(all, 'https://t.me/x')

    const result = await sendNotification({
      type: NotificationType.SystemAlert,
      title: 't',
      message: 'm',
      recipients: recipients(all, ['in_app', 'email', 'telegram']),
    })

    expect(result).toEqual({
      created: 1000,
      skipped: 0,
      queued: 2000,
      deduplicated: 0,
      alreadyDelivered: 0,
      failed: 0,
      failures: [],
      failuresTruncated: false,
      broadcastId: null,
      actorDropped: false,
    })
    const jobRows = mockDb.notificationJob.createMany.mock.calls.flatMap((c) => c[0].data)
    const logRows = mockDb.notificationLog.createMany.mock.calls.flatMap((c) => c[0].data)
    expect(jobRows).toHaveLength(3000)
    expect(logRows).toHaveLength(3000)
    expect(jobRows.filter((r: { status: string }) => r.status === 'sent')).toHaveLength(1000)
    expect(jobRows.filter((r: { status: string }) => r.status === 'pending')).toHaveLength(2000)
    expect(logRows.filter((r: { status: string }) => r.status === 'queued')).toHaveLength(2000)
    for (const row of jobRows) {
      if (row.channel === 'in_app') expect(row.processedAt).toBeInstanceOf(Date)
      else expect(row.scheduledFor).toBeInstanceOf(Date)
    }
  })

  it('chunk boundary: 500 is one chunk, 501 is two', async () => {
    seedUsers(ids(501))
    await sendNotification({
      type: NotificationType.SystemAlert,
      title: 't',
      message: 'm',
      recipients: recipients(ids(500)),
    })
    expect(mockDb.$transaction).toHaveBeenCalledTimes(1)

    jest.clearAllMocks()
    mockDb.$transaction.mockImplementation(async (fn: (tx: typeof mockDb) => Promise<unknown>) =>
      fn(mockDb),
    )
    await sendNotification({
      type: NotificationType.SystemAlert,
      title: 't',
      message: 'm',
      recipients: recipients(ids(501)),
    })
    expect(mockDb.$transaction).toHaveBeenCalledTimes(2)
    expect(mockDb.notification.createManyAndReturn.mock.calls[1][0].data).toHaveLength(1)
  })

  it('empty recipient list performs no queries', async () => {
    const result = await sendNotification({
      type: NotificationType.SystemAlert,
      title: 't',
      message: 'm',
      recipients: [],
    })
    expect(result).toEqual({
      created: 0,
      skipped: 0,
      queued: 0,
      deduplicated: 0,
      alreadyDelivered: 0,
      failed: 0,
      failures: [],
      failuresTruncated: false,
      broadcastId: null,
      actorDropped: false,
    })
    expect(mockDb.user.findMany).not.toHaveBeenCalled()
    expect(mockDb.$transaction).not.toHaveBeenCalled()
  })

  it('preference read is column-narrowed to what isChannelEnabled reads', async () => {
    seedUsers(['u1'])
    await sendNotification({
      type: NotificationType.SystemAlert,
      title: 't',
      message: 'm',
      recipients: recipients(['u1']),
    })
    expect(mockDb.notificationPreference.findMany).toHaveBeenCalledWith({
      where: { userId: { in: ['u1'] } },
      select: { userId: true, emailEnabled: true, pushEnabled: true, typePreferences: true },
    })
  })
})

describe('broadcast fan-out semantics parity', () => {
  it('preferences, telegram filtering, dedup and counts match the old loop', async () => {
    seedUsers(['a', 'b', 'c', 'd', 'e', 'f'])
    usersById.get('f')!.telegramUrl = 'https://t.me/f'
    prefsById.set('b', { emailEnabled: false, pushEnabled: true, typePreferences: {} })
    prefsById.set('c', { emailEnabled: true, pushEnabled: false, typePreferences: {} })
    prefsById.set('d', {
      emailEnabled: true,
      pushEnabled: true,
      typePreferences: { admin_action: { enabled: false } },
    })
    // e has a recent admin_action (60m window) and no telegramUrl.
    recentIds.add('e')
    // c is also recent, but has no deliverable channel: skipped wins.
    recentIds.add('c')

    const result = await sendNotification({
      type: NotificationType.AdminAction,
      title: 't',
      message: 'm',
      recipients: [
        { userId: 'a', channels: ['in_app', 'email'] },
        { userId: 'b', channels: ['email'] },
        { userId: 'c', channels: ['in_app'] },
        { userId: 'd', channels: ['in_app', 'email'] },
        { userId: 'e', channels: ['in_app', 'telegram'] },
        { userId: 'f', channels: ['telegram'] },
      ],
    })

    expect(result).toEqual({
      created: 2,
      skipped: 3,
      queued: 2,
      deduplicated: 1,
      alreadyDelivered: 0,
      failed: 0,
      failures: [],
      failuresTruncated: false,
      broadcastId: null,
      actorDropped: false,
    })
    const rows = mockDb.notification.createManyAndReturn.mock.calls.flatMap((c) => c[0].data)
    expect(rows.map((r: { userId: string }) => r.userId)).toEqual(['a', 'f'])
    const jobRows = mockDb.notificationJob.createMany.mock.calls.flatMap((c) => c[0].data)
    expect(jobRows.map((r: { channel: string }) => r.channel)).toEqual([
      'in_app',
      'email',
      'telegram',
    ])
  })

  it('all-skipped/deduplicated broadcast loads no template and writes nothing', async () => {
    seedUsers(['a'])
    prefsById.set('a', { emailEnabled: false, pushEnabled: false, typePreferences: {} })

    const result = await sendNotification({
      type: NotificationType.SystemAlert,
      title: 't',
      message: 'm',
      recipients: recipients(['a'], ['in_app', 'email']),
    })

    expect(result).toEqual({
      created: 0,
      skipped: 1,
      queued: 0,
      deduplicated: 0,
      alreadyDelivered: 0,
      failed: 0,
      failures: [],
      failuresTruncated: false,
      broadcastId: null,
      actorDropped: false,
    })
    expect(mockDb.notificationTemplate.findFirst).not.toHaveBeenCalled()
    expect(mockDb.$transaction).not.toHaveBeenCalled()
  })

  it('maps inserted ids by userId even when RETURNING order is reversed', async () => {
    seedUsers(['a', 'b'])
    usersById.get('b')!.telegramUrl = 'https://t.me/b'
    reverseInserted = true

    await sendNotification({
      type: NotificationType.SystemAlert,
      title: 't',
      message: 'm',
      recipients: [
        { userId: 'a', channels: ['in_app'] },
        { userId: 'b', channels: ['telegram'] },
      ],
    })

    // Insert order a=n0, b=n1; reversed return must not swap their jobs.
    const jobRows = mockDb.notificationJob.createMany.mock.calls.flatMap((c) => c[0].data)
    expect(jobRows).toEqual([
      expect.objectContaining({ notificationId: 'n0', channel: 'in_app', status: 'sent' }),
      expect.objectContaining({ notificationId: 'n1', channel: 'telegram', status: 'pending' }),
    ])
  })

  it('pre-existing recent row deduplicates both copies of a duplicate recipient', async () => {
    const all = ids(NOTIFICATION_FANOUT_CHUNK_SIZE)
    seedUsers(all)
    // Second chunk contains u0 again; its dedup query now sees the row the
    // first chunk just wrote (recentIds simulates that), yet the old
    // single-snapshot loop would have created it again.
    recentIds.add('u0')

    const result = await sendNotification({
      type: NotificationType.AdminAction,
      title: 't',
      message: 'm',
      recipients: [
        ...recipients(all.slice(1)),
        { userId: 'u0', channels: ['in_app'] },
        { userId: 'u0', channels: ['in_app'] },
      ],
    })

    // First u0 is deduplicated (pre-existing recent row), so nothing was
    // created for it in this call and the duplicate is deduplicated too.
    expect(result.created).toBe(NOTIFICATION_FANOUT_CHUNK_SIZE - 1)
    expect(result.deduplicated).toBe(2)
  })

  it('duplicate created in an earlier chunk is not deduplicated in a later chunk', async () => {
    const all = ids(NOTIFICATION_FANOUT_CHUNK_SIZE + 1)
    seedUsers(all)
    // Chunk 1 creates u0..u499. Chunk 2 repeats u0; groupBy then reports
    // u0 as recent because chunk 1 wrote it.
    mockDb.notification.groupBy.mockImplementation(
      ({ where }: { where: { userId: { in: string[] } } }) =>
        Promise.resolve(
          where.userId.in.includes('u0') && insertedSeq > 0
            ? [{ userId: 'u0', _count: { _all: 1 } }]
            : [],
        ),
    )

    const result = await sendNotification({
      type: NotificationType.AdminAction,
      title: 't',
      message: 'm',
      recipients: [
        ...recipients(all.slice(0, NOTIFICATION_FANOUT_CHUNK_SIZE)),
        { userId: 'u0', channels: ['in_app'] },
      ],
    })

    expect(result.created).toBe(NOTIFICATION_FANOUT_CHUNK_SIZE + 1)
    expect(result.deduplicated).toBe(0)
  })

  it('failure in a later chunk propagates; earlier chunks stay committed', async () => {
    const all = ids(NOTIFICATION_FANOUT_CHUNK_SIZE + 1)
    seedUsers(all)
    let txCalls = 0
    mockDb.$transaction.mockImplementation(async (fn: (tx: typeof mockDb) => Promise<unknown>) => {
      txCalls++
      if (txCalls === 2) throw new Error('db down')
      return fn(mockDb)
    })

    await expect(
      sendNotification({
        type: NotificationType.SystemAlert,
        title: 't',
        message: 'm',
        recipients: recipients(all),
      }),
    ).rejects.toThrow('db down')
    // Chunk 1 bulk writes happened exactly once; no per-recipient retry.
    expect(mockDb.notification.createManyAndReturn).toHaveBeenCalledTimes(1)
    expect(mockDb.notificationJob.createMany).toHaveBeenCalledTimes(1)
    expect(mockDb.notificationLog.createMany).toHaveBeenCalledTimes(1)
  })

  it('job write failure inside the chunk transaction prevents log writes', async () => {
    seedUsers(['a'])
    mockDb.notificationJob.createMany.mockRejectedValue(new Error('job insert failed'))

    await expect(
      sendNotification({
        type: NotificationType.SystemAlert,
        title: 't',
        message: 'm',
        recipients: recipients(['a']),
      }),
    ).rejects.toThrow('job insert failed')
    expect(mockDb.notificationLog.createMany).not.toHaveBeenCalled()
    // The three writes share one transaction, so the notification insert
    // rolls back with the failed job insert on a real database.
    expect(mockDb.$transaction).toHaveBeenCalledTimes(1)
    expect(mockDb.$transaction.mock.calls[0][1]).toEqual({ maxWait: 15_000, timeout: 30_000 })
  })
})
