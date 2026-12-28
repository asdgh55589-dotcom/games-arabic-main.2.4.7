/**
 * Broadcast reliability: idempotent retry + poison isolation.
 *
 * A stateful fake DB with real transaction snapshot/rollback, FK and
 * unique enforcement, and skipDuplicates semantics — the properties the
 * remediation relies on. Failure injection covers: before the first
 * chunk, after committed chunks, during bulk insert, during job insert,
 * poison recipients (pre-validated and race-deleted), actor deletion,
 * concurrent same-key attempts, and payload conflicts.
 */

jest.mock('@/lib/db', () => {
  interface StoredNotification {
    id: string
    userId: string
    actorId: string | null
    type: string
    data: unknown
  }
  const state = {
    users: new Map<
      string,
      { id: string; username: string; displayName: null; telegramUrl: string | null }
    >(),
    prefs: new Map<string, Record<string, unknown>>(),
    recent: new Set<string>(),
    notifications: new Map<string, StoredNotification>(),
    jobs: [] as Array<{ notificationId: string; channel: string; status: string }>,
    logs: [] as Array<{ notificationId: string; channel: string; status: string }>,
    seq: 0,
    /** userIds whose insert FK-fails despite existing at read time (race delete) */
    poisonUserIds: new Set<string>(),
    /**
     * userIds actually deleted from `users` when an insert referencing
     * them (as recipient or actor) is attempted — a true race delete
     * between the chunk read and the bulk insert, so a later existence
     * recheck sees them gone (unlike poisonUserIds, who still exist).
     */
    deleteUserIdsOnInsert: new Set<string>(),
    /** 1-based $transaction call numbers that throw before running */
    failTxCalls: new Map<number, Error>(),
    txCalls: 0,
    failJobCreateManyTimes: 0,
    jobFailure: null as Error | null,
    afterTxCommit: null as ((txCalls: number) => void) | null,
    queries: {} as Record<string, number>,
    executeRawCalls: [] as Array<{ sql: string; values: unknown[] }>,
  }
  const count = (name: string) => {
    state.queries[name] = (state.queries[name] ?? 0) + 1
  }
  const fkError = () => Object.assign(new Error('Foreign key constraint failed'), { code: 'P2003' })

  const db = {
    __state: state,
    user: {
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        count('user.findMany')
        return where.id.in.flatMap((id) => {
          const user = state.users.get(id)
          return user ? [user] : []
        })
      }),
    },
    notificationPreference: {
      findMany: jest.fn(async ({ where }: { where: { userId: { in: string[] } } }) => {
        count('notificationPreference.findMany')
        return where.userId.in.flatMap((id) => {
          const pref = state.prefs.get(id)
          return pref ? [{ userId: id, ...pref }] : []
        })
      }),
    },
    notification: {
      groupBy: jest.fn(async ({ where }: { where: { userId: { in: string[] } } }) => {
        count('notification.groupBy')
        return where.userId.in
          .filter((id) => state.recent.has(id))
          .map((userId) => ({ userId, _count: { _all: 1 } }))
      }),
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        count('notification.findMany')
        return where.id.in.flatMap((id) => {
          const row = state.notifications.get(id)
          return row ? [{ id: row.id, data: row.data }] : []
        })
      }),
      findFirst: jest.fn(async ({ where }: { where: { id: { gte: string; lt: string } } }) => {
        count('notification.findFirst')
        const match = [...state.notifications.values()]
          .filter((row) => row.id >= where.id.gte && row.id < where.id.lt)
          .sort((a, b) => (a.id < b.id ? -1 : 1))[0]
        return match ? { id: match.id, data: match.data } : null
      }),
      createManyAndReturn: jest.fn(
        async ({
          data,
          skipDuplicates,
        }: {
          data: Array<Record<string, unknown>>
          skipDuplicates?: boolean
        }) => {
          count('notification.createManyAndReturn')
          // Race delete lands between the chunk read and this insert.
          for (const row of data) {
            for (const referencedId of [row.userId, row.actorId]) {
              if (
                typeof referencedId === 'string' &&
                state.deleteUserIdsOnInsert.has(referencedId)
              ) {
                state.deleteUserIdsOnInsert.delete(referencedId)
                state.users.delete(referencedId)
              }
            }
          }
          // Validate the whole batch first: a real bulk INSERT is atomic.
          for (const row of data) {
            if (state.poisonUserIds.has(row.userId as string)) throw fkError()
            if (!state.users.has(row.userId as string)) throw fkError()
            if (row.actorId && !state.users.has(row.actorId as string)) throw fkError()
            if (row.id && state.notifications.has(row.id as string) && !skipDuplicates) {
              throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
            }
          }
          const inserted: Array<{ id: string; userId: string }> = []
          for (const row of data) {
            const id = (row.id as string | undefined) ?? `n${state.seq++}`
            if (state.notifications.has(id)) continue // skipDuplicates
            state.notifications.set(id, {
              id,
              userId: row.userId as string,
              actorId: (row.actorId as string | null) ?? null,
              type: row.type as string,
              data: row.data,
            })
            inserted.push({ id, userId: row.userId as string })
          }
          return inserted
        },
      ),
    },
    notificationJob: {
      createMany: jest.fn(async ({ data }: { data: typeof state.jobs }) => {
        count('notificationJob.createMany')
        if (state.failJobCreateManyTimes > 0) {
          state.failJobCreateManyTimes--
          throw state.jobFailure ?? new Error('job insert failed')
        }
        state.jobs.push(...data)
        return { count: data.length }
      }),
    },
    notificationLog: {
      createMany: jest.fn(async ({ data }: { data: typeof state.logs }) => {
        count('notificationLog.createMany')
        state.logs.push(...data)
        return { count: data.length }
      }),
    },
    notificationTemplate: {
      findFirst: jest.fn(async () => {
        count('notificationTemplate.findFirst')
        return null
      }),
    },
    // Advisory-lock SQL is accepted but NOT simulated in this fake;
    // lock semantics are covered by broadcast-conflict-409.test.ts.
    $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      count('tx.$executeRaw')
      state.executeRawCalls.push({ sql: strings.join('?'), values })
      return 1
    }),
    $transaction: jest.fn(async (fn: (tx: typeof db) => Promise<unknown>) => {
      count('$transaction')
      state.txCalls++
      const failure = state.failTxCalls.get(state.txCalls)
      if (failure) throw failure
      const notificationsSnapshot = new Map(state.notifications)
      const jobsLength = state.jobs.length
      const logsLength = state.logs.length
      try {
        const result = await fn(db)
        state.afterTxCommit?.(state.txCalls)
        return result
      } catch (error) {
        state.notifications = notificationsSnapshot
        state.jobs.length = jobsLength
        state.logs.length = logsLength
        throw error
      }
    }),
  }
  return { db }
})

