/**
 * Broadcast 409 atomicity probes (Agent B2).
 *
 * Fake DB with per-transaction staging (commit merges, rollback
 * discards only own writes), speculative-insert waits for concurrent
 * uncommitted PKs (PostgreSQL ON CONFLICT behaviour), and a FIFO
 * mutex simulating pg_advisory_xact_lock keyed by the bound lock
 * name. This proves the service logic against those semantics; it
 * does NOT prove real PostgreSQL advisory-lock behaviour (hashtext
 * collisions, pooler session handling, lock wait timeouts) — that
 * needs a live PG check.
 */

jest.mock('@/lib/db', () => {
  interface StoredNotification {
    id: string
    userId: string
    actorId: string | null
    type: string
    title: string
    data: unknown
  }
  interface TxState {
    staged: Map<string, StoredNotification>
    jobs: Array<{ notificationId: string; channel: string; status: string }>
    logs: Array<{ notificationId: string; channel: string; status: string }>
    lockReleases: Array<() => void>
    done: Promise<void>
    finish: () => void
  }
  const state = {
    users: new Map<
      string,
      { id: string; username: string; displayName: null; telegramUrl: string | null }
    >(),
    notifications: new Map<string, StoredNotification>(),
    jobs: [] as Array<{ notificationId: string; channel: string; status: string }>,
    logs: [] as Array<{ notificationId: string; channel: string; status: string }>,
    seq: 0,
    poisonUserIds: new Set<string>(),
    txCalls: 0,
    queries: {} as Record<string, number>,
    events: [] as string[],
    lockCalls: [] as Array<{ sql: string; value: unknown }>,
    /** lock name -> tail of the FIFO waiter queue */
    lockTails: new Map<string, Promise<void>>(),
    /** notification id -> promise resolving when its inserting tx ends */
    pendingInserts: new Map<string, Promise<void>>(),
    /** test gate run before each bulk insert; may await to force interleavings */
    beforeCreateMany: null as ((rows: Array<Record<string, unknown>>) => Promise<void>) | null,
    beforeNotificationFindMany: null as ((ids: string[]) => Promise<void>) | null,
  }
  const count = (name: string) => {
    state.queries[name] = (state.queries[name] ?? 0) + 1
  }
  const fkError = () => Object.assign(new Error('Foreign key constraint failed'), { code: 'P2003' })

  const visible = (tx: TxState | null) => {
    if (!tx || tx.staged.size === 0) return state.notifications
    const merged = new Map(state.notifications)
    for (const [id, row] of tx.staged) merged.set(id, row)
    return merged
  }

  const makeClient = (tx: TxState | null) => ({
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
      findMany: jest.fn(async () => {
        count('notificationPreference.findMany')
        return []
      }),
    },
    notification: {
      groupBy: jest.fn(async () => {
        count('notification.groupBy')
        return []
      }),
      findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        count('notification.findMany')
        state.events.push('notification.findMany')
        if (state.beforeNotificationFindMany) {
          await state.beforeNotificationFindMany(where.id.in)
        }
        const rows = visible(tx)
        return where.id.in.flatMap((id) => {
          const row = rows.get(id)
          return row ? [{ id: row.id, data: row.data }] : []
        })
      }),
      findFirst: jest.fn(async ({ where }: { where: { id: { gte: string; lt: string } } }) => {
        count('notification.findFirst')
        const match = [...visible(tx).values()]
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
          if (state.beforeCreateMany) await state.beforeCreateMany(data)
          // Speculative insertion: wait for concurrent uncommitted
          // rows with our PKs, then re-check (ON CONFLICT semantics).
          for (;;) {
            const waits = data
              .map((row) => row.id as string | undefined)
              .filter((id): id is string => !!id && !(tx?.staged.has(id) ?? false))
              .map((id) => state.pendingInserts.get(id))
              .filter((p): p is Promise<void> => !!p)
            if (waits.length === 0) break
            await Promise.all(waits)
          }
          const rows = visible(tx)
          for (const row of data) {
            if (state.poisonUserIds.has(row.userId as string)) throw fkError()
            if (!state.users.has(row.userId as string)) throw fkError()
            if (row.actorId && !state.users.has(row.actorId as string)) throw fkError()
            if (row.id && rows.has(row.id as string) && !skipDuplicates) {
              throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
            }
          }
          state.events.push('notification.createManyAndReturn')
          const inserted: Array<{ id: string; userId: string }> = []
          for (const row of data) {
            const id = (row.id as string | undefined) ?? `n${state.seq++}`
            if (rows.has(id)) continue
            const stored: StoredNotification = {
              id,
              userId: row.userId as string,
              actorId: (row.actorId as string | null) ?? null,
              type: row.type as string,
              title: row.title as string,
              data: row.data,
            }
            if (tx) {
              tx.staged.set(id, stored)
              state.pendingInserts.set(id, tx.done)
            } else {
              state.notifications.set(id, stored)
            }
            inserted.push({ id, userId: row.userId as string })
          }
          return inserted
        },
      ),
    },
    notificationJob: {
      createMany: jest.fn(async ({ data }: { data: typeof state.jobs }) => {
        count('notificationJob.createMany')
        if (tx) tx.jobs.push(...data)
        else state.jobs.push(...data)
        return { count: data.length }
      }),
    },
    notificationLog: {
      createMany: jest.fn(async ({ data }: { data: typeof state.logs }) => {
        count('notificationLog.createMany')
        if (tx) tx.logs.push(...data)
        else state.logs.push(...data)
        return { count: data.length }
      }),
    },
    notificationTemplate: {
      findFirst: jest.fn(async () => {
        count('notificationTemplate.findFirst')
        return null
      }),
    },
    $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      count('tx.$executeRaw')
      const sql = strings.join('?')
      state.lockCalls.push({ sql, value: values[0] })
      state.events.push('tx.$executeRaw')
      if (!tx) throw new Error('$executeRaw outside transaction in fake')
      if (!sql.includes('pg_advisory_xact_lock')) return 0
      const key = String(values[0])
      const previous = state.lockTails.get(key) ?? Promise.resolve()
      let release!: () => void
      const mine = new Promise<void>((resolve) => {
        release = resolve
      })
      state.lockTails.set(
        key,
        previous.then(() => mine),
      )
      await previous
      tx.lockReleases.push(release)
      return 1
    }),
  })

  const db = {
    ...makeClient(null),
    __state: state,
    $transaction: jest.fn(async (fn: (tx: ReturnType<typeof makeClient>) => Promise<unknown>) => {
      count('$transaction')
      state.txCalls++
      let finish!: () => void
      const done = new Promise<void>((resolve) => {
        finish = resolve
      })
      const tx: TxState = {
        staged: new Map(),
        jobs: [],
        logs: [],
        lockReleases: [],
        done,
        finish,
      }
      try {
        const result = await fn(makeClient(tx))
        for (const [id, row] of tx.staged) {
          if (!state.notifications.has(id)) state.notifications.set(id, row)
        }
        state.jobs.push(...tx.jobs)
        state.logs.push(...tx.logs)
        return result
      } finally {
        for (const id of tx.staged.keys()) {
          if (state.pendingInserts.get(id) === tx.done) state.pendingInserts.delete(id)
        }
        for (const release of tx.lockReleases) release()
        tx.finish()
      }
    }),
  }
  return { db }
})

