jest.mock('@/lib/db', () => ({
  db: {
    user: { findUnique: jest.fn(), update: jest.fn() },
    workflowEntry: { count: jest.fn() },
    tierRule: { findMany: jest.fn() },
    tierHistory: { create: jest.fn() },
    notification: { create: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/application/use-cases/factory', () => ({ getUseCases: jest.fn() }))

import { getUseCases } from '@/application/use-cases/factory'
import { db } from '@/lib/db'
import { calculateUserTier, checkAndUpgradeTier, revokeTier, upgradeUser } from '@/lib/tier-engine'

const mockFindUser = db.user.findUnique as jest.Mock
const mockUpdateUser = db.user.update as jest.Mock
const mockWorkflowCount = db.workflowEntry.count as jest.Mock
const mockTierRules = db.tierRule.findMany as jest.Mock
const mockHistoryCreate = db.tierHistory.create as jest.Mock
const mockTransaction = db.$transaction as jest.Mock
const mockGetUseCases = getUseCases as jest.Mock
const mockSendTierUpgrade = jest.fn()
const mockNotifyCreate = (db as any).notification.create as jest.Mock

const DAY_MS = 24 * 60 * 60 * 1000

function mods(count: number, rating = 5, ratingCount = 5) {
  return Array.from({ length: count }, (_, i) => ({
    id: `mod-${i}`,
    rating,
    ratingCount,
    downloads: 100,
    endorsements: 1,
  }))
}

function user(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    role: 'creator',
    tier: 1,
    joinedAt: new Date(Date.now() - 400 * DAY_MS),
    createdAt: new Date(Date.now() - 400 * DAY_MS),
    mods: [],
    ...overrides,
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockWorkflowCount.mockResolvedValue(0)
  mockTierRules.mockResolvedValue([])
  mockUpdateUser.mockResolvedValue({})
  mockHistoryCreate.mockResolvedValue({})
  mockNotifyCreate.mockResolvedValue({})
  mockTransaction.mockResolvedValue([])
  mockSendTierUpgrade.mockResolvedValue(undefined)
  mockGetUseCases.mockReturnValue({ sendTierUpgrade: { execute: mockSendTierUpgrade } })
})

describe('calculateUserTier', () => {
  it('returns a zeroed result for a missing user', async () => {
    mockFindUser.mockResolvedValue(null)
    const result = await calculateUserTier('ghost')
    expect(result).toMatchObject({
      currentTier: 0,
      suggestedTier: 0,
      shouldUpgrade: false,
      requiresAdminApproval: false,
      nextTierRequirements: null,
    })
  })

  it.each(['member', 'owner'])('keeps fixed-tier role %s in place', async (role) => {
    mockFindUser.mockResolvedValue(user({ role, tier: role === 'owner' ? 1 : 0, mods: mods(99) }))
    const result = await calculateUserTier('user-1')
    expect(result.shouldUpgrade).toBe(false)
    expect(result.suggestedTier).toBe(result.currentTier)
    expect(mockWorkflowCount).not.toHaveBeenCalled()
  })

  it('suggests creator tier 2 at 5 published mods with rating >= 4.0', async () => {
    mockFindUser.mockResolvedValue(user({ mods: mods(5, 4.0) }))
    const result = await calculateUserTier('user-1')
    expect(result).toMatchObject({ currentTier: 1, suggestedTier: 2, shouldUpgrade: true })
    expect(result.progress.publishedCount).toBe(5)
    expect(result.progress.averageRating).toBe(4.0)
  })

  it('does not suggest an upgrade below the count or rating threshold', async () => {
    mockFindUser.mockResolvedValue(user({ mods: mods(5, 3.9) }))
    await expect(calculateUserTier('user-1')).resolves.toMatchObject({
      suggestedTier: 1,
      shouldUpgrade: false,
    })
    mockFindUser.mockResolvedValue(user({ mods: mods(4, 5) }))
    await expect(calculateUserTier('user-1')).resolves.toMatchObject({
      suggestedTier: 1,
      shouldUpgrade: false,
    })
  })

  it('ignores mods with fewer than 5 ratings in the average rating', async () => {
    const mixed = [...mods(5, 5, 5), ...mods(5, 0, 0)]
    mockFindUser.mockResolvedValue(user({ tier: 2, mods: mixed }))
    const result = await calculateUserTier('user-1')
    expect(result.progress.averageRating).toBe(5)
    expect(result.progress.publishedCount).toBe(10)
  })

  it('flags admin approval instead of auto-suggesting gated creator tiers', async () => {
    // Tier 3 user meeting tier 4 thresholds (30 mods, 4.5 rating).
    mockFindUser.mockResolvedValue(user({ tier: 3, mods: mods(30, 4.6) }))
    const result = await calculateUserTier('user-1')
    expect(result.suggestedTier).toBe(3)
    expect(result.autoTier).toBe(3)
    expect(result.pendingApprovalTier).toBe(4)
    expect(result.shouldUpgrade).toBe(false)
    expect(result.requiresAdminApproval).toBe(true)
  })

  it('starts a tier 0 progressive user at tier 1', async () => {
    mockFindUser.mockResolvedValue(user({ tier: 0, mods: [] }))
    const result = await calculateUserTier('user-1')
    expect(result).toMatchObject({ currentTier: 0, suggestedTier: 1, shouldUpgrade: true })
  })

  it('exact scenario: creator tier 2 qualifying for tier 3 (auto) and tier 4 (approval)', async () => {
    mockFindUser.mockResolvedValue(user({ tier: 2, mods: mods(35, 4.6, 5) }))
    const result = await calculateUserTier('user-1')
    expect(result.autoTier).toBe(3)
    expect(result.pendingApprovalTier).toBe(4)
    expect(result.shouldUpgrade).toBe(true)
  })

  it('15 mods with a single 5-star rating each do not qualify', async () => {
    mockFindUser.mockResolvedValue(user({ tier: 1, mods: mods(15, 5, 1) }))
    const result = await calculateUserTier('user-1')
    expect(result.progress.averageRating).toBe(0)
    expect(result.autoTier).toBe(1)
    expect(result.shouldUpgrade).toBe(false)
  })

  it('mods with exactly 5 ratings count toward the average (boundary)', async () => {
    mockFindUser.mockResolvedValue(user({ tier: 1, mods: mods(15, 5, 5) }))
    const atBoundary = await calculateUserTier('user-1')
    expect(atBoundary.progress.averageRating).toBe(5)
    expect(atBoundary.autoTier).toBe(3)
    mockFindUser.mockResolvedValue(user({ tier: 1, mods: mods(15, 5, 4) }))
    const belowBoundary = await calculateUserTier('user-1')
    expect(belowBoundary.progress.averageRating).toBe(0)
    expect(belowBoundary.autoTier).toBe(1)
  })

  it('never suggests a downgrade', async () => {
    mockFindUser.mockResolvedValue(user({ tier: 4, mods: mods(1, 3, 5) }))
    const result = await calculateUserTier('user-1')
    expect(result.autoTier).toBe(4)
    expect(result.shouldUpgrade).toBe(false)
    expect(result.pendingApprovalTier).toBeNull()
  })

  it('uses reviews and months active for moderators', async () => {
    mockFindUser.mockResolvedValue(user({ role: 'moderator', tier: 1 }))
    mockWorkflowCount.mockResolvedValue(150)
    const result = await calculateUserTier('user-1')
    expect(result).toMatchObject({ suggestedTier: 2, shouldUpgrade: true })
    expect(result.progress.reviewsCount).toBe(150)
    expect(result.progress.monthsActive).toBeGreaterThanOrEqual(12)
  })

  it('treats a failing workflow count as zero reviews', async () => {
    mockFindUser.mockResolvedValue(user({ role: 'moderator', tier: 1 }))
    mockWorkflowCount.mockRejectedValue(new Error('db down'))
    const result = await calculateUserTier('user-1')
    expect(result.progress.reviewsCount).toBe(0)
    expect(result.shouldUpgrade).toBe(false)
  })
})

describe('checkAndUpgradeTier', () => {
  it('returns not upgraded for a missing user', async () => {
    mockFindUser.mockResolvedValue(null)
    await expect(checkAndUpgradeTier('ghost')).resolves.toEqual({ upgraded: false })
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it('auto-upgrades a qualifying creator and records history', async () => {
    mockFindUser.mockImplementation(async (args: { select?: unknown }) =>
      args.select ? { role: 'creator', tier: 1 } : user({ mods: mods(5, 4.5) }),
    )
    await expect(checkAndUpgradeTier('user-1')).resolves.toEqual({
      upgraded: true,
      newTier: 2,
      pendingApprovalTier: null,
    })
    expect(mockUpdateUser).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        tier: 2,
        lastTierUpgradeAt: expect.any(Date),
        tierUpgradeCount: { increment: 1 },
      },
    })
    expect(mockHistoryCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'user-1', fromTier: 1, toTier: 2, reason: 'auto' }),
    })
  })

  it('auto-upgrades to tier 3 even though gated tier 4 also qualifies', async () => {
    mockFindUser.mockImplementation(async (args: { select?: unknown }) =>
      args.select ? { role: 'creator', tier: 2 } : user({ tier: 2, mods: mods(35, 4.6, 5) }),
    )
    await expect(checkAndUpgradeTier('user-1')).resolves.toEqual({
      upgraded: true,
      newTier: 3,
      pendingApprovalTier: 4,
    })
    expect(mockUpdateUser).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ tier: 3 }) }),
    )
  })

  it('falls back to generic TierRule matching for non-progressive roles', async () => {
    mockFindUser.mockImplementation(async (args: { select?: unknown }) =>
      args.select
        ? { role: 'admin', tier: 1 }
        : user({ role: 'admin', tier: 1, mods: mods(10, 5) }),
    )
    mockTierRules.mockResolvedValue([
      {
        tier: 3,
        requiredMods: 50,
        requiredDownloads: 0,
        requiredRating: 0,
        requiredQualityScore: 0,
      },
      {
        tier: 2,
        requiredMods: 5,
        requiredDownloads: 0,
        requiredRating: 4,
        requiredQualityScore: 0,
      },
    ])
    // Legacy fallback must not cross the gated admin tier 2 or the role cap.
    await expect(checkAndUpgradeTier('user-1')).resolves.toEqual({ upgraded: false })
    expect(mockTierRules).toHaveBeenCalledWith({ orderBy: { tier: 'desc' } })
    expect(mockTransaction).not.toHaveBeenCalled()
  })

  it('does not downgrade when the best matching rule is at or below the current tier', async () => {
    mockFindUser.mockImplementation(async (args: { select?: unknown }) =>
      args.select
        ? { role: 'admin', tier: 2 }
        : user({ role: 'admin', tier: 2, mods: mods(10, 5) }),
    )
    mockTierRules.mockResolvedValue([
      {
        tier: 2,
        requiredMods: 5,
        requiredDownloads: 0,
        requiredRating: 4,
        requiredQualityScore: 0,
      },
    ])
    await expect(checkAndUpgradeTier('user-1')).resolves.toEqual({ upgraded: false })
    expect(mockTransaction).not.toHaveBeenCalled()
  })
})

