/** Shared rating recompute helper: arithmetic, written fields, and quality score. */
import { recomputeModRatings } from '@/lib/ratings'

jest.mock('@/lib/db', () => ({
  db: {
    modRating: { findMany: jest.fn() },
    mod: { update: jest.fn() },
  },
}))

jest.mock('@/lib/quality-score', () => ({
  updateModQualityScore: jest.fn(),
}))

import { db } from '@/lib/db'
import { updateModQualityScore } from '@/lib/quality-score'

const findMany = db.modRating.findMany as jest.Mock
const modUpdate = db.mod.update as jest.Mock
const qualityScore = updateModQualityScore as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  modUpdate.mockResolvedValue({})
  qualityScore.mockResolvedValue(undefined)
})

describe('recomputeModRatings', () => {
  it('writes all five aggregate fields from the sum/count and updates quality score', async () => {
    findMany.mockResolvedValue([{ rating: 4 }, { rating: 5 }, { rating: 3 }])

    await recomputeModRatings('mod-1')

    expect(findMany).toHaveBeenCalledWith({
      where: { modId: 'mod-1' },
      select: { rating: true },
    })
    expect(modUpdate).toHaveBeenCalledWith({
      where: { id: 'mod-1' },
      data: {
        qualityRatingsCount: 3,
        qualityRatingsTotal: 12,
        qualityRating: 4,
        rating: 4,
        ratingCount: 3,
      },
    })
    expect(qualityScore).toHaveBeenCalledWith('mod-1')
  })

  it('rounds the average to one decimal and handles an empty rating set', async () => {
    findMany.mockResolvedValue([{ rating: 5 }, { rating: 4 }, { rating: 4 }])
    await recomputeModRatings('mod-2')
    expect(modUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ qualityRating: 4.3, rating: 4.3, ratingCount: 3 }),
      }),
    )

    findMany.mockResolvedValue([])
    await recomputeModRatings('mod-3')
    expect(modUpdate).toHaveBeenLastCalledWith({
      where: { id: 'mod-3' },
      data: {
        qualityRatingsCount: 0,
        qualityRatingsTotal: 0,
        qualityRating: 0,
        rating: 0,
        ratingCount: 0,
      },
    })
  })
})