import { db } from '@/lib/db'
import {
  BroadcastDatabaseTimeoutError,
  BroadcastIdempotencyConflictError,
  InvalidBroadcastIdempotencyKeyError,
  sendNotification,
} from '@/lib/notifications/service'
import { type NotificationEvent, NotificationType } from '@/lib/notifications/types'

interface FakeState {
  users: Map<
    string,
    { id: string; username: string; displayName: null; telegramUrl: string | null }
  >
  prefs: Map<string, Record<string, unknown>>
  recent: Set<string>
  notifications: Map<string, { id: string; userId: string; actorId: string | null; data: unknown }>
  jobs: Array<{ notificationId: string; channel: string; status: string }>
  logs: Array<{ notificationId: string; channel: string; status: string }>
  seq: number
  poisonUserIds: Set<string>
  deleteUserIdsOnInsert: Set<string>
  failTxCalls: Map<number, Error>
  txCalls: number
  failJobCreateManyTimes: number
  jobFailure: Error | null
  afterTxCommit: ((txCalls: number) => void) | null
  queries: Record<string, number>
  executeRawCalls: Array<{ sql: string; values: unknown[] }>
}

const state = (db as unknown as { __state: FakeState }).__state

function seedUsers(ids: string[]) {
  for (const id of ids) {
    state.users.set(id, { id, username: `user-${id}`, displayName: null, telegramUrl: null })
  }
}

function ids(n: number, prefix = 'u') {
  return Array.from({ length: n }, (_, i) => `${prefix}${i}`)
}

function recipients(
  list: string[],
  channels: NotificationEvent['recipients'][number]['channels'] = ['in_app'],
) {
  return list.map((userId) => ({ userId, channels }))
}

