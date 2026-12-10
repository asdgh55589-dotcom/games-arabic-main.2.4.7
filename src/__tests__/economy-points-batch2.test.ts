jest.mock('@/lib/db', () => ({
  db: {
    $transaction: jest.fn(),
    teamPoints: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      upsert: jest.fn(),
    },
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
  InvalidPointsAmountError,
  LEVEL_TABLE,
} from '@/lib/points'

const mockDb = db as any
let row: any
let ledger: any[]

beforeEach(() => {
  jest.clearAllMocks()
  row = null
  ledger = []
  mockDb.$transaction.mockImplementation(async (cb: any) => cb(db))
  mockDb.teamPoints.findUnique.mockImplementation(async () => row)
  mockDb.teamPoints.upsert.mockImplementation(async ({ create, update }: any) => {
    if (!row) row = { ...create }
    else row = { ...row, points: row.points + update.points.increment }
    return { ...row }
  })
  mockDb.teamPoints.update.mockImplementation(async ({ data }: any) => {
    const points =
      data.points && typeof data.points === 'object'
        ? row.points - (data.points.decrement || 0) + (data.points.increment || 0)
        : (data.points ?? row.points)
    row = { ...row, ...data, points }
    return { ...row }
  })
  mockDb.teamPoints.create.mockImplementation(async ({ data }: any) => {
    row = { ...data }
    return { ...row }
  })
  mockDb.pointsTransaction.create.mockImplementation(async ({ data }: any) => {
    ledger.push(data)
    return data
  })
  mockDb.pointsTransaction.findMany.mockResolvedValue([])
})

describe('calculateLevel / getLevelInfo', () => {
  it.each([
    [0, 1],
    [499, 1],
    [500, 2],
    [1499, 2],
    [1500, 3],
    [3000, 4],
    [5000, 5],
    [7999, 5],
    [8000, 6],
    [99999, 6],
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

  it('level thresholds agree between getLevelInfo and calculateLevel', () => {
    for (let level = 1; level <= 6; level++) {
      expect(calculateLevel(getLevelInfo(level).minPoints)).toBe(level)
      expect(LEVEL_TABLE[level - 1].minPoints).toBe(getLevelInfo(level).minPoints)
    }
  })

  it('getLevelInfo(0) returns the lowest level instead of throwing', () => {
    expect(getLevelInfo(0).name).toBe('Beginner')
  })
})

describe('awardPoints', () => {
  it('creates a balance row and a transaction for a new team', async () => {
    const result = await awardPoints('team-1', 600, 'mod published')
    expect(result).toEqual({ newTotal: 600, newLevel: 2, leveledUp: true })
    expect(mockDb.teamPoints.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { teamId: 'team-1', points: 600, level: 2 },
        update: expect.objectContaining({ points: { increment: 600 } }),
      }),
    )
    expect(ledger).toEqual([
      {
        teamId: 'team-1',
        points: 600,
        reason: 'mod published',
        referenceType: null,
        referenceId: null,
      },
    ])
    expect(mockDb.$transaction).toHaveBeenCalled()
  })

  it('updates an existing balance and reports no level-up within a level', async () => {
    row = { teamId: 'team-1', points: 100, level: 1 }
    const result = await awardPoints('team-1', 50, 'review', 'mod', 'mod-9')
    expect(result).toEqual({ newTotal: 150, newLevel: 1, leveledUp: false })
    expect(row.points).toBe(150)
    expect(ledger[0]).toMatchObject({ points: 50, referenceType: 'mod', referenceId: 'mod-9' })
  })

  it('rejects a negative award with a typed error and writes nothing', async () => {
    row = { teamId: 'team-1', points: 10, level: 1 }
    await expect(awardPoints('team-1', -100, 'correction')).rejects.toBeInstanceOf(
      InvalidPointsAmountError,
    )
    expect(row.points).toBe(10)
    expect(ledger).toEqual([])
  })

  it.each([0, Number.NaN, Number.POSITIVE_INFINITY, 10001])(
    'rejects invalid award amount %s',
    async (amount) => {
      await expect(awardPoints('team-1', amount, 'x')).rejects.toBeInstanceOf(
        InvalidPointsAmountError,
      )
      expect(ledger).toEqual([])
    },
  )

  it('accepts the 10000 cap boundary', async () => {
    await expect(awardPoints('team-1', 10000, 'x')).resolves.toMatchObject({
      newTotal: 10000,
      newLevel: 6,
    })
  })
})

describe('deductPoints', () => {
  it('deducts, recomputes level, and records a negative transaction', async () => {
    row = { teamId: 'team-1', points: 600, level: 2 }
    const result = await deductPoints('team-1', 200, 'penalty')
    expect(result).toEqual({ newTotal: 400, newLevel: 1 })
    expect(row).toMatchObject({ points: 400, level: 1 })
    expect(ledger[0]).toMatchObject({ points: -200, reason: 'penalty' })
  })

  it('clamps the balance at zero and records only the actual deducted amount', async () => {
    row = { teamId: 'team-1', points: 30, level: 1 }
    await expect(deductPoints('team-1', 999, 'penalty')).resolves.toEqual({
      newTotal: 0,
      newLevel: 1,
    })
    expect(row.points).toBe(0)
    expect(ledger[0].points).toBe(-30)
  })

  it('keeps ledger sum equal to balance change', async () => {
    row = { teamId: 'team-1', points: 0, level: 1 }
    await awardPoints('team-1', 600, 'a')
    await deductPoints('team-1', 999, 'b')
    const ledgerSum = ledger.reduce((sum, entry) => sum + entry.points, 0)
    expect(ledgerSum).toBe(row.points)
  })

  it('does not create a balance row when deducting from an unknown team', async () => {
    await expect(deductPoints('ghost', 10, 'penalty')).resolves.toEqual({
      newTotal: 0,
      newLevel: 1,
    })
    expect(mockDb.teamPoints.create).not.toHaveBeenCalled()
    expect(mockDb.teamPoints.update).not.toHaveBeenCalled()
    expect(ledger[0].points).toBe(0)
  })
})

describe('getTeamPoints', () => {
  it('returns a zeroed default without querying transactions', async () => {
    const result = await getTeamPoints('team-1')
    expect(result).toMatchObject({ points: 0, level: 1, progress: 0, transactions: [] })
    expect(mockDb.pointsTransaction.findMany).not.toHaveBeenCalled()
  })

  it('returns balance, progress, and the latest 20 transactions', async () => {
    row = { teamId: 'team-1', points: 750, level: 2 }
    mockDb.pointsTransaction.findMany.mockResolvedValue([{ id: 'tx-1' }])
    const result = await getTeamPoints('team-1')
    expect(result.progress).toBe(25)
    expect(result.transactions).toEqual([{ id: 'tx-1' }])
    expect(mockDb.pointsTransaction.findMany).toHaveBeenCalledWith({
      where: { teamId: 'team-1' },
      orderBy: { createdAt: 'desc' },
      take: 20,
    })
  })

  it('derives level from points and ignores a stale stored level', async () => {
    row = { teamId: 'team-1', points: 1600, level: 2 }
    const result = await getTeamPoints('team-1')
    expect(result.level).toBe(3)
    expect(result.name).toBe('Professional')
  })

  it('level 6 progress is 100', async () => {
    row = { teamId: 'team-1', points: 8000, level: 2 }
    const result = await getTeamPoints('team-1')
    expect(result.level).toBe(6)
    expect(result.progress).toBe(100)
  })

  it('clamps progress to 0-100', async () => {
    row = { teamId: 'team-1', points: -100, level: 3 }
    const low = await getTeamPoints('team-1')
    expect(low.level).toBe(1)
    expect(low.progress).toBe(0)
    row = { teamId: 'team-1', points: 99999, level: 2 }
    const high = await getTeamPoints('team-1')
    expect(high.progress).toBe(100)
  })
})