import { db } from '@/lib/db'
import { BroadcastIdempotencyConflictError, sendNotification } from '@/lib/notifications/service'
import { type NotificationEvent, NotificationType } from '@/lib/notifications/types'

interface FakeState {
  users: Map<
    string,
    { id: string; username: string; displayName: null; telegramUrl: string | null }
  >
  notifications: Map<
    string,
    { id: string; userId: string; title: string; data: { _broadcast?: { payloadHash: string } } }
  >
  jobs: Array<{ notificationId: string; channel: string; status: string }>
  logs: Array<{ notificationId: string; channel: string; status: string }>
  poisonUserIds: Set<string>
  txCalls: number
  queries: Record<string, number>
  events: string[]
  lockCalls: Array<{ sql: string; value: unknown }>
  beforeCreateMany: ((rows: Array<Record<string, unknown>>) => Promise<void>) | null
  beforeNotificationFindMany: ((ids: string[]) => Promise<void>) | null
}

const state = (db as unknown as { __state: FakeState }).__state

function seedUsers(ids: string[]) {
  for (const id of ids) {
    state.users.set(id, {
      id,
      username: `user-${id}`,
      displayName: null,
      telegramUrl: `t.me/${id}`,
    })
  }
}

function ids(n: number, prefix: string) {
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
    recipients: recipients(['a']),
    actorId: 'admin',
    idempotencyKey: 'broadcast-1',
    ...overrides,
  }
}

beforeEach(() => {
  state.users.clear()
  state.notifications.clear()
  state.jobs.length = 0
  state.logs.length = 0
  state.poisonUserIds.clear()
  state.txCalls = 0
  state.queries = {}
  state.events = []
  state.lockCalls = []
  state.beforeCreateMany = null
  state.beforeNotificationFindMany = null
  seedUsers(['admin'])
})