function broadcast(overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return {
    type: NotificationType.SystemAlert,
    title: 'maintenance',
    message: 'friday',
    recipients: recipients(['a', 'b', 'c']),
    actorId: 'admin',
    idempotencyKey: 'broadcast-1',
    ...overrides,
  }
}

function reconcile(result: Awaited<ReturnType<typeof sendNotification>>, total: number) {
  expect(
    result.created + result.skipped + result.deduplicated + result.alreadyDelivered + result.failed,
  ).toBe(total)
}

beforeEach(() => {
  state.users.clear()
  state.prefs.clear()
  state.recent.clear()
  state.notifications.clear()
  state.jobs.length = 0
  state.logs.length = 0
  state.seq = 0
  state.poisonUserIds.clear()
  state.deleteUserIdsOnInsert.clear()
  state.failTxCalls.clear()
  state.txCalls = 0
  state.failJobCreateManyTimes = 0
  state.jobFailure = null
  state.afterTxCommit = null
  state.queries = {}
  state.executeRawCalls = []
  seedUsers(['admin'])
})

describe('idempotent retry', () => {
  it('failure before the first chunk: retry creates everyone exactly once', async () => {
    seedUsers(['a', 'b', 'c'])
    state.failTxCalls.set(1, new Error('db down'))

    await expect(sendNotification(broadcast())).rejects.toThrow('db down')
    expect(state.notifications.size).toBe(0)

    const retry = await sendNotification(broadcast())
    expect(retry.created).toBe(3)
    expect(retry.alreadyDelivered).toBe(0)
    expect(retry.broadcastId).toMatch(/^nb_[0-9a-f]{32}$/)
    reconcile(retry, 3)

    const again = await sendNotification(broadcast())
    expect(again.created).toBe(0)
    expect(again.alreadyDelivered).toBe(3)
    expect(state.notifications.size).toBe(3)
    expect(state.jobs).toHaveLength(3)
    expect(state.logs).toHaveLength(3)
    reconcile(again, 3)
  })

  it('failure after committed chunks: retry resumes, repeated retry is a no-op', async () => {
    const all = ids(1200)
    seedUsers(all)
    const event = broadcast({ recipients: recipients(all) })
    state.failTxCalls.set(2, Object.assign(new Error('pool timeout'), { code: 'P2024' }))

    await expect(sendNotification(event)).rejects.toThrow('pool timeout')
    expect(state.notifications.size).toBe(500)

    const retry = await sendNotification(event)
    expect(retry.created).toBe(700)
    expect(retry.alreadyDelivered).toBe(500)
    reconcile(retry, 1200)
    expect(state.notifications.size).toBe(1200)
    expect(state.jobs).toHaveLength(1200)
    expect(state.logs).toHaveLength(1200)

    const again = await sendNotification(event)
    expect(again.created).toBe(0)
    expect(again.alreadyDelivered).toBe(1200)
    expect(state.jobs).toHaveLength(1200)
  })

  it('a different key is a legitimate repeat broadcast; no key cannot dedupe', async () => {
    seedUsers(['a', 'b', 'c'])
    await sendNotification(broadcast())
    const repeat = await sendNotification(broadcast({ idempotencyKey: 'broadcast-2' }))
    expect(repeat.created).toBe(3)
    expect(state.notifications.size).toBe(6)

    const unkeyed = broadcast({ idempotencyKey: undefined })
    await sendNotification(unkeyed)
    await sendNotification(unkeyed)
    expect(state.notifications.size).toBe(12)
  })

  it('same key under a different actor is a different broadcast', async () => {
    seedUsers(['a', 'b', 'c', 'admin2'])
    await sendNotification(broadcast())
    const other = await sendNotification(broadcast({ actorId: 'admin2' }))
    expect(other.created).toBe(3)
    expect(other.broadcastId).not.toBe(broadcast().idempotencyKey)
    expect(state.notifications.size).toBe(6)
  })

  it('duplicate recipient ids keep both copies, and retry keeps both', async () => {
    seedUsers(['a', 'b'])
    const event = broadcast({
      recipients: [
        { userId: 'a', channels: ['in_app'] },
        { userId: 'a', channels: ['in_app', 'email'] },
        { userId: 'b', channels: ['in_app'] },
      ],
    })
    const first = await sendNotification(event)
    expect(first.created).toBe(3)
    expect(first.queued).toBe(1)
    reconcile(first, 3)

    const retry = await sendNotification(event)
    expect(retry.created).toBe(0)
    expect(retry.alreadyDelivered).toBe(3)
    expect(state.notifications.size).toBe(3)
    expect(state.jobs).toHaveLength(4)
  })

  it('expanded recipient set on retry delivers only to the new recipients', async () => {
    seedUsers(['a', 'b', 'c'])
    await sendNotification(broadcast({ recipients: recipients(['a', 'b']) }))
    const retry = await sendNotification(broadcast({ recipients: recipients(['a', 'b', 'c']) }))
    expect(retry.created).toBe(1)
    expect(retry.alreadyDelivered).toBe(2)
    reconcile(retry, 3)
  })

  it('concurrent same-key attempts create one notification and one job set', async () => {
    const all = ids(50)
    seedUsers(all)
    const event = broadcast({ recipients: recipients(all, ['in_app', 'email']) })
    const [first, second] = await Promise.all([sendNotification(event), sendNotification(event)])
    expect(first.created + second.created).toBe(50)
    expect(first.alreadyDelivered + second.alreadyDelivered).toBe(50)
    expect(state.notifications.size).toBe(50)
    expect(state.jobs).toHaveLength(100)
    expect(state.logs).toHaveLength(100)
  })

  it('windowed type: retry reports alreadyDelivered, not deduplicated', async () => {
    seedUsers(['a', 'b', 'c'])
    const event = broadcast({ type: NotificationType.AdminAction })
    await sendNotification(event)
    // The dedup window now sees the rows the first attempt wrote.
    for (const id of ['a', 'b', 'c']) state.recent.add(id)
    const retry = await sendNotification(event)
    expect(retry.alreadyDelivered).toBe(3)
    expect(retry.deduplicated).toBe(0)
    expect(state.notifications.size).toBe(3)
  })

  it('preference change between attempts does not conflict or re-deliver', async () => {
    seedUsers(['a'])
    const event = broadcast({ recipients: recipients(['a'], ['in_app', 'email']) })
    await sendNotification(event)
    state.prefs.set('a', { emailEnabled: false, pushEnabled: false, typePreferences: {} })
    const retry = await sendNotification(event)
    expect(retry.alreadyDelivered).toBe(1)
    expect(retry.skipped).toBe(0)
    expect(state.jobs).toHaveLength(2)
  })

  it('recipient deleted between attempts fails explicitly, others stay delivered', async () => {
    seedUsers(['a', 'b', 'c'])
    await sendNotification(broadcast())
    // Cascade delete of user a and their notification/jobs/logs.
    state.users.delete('a')
    for (const [id, row] of state.notifications) {
      if (row.userId === 'a') state.notifications.delete(id)
    }
    const retry = await sendNotification(broadcast())
    expect(retry.alreadyDelivered).toBe(2)
    expect(retry.failed).toBe(1)
    expect(retry.failures).toEqual([{ userId: 'a', reason: 'recipient_not_found' }])
    reconcile(retry, 3)
  })
})

