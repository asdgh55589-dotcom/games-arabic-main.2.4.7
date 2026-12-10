jest.mock('@/lib/db', () => ({
  db: {
    teamPoints: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    pointsTransaction: { create: jest.fn(), findMany: jest.fn() },
  },
}))
jest.mock('@/lib/audit', () => ({ logAction: jest.fn() }))

import { db } from '@/lib/db'
import {
  awardPoints,
  calculateLevel,
  deductPoints,
  getLevelInfo,
  getTeamPoints,
} from '@/lib/points'

const mockFind = db.teamPoints.findUnique as jest.Mock
const mockCreate = db.teamPoints.create as jest.Mock
const mockUpdate = db.teamPoints.update as jest.Mock
const mockTxCreate = db.pointsTransaction.create as jest.Mock
const mockTxFindMany = db.pointsTransaction.findMany as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  mockCreate.mockResolvedValue({})
  mockUpdate.mockResolvedValue({})
  mockTxCreate.mockResolvedValue({})
  mockTxFindMany.mockResolvedValue([])
})

describe('calculateLevel / getLevelInfo', () => {
  it.each([
    [0, 1],
    [499, 1],
    [500, 2],
    [1999, 2],
    [2000, 3],
    [4500, 4],
    [8000, 5],
  ])('calculateLevel(%i) = %i', (points, level) => {
    expect(calculateLevel(points)).toBe(level)
  })

  it('returns level metadata and caps above the top defined level', () => {
    expect(getLevelInfo(1)).toMatchObject({ name: 'Beginner', minPoints: 0, nextPoints: 500 })
    expect(getLevelInfo(2)).toMatchObject({ name: 'Translator', minPoints: 500 })
    const top = getLevelInfo(99)
    expect(top.name).toBe('Legend')
    expect(top.minPoints).toBe(8000)
    expect(top.nextPoints).toBe(8000)
    expect(typeof top.nameAr).toBe('string')
    expect(top.nameAr.length).toBeGreaterThan(0)
  })

  // TODO(bug): getLevelInfo thresholds (1500/3000/5000/8000 for levels
  // 3/4/5/6) disagree with calculateLevel, which reaches those levels at
  // 2000/4500/8000/12500. Progress can hit 100% without levelling up.
  it.skip('level thresholds agree between getLevelInfo and calculateLevel', () => {
    for (let level = 1; level <= 6; level++) {
      expect(calculateLevel(getLevelInfo(level).minPoints)).toBe(level)
    }
  })

  // TODO(bug): getLevelInfo(0) indexes levels[-1] and throws, although
  // tier 0 is a valid stored value elsewhere in the tier system.
  it.skip('getLevelInfo(0) returns the lowest level instead of throwing', () => {
    expect(getLevelInfo(0).name).toBe('Beginner')
  })
})

describe('awardPoints', () => {
  it('creates a balance row and a transaction for a new team', async () => {
    mockFind.mockResolvedValue(null)
    const result = await awardPoints('team-1', 600, 'mod published')
    expect(result).toEqual({ newTotal: 600, newLevel: 2, leveledUp: true })
    expect(mockCreate).toHaveBeenCalledWith({
      data: { teamId: 'team-1', points: 600, level: 2 },
    })
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(mockTxCreate).toHaveBeenCalledWith({
      data: {
        teamId: 'team-1',
        points: 600,
        reason: 'mod published',
        referenceType: null,
        referenceId: null,
      },
    })
  })

  it('updates an existing balance and reports no level-up within a level', async () => {
    mockFind.mockResolvedValue({ teamId: 'team-1', points: 100, level: 1 })
    const result = await awardPoints('team-1', 50, 'review', 'mod', 'mod-9')
    expect(result).toEqual({ newTotal: 150, newLevel: 1, leveledUp: false })
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { teamId: 'team-1' },
      data: { points: 150, level: 1, lastUpdated: expect.any(Date) },
    })
    expect(mockTxCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ referenceType: 'mod', referenceId: 'mod-9' }),
    })
  })

  // TODO(bug): awardPoints has no floor, so a negative award larger than
  // the balance stores negative points and calculateLevel returns NaN.
  it.skip('a negative award cannot drive the balance below zero', async () => {
    mockFind.mockResolvedValue({ teamId: 'team-1', points: 10, level: 1 })
    const result = await awardPoints('team-1', -100, 'correction')
    expect(result.newTotal).toBeGreaterThanOrEqual(0)
    expect(Number.isNaN(result.newLevel)).toBe(false)
  })
})

describe('deductPoints', () => {
  it('deducts, recomputes level, and records a negative transaction', async () => {
    mockFind.mockResolvedValue({ teamId: 'team-1', points: 600, level: 2 })
    const result = await deductPoints('team-1', 200, 'penalty')
    expect(result).toEqual({ newTotal: 400, newLevel: 1 })
    expect(mockUpdate).toHaveBeenCalledWith({
      where: { teamId: 'team-1' },
      data: { points: 400, level: 1, lastUpdated: expect.any(Date) },
    })
    expect(mockTxCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ points: -200, reason: 'penalty' }),
    })
  })

  it('clamps the balance at zero', async () => {
    mockFind.mockResolvedValue({ teamId: 'team-1', points: 30, level: 1 })
    await expect(deductPoints('team-1', 999, 'penalty')).resolves.toEqual({
      newTotal: 0,
      newLevel: 1,
    })
  })

  it('does not create a balance row when deducting from an unknown team', async () => {
    mockFind.mockResolvedValue(null)
    await expect(deductPoints('ghost', 10, 'penalty')).resolves.toEqual({
      newTotal: 0,
      newLevel: 1,
    })
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})

describe('getTeamPoints', () => {
  it('returns a zeroed default without querying transactions', async () => {
    mockFind.mockResolvedValue(null)
    const result = await getTeamPoints('team-1')
    expect(result).toMatchObject({ points: 0, level: 1, progress: 0, transactions: [] })
    expect(mockTxFindMany).not.toHaveBeenCalled()
  })

  it('returns balance, progress, and the latest 20 transactions', async () => {
    mockFind.mockResolvedValue({ teamId: 'team-1', points: 750, level: 2 })
    mockTxFindMany.mockResolvedValue([{ id: 'tx-1' }])
    const result = await getTeamPoints('team-1')
    // Level 2 spans 500..1500 in getLevelInfo, so 750 is 25% through it.
    expect(result.progress).toBe(25)
    expect(result.transactions).toEqual([{ id: 'tx-1' }])
    expect(mockTxFindMany).toHaveBeenCalledWith({
      where: { teamId: 'team-1' },
      orderBy: { createdAt: 'desc' },
      take: 20,
    })
  })

  it('caps progress at 100', async () => {
    mockFind.mockResolvedValue({ teamId: 'team-1', points: 99999, level: 2 })
    const result = await getTeamPoints('team-1')
    expect(result.progress).toBe(100)
  })
})