describe('sequential conflict atomicity (preflight)', () => {
  it('different channels with conflict in a later chunk: 409 before any fresh write', async () => {
    const fresh = ids(500, 'fresh')
    seedUsers([...fresh, 'shared'])
    await sendNotification(broadcast({ recipients: recipients(['shared']) }))
    expect(state.notifications.size).toBe(1)
    state.events = []

    await expect(
      sendNotification(
        broadcast({
          recipients: [...recipients(fresh, ['email']), ...recipients(['shared'], ['email'])],
        }),
      ),
    ).rejects.toBeInstanceOf(BroadcastIdempotencyConflictError)

    // No fresh chunk committed before the 409.
    expect(state.notifications.size).toBe(1)
    expect(state.jobs).toHaveLength(1)
    expect(state.events).not.toContain('notification.createManyAndReturn')
  })

  it('poison in an early chunk + channel conflict later: 409, zero writes', async () => {
    const fresh = ids(500, 'fresh')
    seedUsers([...fresh, 'shared'])
    await sendNotification(broadcast({ recipients: recipients(['shared']) }))
    state.poisonUserIds.add('fresh0')

    await expect(
      sendNotification(
        broadcast({
          recipients: [...recipients(fresh, ['email']), ...recipients(['shared'], ['email'])],
        }),
      ),
    ).rejects.toBeInstanceOf(BroadcastIdempotencyConflictError)
    expect(state.notifications.size).toBe(1)
    expect(state.jobs).toHaveLength(1)
  })

  it('preflight scans every recipient batch before the first write', async () => {
    const all = ids(1200, 'u')
    seedUsers(all)
    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(result.created).toBe(1200)
    const firstWrite = state.events.indexOf('notification.createManyAndReturn')
    const scansBeforeWrite = state.events
      .slice(0, firstWrite)
      .filter((e) => e === 'notification.findMany').length
    // 3 preflight batches (500/500/200) precede any write; per-chunk
    // existence reads also occur but at least the preflight set is first.
    expect(scansBeforeWrite).toBeGreaterThanOrEqual(3)
  })
})