describe('payload binding', () => {
  it('same key with different content conflicts before any write', async () => {
    seedUsers(['a', 'b', 'c'])
    await sendNotification(broadcast())
    const before = state.notifications.size
    await expect(sendNotification(broadcast({ title: 'different' }))).rejects.toBeInstanceOf(
      BroadcastIdempotencyConflictError,
    )
    await expect(sendNotification(broadcast({ message: 'different' }))).rejects.toMatchObject({
      code: 'IDEMPOTENCY_CONFLICT',
      status: 409,
    })
    expect(state.notifications.size).toBe(before)
    expect(state.jobs).toHaveLength(3)
  })

  it('same key with different channels conflicts', async () => {
    seedUsers(['a', 'b', 'c'])
    await sendNotification(broadcast())
    await expect(
      sendNotification(broadcast({ recipients: recipients(['a', 'b', 'c'], ['in_app', 'email']) })),
    ).rejects.toBeInstanceOf(BroadcastIdempotencyConflictError)
    expect(state.notifications.size).toBe(3)
    expect(state.jobs).toHaveLength(3)
  })

  it('invalid key is rejected explicitly and writes nothing', async () => {
    seedUsers(['a'])
    for (const key of ['', 'has space', 'x'.repeat(129), 'slash/key']) {
      await expect(
        sendNotification(broadcast({ recipients: recipients(['a']), idempotencyKey: key })),
      ).rejects.toBeInstanceOf(InvalidBroadcastIdempotencyKeyError)
    }
    expect(state.notifications.size).toBe(0)
    expect(state.queries).toEqual({})
  })

  it('stored data carries hashes only, never the raw key', async () => {
    seedUsers(['a'])
    await sendNotification(broadcast({ recipients: recipients(['a']), data: { sentBy: 'root' } }))
    const [row] = [...state.notifications.values()]
    const serialized = JSON.stringify(row.data)
    expect(serialized).not.toContain('broadcast-1')
    expect(serialized).toContain('_broadcast')
    expect(serialized).toContain('sentBy')
    expect(row.id).toMatch(/^nb_[0-9a-f]{32}_[0-9a-f]{32}$/)
  })
})

