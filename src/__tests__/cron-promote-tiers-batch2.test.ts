jest.mock('@/lib/db', () => ({
  db: {
    user: { findMany: jest.fn(), update: jest.fn() },
    tierHistory: { create: jest.fn() },
    notification: { create: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/lib/tier-engine', () => ({ calculateUserTier: jest.fn() }))
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))

import { NextRequest } from 'next/server'
import { GET } from '@/app/api/cron/promote-tiers/route'
import { db } from '@/lib/db'
import { calculateUserTier } from '@/lib/tier-engine'

const mockFindMany = db.user.findMany as jest.Mock
const mockUpdate = db.user.update as jest.Mock
const mockHistoryCreate = db.tierHistory.create as jest.Mock
const mockNotifyCreate = db.notification.create as jest.Mock
const mockTransaction = db.$transaction as jest.Mock
const mockCalculate = calculateUserTier as jest.Mock

const DUMMY_SECRET = 'dummy-cron-secret-for-tests'
const originalSecret = process.env.CRON_SECRET

function makeReq(authorization?: string): NextRequest {
  return new NextRequest('http://localhost/api/cron/promote-tiers', {
    headers: authorization ? { authorization } : {},
  })
}

function tierResult(overrides: Record<string, unknown> = {}) {
  return {
    currentTier: 1,
    suggestedTier: 1,
    autoTier: 1,
    pendingApprovalTier: null,
    shouldUpgrade: false,
    requiresAdminApproval: false,
    progress: { publishedCount: 0, averageRating: 0, reviewsCount: 0, monthsActive: 0 },
    nextTierRequirements: null,
    ...overrides,
  }
}

function expectNoMutations() {
  expect(mockFindMany).not.toHaveBeenCalled()
  expect(mockCalculate).not.toHaveBeenCalled()
  expect(mockUpdate).not.toHaveBeenCalled()
  expect(mockHistoryCreate).not.toHaveBeenCalled()
  expect(mockNotifyCreate).not.toHaveBeenCalled()
  expect(mockTransaction).not.toHaveBeenCalled()
}

beforeEach(() => {
  jest.clearAllMocks()
  process.env.CRON_SECRET = DUMMY_SECRET
  mockFindMany.mockResolvedValue([])
  mockUpdate.mockResolvedValue({})
  mockHistoryCreate.mockResolvedValue({})
  mockNotifyCreate.mockResolvedValue({})
  mockTransaction.mockResolvedValue([])
  mockCalculate.mockResolvedValue(tierResult())
})

afterAll(() => {
  if (originalSecret === undefined) delete process.env.CRON_SECRET
  else process.env.CRON_SECRET = originalSecret
})

describe('GET /api/cron/promote-tiers auth', () => {
  it('returns 501 and runs no mutations when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    const res = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    expect(res.status).toBe(501)
    expectNoMutations()
  })

  it('returns 401 and runs no mutations without an Authorization header', async () => {
    const res = await GET(makeReq())
    expect(res.status).toBe(401)
    expectNoMutations()
  })

  it('returns 401 and runs no mutations with a wrong secret', async () => {
    const res = await GET(makeReq('Bearer wrong-dummy-secret'))
    expect(res.status).toBe(401)
    expectNoMutations()
  })

  it('runs with the correct dummy secret', async () => {
    const res = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ processed: 0, promoted: 0, notified: 0 })
    expect(mockFindMany).toHaveBeenCalledWith({
      where: { role: { in: ['creator', 'publisher', 'moderator'] } },
      select: { id: true, role: true, tier: true },
    })
  })
})