describe('upgradeUser / revokeTier', () => {
  it('no-ops for a missing user', async () => {
    mockFindUser.mockResolvedValue(null)
    await upgradeUser('ghost', 2, 'admin')
    await revokeTier('ghost', 'admin-1')
    expect(mockTransaction).not.toHaveBeenCalled()
    expect(mockSendTierUpgrade).not.toHaveBeenCalled()
  })

  it('upgrades in a transaction and sends the tier notification', async () => {
    mockFindUser.mockResolvedValue(user({ tier: 1 }))
    await upgradeUser('user-1', 2, 'manual', 'admin-1', 'good work')
    expect(mockTransaction).toHaveBeenCalledTimes(1)
    expect(mockHistoryCreate).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        fromTier: 1,
        toTier: 2,
        reason: 'manual',
        triggeredBy: 'admin-1',
        notes: 'good work',
      },
    })
    expect(mockSendTierUpgrade).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1', fromTier: 1, toTier: 2, reason: 'manual' }),
    )
  })

  it('swallows notification failures after the transaction', async () => {
    mockFindUser.mockResolvedValue(user({ tier: 1 }))
    mockSendTierUpgrade.mockRejectedValue(new Error('notify down'))
    await expect(upgradeUser('user-1', 2, 'auto')).resolves.toBeUndefined()
    expect(mockTransaction).toHaveBeenCalledTimes(1)
  })

  it('revokes to the role floor and sends a tier_upgrade notification', async () => {
    mockFindUser.mockResolvedValue(user({ tier: 3 }))
    await revokeTier('user-1', 'admin-1', 'policy')
    expect(mockUpdateUser).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { tier: 1 },
    })
    expect(mockHistoryCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        fromTier: 3,
        toTier: 1,
        reason: 'admin',
        triggeredBy: 'admin-1',
        notes: 'policy',
      }),
    })
    expect(mockNotifyCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-1',
        actorId: 'admin-1',
        type: 'tier_upgrade',
        data: expect.objectContaining({ oldTier: 3, newTier: 1 }),
      }),
    })
  })

  it('revokes a member to tier 0 (member floor)', async () => {
    mockFindUser.mockResolvedValue(user({ role: 'member', tier: 2 }))
    await revokeTier('user-1', 'admin-1')
    expect(mockUpdateUser).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { tier: 0 },
    })
  })
})