describe('poison isolation', () => {
  it('nonexistent recipients fail explicitly; valid recipients proceed', async () => {
    seedUsers(['a', 'b'])
    const result = await sendNotification(
      broadcast({
        recipients: [
          { userId: 'a', channels: ['in_app'] },
          { userId: 'ghost', channels: ['telegram'] },
          { userId: 'b', channels: ['in_app'] },
        ],
      }),
    )
    expect(result.created).toBe(2)
    expect(result.failed).toBe(1)
    expect(result.failures).toEqual([{ userId: 'ghost', reason: 'recipient_not_found' }])
    reconcile(result, 3)
    expect(state.jobs).toHaveLength(2)
  })

  it('race-deleted recipients are bisected out; the rest of the chunk commits', async () => {
    const all = ids(10)
    seedUsers(all)
    state.poisonUserIds.add('u3')
    state.poisonUserIds.add('u7')
    const event = broadcast({ recipients: recipients(all) })

    const result = await sendNotification(event)
    expect(result.created).toBe(8)
    expect(result.failed).toBe(2)
    expect(result.failures).toEqual(
      expect.arrayContaining([
        { userId: 'u3', reason: 'foreign_key_violation' },
        { userId: 'u7', reason: 'foreign_key_violation' },
      ]),
    )
    reconcile(result, 10)
    expect(state.notifications.size).toBe(8)
    expect(state.jobs).toHaveLength(8)
    expect(state.logs).toHaveLength(8)

    // Once the poison clears, the same key fills exactly the gaps.
    state.poisonUserIds.clear()
    const retry = await sendNotification(event)
    expect(retry.created).toBe(2)
    expect(retry.alreadyDelivered).toBe(8)
    expect(state.notifications.size).toBe(10)
    expect(state.jobs).toHaveLength(10)
  })

  it('actually-deleted recipients are dropped by one existence recheck per chunk, no bisect', async () => {
    const all = ids(1200)
    seedUsers(all)
    // True race deletes spread across all three chunks (two in chunk 1).
    for (const id of ['u10', 'u11', 'u510', 'u1010']) state.deleteUserIdsOnInsert.add(id)
    const event = broadcast({ recipients: recipients(all) })

    const result = await sendNotification(event)
    expect(result.created).toBe(1196)
    expect(result.failed).toBe(4)
    expect(result.failures).toEqual(
      expect.arrayContaining(
        ['u10', 'u11', 'u510', 'u1010'].map((userId) => ({
          userId,
          reason: 'recipient_not_found',
        })),
      ),
    )
    reconcile(result, 1200)
    expect(state.notifications.size).toBe(1196)
    expect(state.jobs).toHaveLength(1196)
    expect(state.logs).toHaveLength(1196)
    // Per affected chunk: failed insert + one retry of the remainder.
    // Bisecting each chunk instead would cost O(k log n) transactions.
    expect(state.txCalls).toBe(6)

    // Retry with the same key: valid recipients are alreadyDelivered,
    // the deleted ones fail explicitly at read time, nothing duplicates.
    const retry = await sendNotification(event)
    expect(retry.created).toBe(0)
    expect(retry.alreadyDelivered).toBe(1196)
    expect(retry.failed).toBe(4)
    reconcile(retry, 1200)
    expect(state.jobs).toHaveLength(1196)
  })

  it('all recipients deleted on insert: every occurrence fails explicitly, no retry tx', async () => {
    seedUsers(['a', 'b'])
    state.deleteUserIdsOnInsert.add('a')
    state.deleteUserIdsOnInsert.add('b')
    const result = await sendNotification(
      broadcast({
        recipients: [
          { userId: 'a', channels: ['in_app'] },
          { userId: 'a', channels: ['in_app', 'email'] },
          { userId: 'b', channels: ['in_app'] },
        ],
      }),
    )
    expect(result.created).toBe(0)
    expect(result.failed).toBe(3)
    expect(result.failures).toEqual([
      { userId: 'a', reason: 'recipient_not_found' },
      { userId: 'a', reason: 'recipient_not_found' },
      { userId: 'b', reason: 'recipient_not_found' },
    ])
    reconcile(result, 3)
    expect(state.notifications.size).toBe(0)
    expect(state.jobs).toHaveLength(0)
    // Nothing remains to retry after the recheck drops everyone.
    expect(state.txCalls).toBe(1)
  })

  it('deleted recipient dropped by recheck; still-existing poison still bisects', async () => {
    const all = ids(10)
    seedUsers(all)
    state.deleteUserIdsOnInsert.add('u3')
    state.poisonUserIds.add('u7')
    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(result.created).toBe(8)
    expect(result.failed).toBe(2)
    expect(result.failures).toEqual(
      expect.arrayContaining([
        { userId: 'u3', reason: 'recipient_not_found' },
        { userId: 'u7', reason: 'foreign_key_violation' },
      ]),
    )
    reconcile(result, 10)
    expect(state.notifications.size).toBe(8)
    expect(state.jobs).toHaveLength(8)
    expect(state.logs).toHaveLength(8)
    // Failed chunk + retry of 9 (still poisoned by u7) + bisect of the
    // remainder — the recheck does not mask the non-deletion poison.
    expect(state.txCalls).toBe(8)
  })

  it('non-FK poison with everyone existing falls back to bisect after the recheck', async () => {
    const all = ids(8)
    seedUsers(all)
    state.failJobCreateManyTimes = 1
    state.jobFailure = Object.assign(new Error('value too long'), { code: 'P2000' })
    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(result.created).toBe(8)
    expect(result.failed).toBe(0)
    reconcile(result, 8)
    expect(state.jobs).toHaveLength(8)
    // Failed chunk + two bisect halves; the recheck found nobody
    // missing, so no whole-chunk retry was wasted.
    expect(state.txCalls).toBe(3)
  })

  it('actor and recipient deleted together: one recheck drops both, one retry', async () => {
    const all = ids(502)
    seedUsers(all)
    state.afterTxCommit = (txCalls) => {
      if (txCalls === 1) state.users.delete('admin')
    }
    state.deleteUserIdsOnInsert.add('u500')
    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(result.created).toBe(501)
    expect(result.failed).toBe(1)
    expect(result.failures).toEqual([{ userId: 'u500', reason: 'recipient_not_found' }])
    expect(result.actorDropped).toBe(true)
    reconcile(result, 502)
    // Chunk 1 + failed chunk 2 + single retry (u501, actor null).
    expect(state.txCalls).toBe(3)
    const rows = [...state.notifications.values()]
    expect(rows.filter((r) => r.actorId === 'admin')).toHaveLength(500)
    expect(rows.filter((r) => r.actorId === null)).toHaveLength(1)
  })

  it('poison isolation also protects unkeyed sends', async () => {
    const all = ids(6)
    seedUsers(all)
    state.poisonUserIds.add('u2')
    const result = await sendNotification(
      broadcast({ recipients: recipients(all), idempotencyKey: undefined }),
    )
    expect(result.created).toBe(5)
    expect(result.failed).toBe(1)
    expect(state.notifications.size).toBe(5)
    expect(state.jobs).toHaveLength(5)
  })

  it('job insert constraint failure rolls back and bisects with no orphans', async () => {
    const all = ids(8)
    seedUsers(all)
    state.failJobCreateManyTimes = 1
    state.jobFailure = Object.assign(new Error('job FK failed'), { code: 'P2003' })

    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(result.created).toBe(8)
    expect(result.failed).toBe(0)
    expect(state.notifications.size).toBe(8)
    // Every notification has exactly its job and log — no orphan rows
    // from the rolled-back first attempt.
    const jobIds = state.jobs.map((j) => j.notificationId).sort()
    const logIds = state.logs.map((l) => l.notificationId).sort()
    const notificationIds = [...state.notifications.keys()].sort()
    expect(jobIds).toEqual(notificationIds)
    expect(logIds).toEqual(notificationIds)
  })

  it('infrastructure failure during bulk insert propagates; retry resumes', async () => {
    const all = ids(600)
    seedUsers(all)
    const event = broadcast({ recipients: recipients(all) })
    // Chunk 1 commits (tx 1); chunk 2 dies with a pool timeout.
    state.failTxCalls.set(2, Object.assign(new Error('pool timeout'), { code: 'P2024' }))
    await expect(sendNotification(event)).rejects.toThrow('pool timeout')
    expect(state.notifications.size).toBe(500)

    const retry = await sendNotification(event)
    expect(retry.created).toBe(100)
    expect(retry.alreadyDelivered).toBe(500)
    reconcile(retry, 600)
  })

  it('failure list is capped but the failed count stays exact', async () => {
    const ghosts = ids(1005, 'ghost')
    const result = await sendNotification(broadcast({ recipients: recipients(ghosts) }))
    expect(result.failed).toBe(1005)
    expect(result.failures).toHaveLength(1000)
    expect(result.failuresTruncated).toBe(true)
    reconcile(result, 1005)
  })
})