describe('GET /api/cron/promote-tiers promotion rules', () => {
  it('promotes a qualifying user, records history, and notifies', async () => {
    mockFindMany.mockResolvedValue([{ id: 'user-1', role: 'creator', tier: 1 }])
    mockCalculate.mockResolvedValue(
      tierResult({ suggestedTier: 2, autoTier: 2, shouldUpgrade: true }),
    )
    const res = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ processed: 1, promoted: 1, notified: 1 })
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        tier: 2,
        lastTierUpgradeAt: expect.any(Date),
        tierUpgradeCount: { increment: 1 },
      },
    })
    expect(mockHistoryCreate).toHaveBeenCalledWith({
      data: { userId: 'user-1', fromTier: 1, toTier: 2, reason: 'auto' },
    })
    expect(mockNotifyCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        type: 'tier_upgrade',
        data: expect.objectContaining({ fromTier: 1, toTier: 2 }),
      }),
    })
  })

  it('does not promote users who do not qualify or need admin approval', async () => {
    mockFindMany.mockResolvedValue([
      { id: 'user-1', role: 'creator', tier: 1 },
      { id: 'user-2', role: 'creator', tier: 3 },
    ])
    mockCalculate.mockResolvedValueOnce(tierResult()).mockResolvedValueOnce(
      tierResult({
        currentTier: 3,
        suggestedTier: 3,
        autoTier: 3,
        pendingApprovalTier: 4,
        requiresAdminApproval: true,
      }),
    )
    const res = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    await expect(res.json()).resolves.toEqual({ processed: 2, promoted: 0, notified: 0 })
    expect(mockTransaction).not.toHaveBeenCalled()
    expect(mockNotifyCreate).not.toHaveBeenCalled()
  })

  it('promotes to the auto tier even when a gated tier is pending approval', async () => {
    mockFindMany.mockResolvedValue([{ id: 'user-1', role: 'creator', tier: 2 }])
    mockCalculate.mockResolvedValue(
      tierResult({
        currentTier: 2,
        suggestedTier: 3,
        autoTier: 3,
        pendingApprovalTier: 4,
        shouldUpgrade: true,
        requiresAdminApproval: true,
      }),
    )
    const res = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    await expect(res.json()).resolves.toEqual({ processed: 1, promoted: 1, notified: 1 })
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ tier: 3 }) }),
    )
  })

  it('still counts a promotion when the notification insert fails', async () => {
    mockFindMany.mockResolvedValue([{ id: 'user-1', role: 'publisher', tier: 1 }])
    mockCalculate.mockResolvedValue(
      tierResult({ suggestedTier: 2, autoTier: 2, shouldUpgrade: true }),
    )
    mockNotifyCreate.mockRejectedValue(new Error('notify down'))
    const res = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    await expect(res.json()).resolves.toEqual({ processed: 1, promoted: 1, notified: 0 })
  })

  it('isolates a per-user failure and continues with the rest', async () => {
    mockFindMany.mockResolvedValue([
      { id: 'user-1', role: 'creator', tier: 1 },
      { id: 'user-2', role: 'creator', tier: 1 },
    ])
    mockCalculate
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(tierResult({ suggestedTier: 2, autoTier: 2, shouldUpgrade: true }))
    const res = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ processed: 2, promoted: 1, notified: 1 })
  })

  it('is idempotent: a second run after promotion makes no further mutations', async () => {
    // Stateful fakes: the stored tier advances on update, and the
    // calculation then reports no further upgrade, as the real engine does.
    const stored = { id: 'user-1', role: 'creator', tier: 1 }
    mockFindMany.mockImplementation(async () => [{ ...stored }])
    mockUpdate.mockImplementation(async (args: { data: { tier: number } }) => {
      stored.tier = args.data.tier
      return {}
    })
    mockCalculate.mockImplementation(async () =>
      stored.tier < 2
        ? tierResult({
            currentTier: stored.tier,
            suggestedTier: 2,
            autoTier: 2,
            shouldUpgrade: true,
          })
        : tierResult({
            currentTier: stored.tier,
            suggestedTier: stored.tier,
            autoTier: stored.tier,
          }),
    )

    const first = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    await expect(first.json()).resolves.toEqual({ processed: 1, promoted: 1, notified: 1 })

    const second = await GET(makeReq(`Bearer ${DUMMY_SECRET}`))
    await expect(second.json()).resolves.toEqual({ processed: 1, promoted: 0, notified: 0 })

    expect(mockTransaction).toHaveBeenCalledTimes(1)
    expect(mockHistoryCreate).toHaveBeenCalledTimes(1)
    expect(mockNotifyCreate).toHaveBeenCalledTimes(1)
    expect(stored.tier).toBe(2)
  })
})