describe('concurrent same-key attempts (advisory lock + in-tx re-probe)', () => {
  it('disjoint recipients, different payload: one wins whole, other 409s with zero writes', async () => {
    const x = ids(600, 'x')
    const y = ids(600, 'y')
    seedUsers([...x, ...y])

    const settled = await Promise.allSettled([
      sendNotification(broadcast({ recipients: recipients(x), title: 'payload-A' })),
      sendNotification(broadcast({ recipients: recipients(y), title: 'payload-B' })),
    ])

    const fulfilled = settled.filter((s) => s.status === 'fulfilled')
    const rejected = settled.filter((s) => s.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      BroadcastIdempotencyConflictError,
    )
    // Exactly one payload under the scope — no mixing.
    expect(state.notifications.size).toBe(600)
    const titles = new Set([...state.notifications.values()].map((r) => r.title))
    expect(titles.size).toBe(1)
    const hashes = new Set(
      [...state.notifications.values()].map((r) => r.data._broadcast?.payloadHash),
    )
    expect(hashes.size).toBe(1)
    expect(state.jobs).toHaveLength(600)
  })

  it('overlapping recipients, different channels: loser 409s, winner rows only', async () => {
    const all = ids(600, 'u')
    seedUsers(all)
    const settled = await Promise.allSettled([
      sendNotification(broadcast({ recipients: recipients(all, ['in_app']) })),
      sendNotification(broadcast({ recipients: recipients(all, ['email']) })),
    ])
    const fulfilled = settled.filter((s) => s.status === 'fulfilled')
    const rejected = settled.filter((s) => s.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      BroadcastIdempotencyConflictError,
    )
    expect(state.notifications.size).toBe(600)
    const channels = new Set(state.jobs.map((j) => j.channel))
    expect(channels.size).toBe(1)
    expect(state.jobs).toHaveLength(600)
  })

  it('concurrent identical payload+channels still resumes/dedupes (no false 409)', async () => {
    const all = ids(600, 'u')
    seedUsers(all)
    const event = broadcast({ recipients: recipients(all, ['in_app', 'email']) })
    const [first, second] = await Promise.all([sendNotification(event), sendNotification(event)])
    expect(first.created + second.created).toBe(600)
    expect(first.alreadyDelivered + second.alreadyDelivered).toBe(600)
    expect(state.notifications.size).toBe(600)
    expect(state.jobs).toHaveLength(1200)
  })

  it('RESIDUAL: contested channels reached only in a later chunk can leave loser partial', async () => {
    // A: [x500 in_app, shared500 in_app]; B: [y500 email, shared500 email].
    // Same payload, so the scope re-probe cannot distinguish; contested
    // ids are only compared when that chunk is reached. Hold B between
    // its fresh chunk and its contested chunk (its 4th notification
    // findMany: 2 preflight batches, chunk-1 existence, chunk-2
    // existence) while
    // A runs to completion; B then 409s with its fresh chunk committed.
    const x = ids(500, 'x')
    const y = ids(500, 'y')
    const shared = ids(500, 'shared')
    seedUsers([...x, ...y, ...shared])

    let releaseB!: () => void
    const gateB = new Promise<void>((resolve) => {
      releaseB = resolve
    })
    let findManyCalls = 0
    let bGated = false
    state.beforeNotificationFindMany = async () => {
      findManyCalls++
      if (findManyCalls === 4) {
        bGated = true
        await gateB
      }
    }

    let bSettled = false
    const bPromise = sendNotification(
      broadcast({
        recipients: [...recipients(y, ['email']), ...recipients(shared, ['email'])],
      }),
    ).then(
      (value) => {
        bSettled = true
        return { status: 'fulfilled' as const, value }
      },
      (reason) => {
        bSettled = true
        return { status: 'rejected' as const, reason }
      },
    )
    while (!bGated && !bSettled) {
      await new Promise((r) => setTimeout(r, 1))
    }
    const aSettled = await Promise.allSettled([
      sendNotification(broadcast({ recipients: [...recipients(x), ...recipients(shared)] })),
    ])
    releaseB()
    const bResult = await bPromise

    const settled = [aSettled[0], bResult]
    const fulfilled = settled.filter((s) => s.status === 'fulfilled')
    const rejected = settled.filter((s) => s.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      BroadcastIdempotencyConflictError,
    )
    // Documented residual: winner 1000 + loser fresh chunk 500.
    expect(state.notifications.size).toBe(1500)
  })

  it('keyed chunks take the scope advisory lock in-tx; unkeyed takes none', async () => {
    const all = ids(600, 'u')
    seedUsers(all)
    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(result.broadcastId).toMatch(/^nb_[0-9a-f]{32}$/)
    const scope = (result.broadcastId as string).slice(3)
    const advisoryCalls = state.lockCalls.filter((call) =>
      call.sql.includes('pg_advisory_xact_lock'),
    )
    expect(advisoryCalls).toHaveLength(2) // one per chunk transaction
    for (const call of advisoryCalls) {
      expect(call.value).toBe(`nb:${scope}`)
    }
    // Transaction-local timeout settings precede each advisory lock, so
    // the lock wait itself is bounded (lock_timeout=10s).
    const settingsCalls = state.lockCalls.filter((call) => call.sql.includes('set_config'))
    expect(settingsCalls).toHaveLength(2)
    expect(state.lockCalls[0].sql).toContain("set_config('lock_timeout'")
    expect(state.lockCalls[1].sql).toContain('pg_advisory_xact_lock')
    // Lock precedes the insert inside each chunk transaction.
    const lockIdx = state.events.indexOf('tx.$executeRaw')
    const insertIdx = state.events.indexOf('notification.createManyAndReturn')
    expect(lockIdx).toBeGreaterThanOrEqual(0)
    expect(lockIdx).toBeLessThan(insertIdx)

    state.lockCalls = []
    await sendNotification(broadcast({ recipients: recipients(['u0']), idempotencyKey: undefined }))
    // Unkeyed: no advisory lock, but chunk writes still get bounded
    // transaction-local timeout settings.
    expect(
      state.lockCalls.filter((call) => call.sql.includes('pg_advisory_xact_lock')),
    ).toHaveLength(0)
    expect(state.lockCalls.filter((call) => call.sql.includes('set_config'))).toHaveLength(1)
  })
})

describe('poison reporting', () => {
  it('all-poison broadcast: every recipient fails explicitly, counts reconcile', async () => {
    const all = ids(1200, 'u')
    seedUsers(all)
    for (const id of all) state.poisonUserIds.add(id)
    const result = await sendNotification(broadcast({ recipients: recipients(all) }))
    expect(result.created).toBe(0)
    expect(result.failed).toBe(1200)
    expect(result.failures).toHaveLength(1000)
    expect(result.failuresTruncated).toBe(true)
    expect(result.failures.every((f) => f.reason === 'foreign_key_violation')).toBe(true)
    expect(
      result.created +
        result.skipped +
        result.deduplicated +
        result.alreadyDelivered +
        result.failed,
    ).toBe(1200)
    expect(state.notifications.size).toBe(0)
    expect(state.jobs).toHaveLength(0)
    expect(state.logs).toHaveLength(0)
  })
})