describe('actor handling', () => {
  it('missing actor is dropped and reported, broadcast proceeds', async () => {
    seedUsers(['a', 'b'])
    const result = await sendNotification(
      broadcast({ recipients: recipients(['a', 'b']), actorId: 'deleted-admin' }),
    )
    expect(result.created).toBe(2)
    expect(result.actorDropped).toBe(true)
    for (const row of state.notifications.values()) expect(row.actorId).toBeNull()
  })

  it('actor deleted mid-broadcast is dropped on recheck, not bisected to death', async () => {
    const all = ids(501)
    seedUsers(all)
    state.afterTxCommit = (txCalls) => {
      if (txCalls === 1) state.users.delete('admin')
    }
    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(result.created).toBe(501)
    expect(result.failed).toBe(0)
    expect(result.actorDropped).toBe(true)
    // chunk 1 + failed chunk 2 + retried chunk 2 — no bisect explosion.
    expect(state.txCalls).toBe(3)
    const rows = [...state.notifications.values()]
    expect(rows.filter((r) => r.actorId === 'admin')).toHaveLength(500)
    expect(rows.filter((r) => r.actorId === null)).toHaveLength(1)
  })
})

describe('bounded database waiting (lock/statement timeout)', () => {
  const prismaTimeout = (pgCode: string) =>
    Object.assign(new Error('Raw query failed'), {
      code: 'P2010',
      meta: {
        code: pgCode,
        message:
          pgCode === '55P03'
            ? 'canceling statement due to lock timeout'
            : 'canceling statement due to statement timeout',
      },
    })

  it('sets transaction-local lock/statement timeouts before the advisory lock', async () => {
    seedUsers(['a', 'b', 'c'])
    await sendNotification(broadcast())
    expect(state.executeRawCalls).toHaveLength(2)
    const [settings, lock] = state.executeRawCalls
    expect(settings.sql).toContain("set_config('lock_timeout'")
    expect(settings.sql).toContain("set_config('statement_timeout'")
    // is_local=true is in the SQL text: settings die with the transaction.
    expect(settings.sql).toContain('true')
    expect(settings.values).toEqual(['10000ms', '25000ms'])
    expect(lock.sql).toContain('pg_advisory_xact_lock')
  })

  it('lock timeout after a committed chunk: retryable error, same-key retry resumes, no duplicates', async () => {
    const all = ids(1200)
    seedUsers(all)
    // Chunk 1 commits; chunk 2's transaction aborts on lock timeout.
    state.failTxCalls.set(2, prismaTimeout('55P03'))

    const failure = await sendNotification(broadcast({ recipients: recipients(all) })).catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(BroadcastDatabaseTimeoutError)
    expect((failure as BroadcastDatabaseTimeoutError).code).toBe('BROADCAST_DATABASE_TIMEOUT')
    expect((failure as BroadcastDatabaseTimeoutError).status).toBe(503)
    expect((failure as BroadcastDatabaseTimeoutError).pgCode).toBe('55P03')
    expect(state.notifications.size).toBe(500)
    expect(state.jobs).toHaveLength(500)

    const retry = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(retry.alreadyDelivered).toBe(500)
    expect(retry.created).toBe(700)
    expect(retry.failed).toBe(0)
    reconcile(retry, 1200)
    expect(state.notifications.size).toBe(1200)
    expect(state.jobs).toHaveLength(1200)
    expect(state.logs).toHaveLength(1200)
  })

  it('statement timeout during job insert rolls the chunk back atomically; retry creates exactly once', async () => {
    seedUsers(['a', 'b', 'c'])
    state.failJobCreateManyTimes = 1
    state.jobFailure = prismaTimeout('57014')

    const failure = await sendNotification(broadcast()).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(BroadcastDatabaseTimeoutError)
    expect((failure as BroadcastDatabaseTimeoutError).pgCode).toBe('57014')
    // No partial writes: notification rows inserted before the job
    // insert rolled back with the chunk.
    expect(state.notifications.size).toBe(0)
    expect(state.jobs).toHaveLength(0)
    expect(state.logs).toHaveLength(0)

    const retry = await sendNotification(broadcast())
    expect(retry.created).toBe(3)
    expect(retry.alreadyDelivered).toBe(0)
    expect(state.notifications.size).toBe(3)
    expect(state.jobs).toHaveLength(3)
  })
})

describe('query counts (synthetic)', () => {
  it('N=10000 keyed: preflight + existence + lock/re-probe per chunk', async () => {
    const all = ids(10_000)
    seedUsers(all)
    const started = performance.now()
    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    const elapsedMs = performance.now() - started

    expect(result.created).toBe(10_000)
    reconcile(result, 10_000)
    // 20 chunks x (prefs + users + preflight + existence + tx-local
    // timeout settings + advisory lock + in-tx scope re-probe + tx +
    // 3 bulk writes)
    // + 1 upfront conflict probe + 1 template load.
    expect(state.queries).toEqual({
      'notificationPreference.findMany': 20,
      'user.findMany': 20,
      // 20 whole-broadcast preflight batches + 20 per-chunk existence
      'notification.findMany': 40,
      // 1 upfront probe + 20 in-transaction scope re-probes
      'notification.findFirst': 21,
      'tx.$executeRaw': 40,
      'notificationTemplate.findFirst': 1,
      $transaction: 20,
      'notification.createManyAndReturn': 20,
      'notificationJob.createMany': 20,
      'notificationLog.createMany': 20,
    })
    // Query count excludes the $transaction wrapper, matching the
    // PR #115 accounting (121 unkeyed incl. 20 tx-local timeout
    // settings): keyed adds 20 preflight + 20 existence + 20 locks +
    // 20 re-probes + 1 upfront probe = 202.
    const totalQueries = Object.entries(state.queries)
      .filter(([name]) => name !== '$transaction')
      .reduce((sum, [, n]) => sum + n, 0)
    expect(totalQueries).toBe(202)
    // Synthetic fake-DB timing only — reported for shape, not a DB benchmark.
    console.log(`[broadcast-reliability] N=10000 keyed fake-DB elapsed ${elapsedMs.toFixed(1)}ms`)
  })

  it('N=10000 unkeyed query shape (121 calls incl. tx-local timeout settings)', async () => {
    const all = ids(10_000)
    seedUsers(all)
    const result = await sendNotification(
      broadcast({ recipients: recipients(all), idempotencyKey: undefined }),
    )
    expect(result.created).toBe(10_000)
    const totalQueries = Object.entries(state.queries)
      .filter(([name]) => name !== '$transaction')
      .reduce((sum, [, n]) => sum + n, 0)
    expect(totalQueries).toBe(121)
    expect(state.queries.$transaction).toBe(20)
    expect(state.queries['notification.findMany']).toBeUndefined()
    expect(state.queries['notification.findFirst']).toBeUndefined()
  })

  it('N=10000 keyed retry is all alreadyDelivered with no writes', async () => {
    const all = ids(10_000)
    seedUsers(all)
    const event = broadcast({ recipients: recipients(all) })
    await sendNotification(event)
    state.queries = {}
    const retry = await sendNotification(event)
    expect(retry.created).toBe(0)
    expect(retry.alreadyDelivered).toBe(10_000)
    expect(state.queries['notification.createManyAndReturn']).toBeUndefined()
    expect(state.jobs).toHaveLength(10_000)
  })
})
