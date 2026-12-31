/** تقييم فريق التعريب: متوسط عادي من التقييمات الفردية، وليس متوسط متوسطات. */
jest.mock('@/lib/db', () => ({
  db: {
    modRating: { groupBy: jest.fn() },
    mod: { findMany: jest.fn() },
  },
}))

import { db } from '@/lib/db'
import {
  compareByRating,
  type ModRatingTotals,
  ratingPercent,
  roundedStars,
  summarizeRatings,
  summarizeTeamRatings,
} from '@/lib/team-rating'
import { getTeamRatings } from '@/lib/team-rating-db'

const groupBy = db.modRating.groupBy as jest.Mock
const modFindMany = db.mod.findMany as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
})

describe('summarizeRatings', () => {
  it('averages individual ratings across translations: (5+4) on one and (3) on another → 4.0 · 80% · 3', () => {
    const summary = summarizeRatings([5, 4, 3])
    expect(summary.rating).toBe(4)
    expect(roundedStars(summary)).toBe(4)
    expect(ratingPercent(summary)).toBe(80)
    expect(summary.reviews).toBe(3)
  })

  it('is not an average of per-translation averages', () => {
    // متوسط المتوسطات هنا = (4.5 + 3) ÷ 2 = 3.75، وهو خطأ
    expect(summarizeRatings([5, 4, 3]).rating).not.toBe(3.75)
  })

  it('computes the percent from the unrounded average', () => {
    const summary = summarizeRatings([5, 4, 4]) // 4.3333
    expect(roundedStars(summary)).toBe(4.3)
    expect(summary.percent).toBe(87) // 86.67 ← 87
  })

  it('returns the empty summary when there are no ratings', () => {
    expect(summarizeRatings([])).toEqual({ rating: 0, reviews: 0, percent: 0 })
  })
})

describe('compareByRating', () => {
  it('orders by rating, then by more ratings, and puts unrated teams last', () => {
    const rows = [
      { rating: 0, reviews: 0, percent: 0 },
      { rating: 4, reviews: 3, percent: 80 },
      { rating: 4.6, reviews: 2, percent: 92 },
      { rating: 4, reviews: 10, percent: 80 },
    ]
    expect(rows.sort(compareByRating).map((row) => `${row.rating}/${row.reviews}`)).toEqual([
      '4.6/2',
      '4/10',
      '4/3',
      '0/0',
    ])
  })
})

const totals = (rows: Array<[string, number[]]>): ModRatingTotals[] =>
  rows.map(([modId, values]) => ({
    modId,
    sum: values.reduce((sum, value) => sum + value, 0),
    count: values.length,
  }))

const teamMap = (pairs: Array<[string, string]>) => new Map(pairs)

describe('summarizeTeamRatings — الحالات الأربع', () => {
  it('تعديل تقييم ينعكس في القراءة التالية', () => {
    const before = summarizeTeamRatings(
      totals([
        ['mod-a', [5, 4]],
        ['mod-b', [3]],
      ]),
      teamMap([
        ['mod-a', 'team-1'],
        ['mod-b', 'team-1'],
      ]),
    )
    // المستخدم عدّل تقييمه من 5 إلى 2
    const after = summarizeTeamRatings(
      totals([
        ['mod-a', [2, 4]],
        ['mod-b', [3]],
      ]),
      teamMap([
        ['mod-a', 'team-1'],
        ['mod-b', 'team-1'],
      ]),
    )
    expect(before.get('team-1')).toEqual({ rating: 4, reviews: 3, percent: 80 })
    expect(after.get('team-1')).toEqual({ rating: 3, reviews: 3, percent: 60 })
  })

  it('حذف تقييم ينعكس في القراءة التالية', () => {
    const after = summarizeTeamRatings(
      totals([
        ['mod-a', [5, 4]],
        ['mod-b', []],
      ]),
      teamMap([
        ['mod-a', 'team-1'],
        ['mod-b', 'team-1'],
      ]),
    )
    expect(after.get('team-1')).toEqual({ rating: 4.5, reviews: 2, percent: 90 })
  })

  it('نقل تعريب إلى فريق آخر ينقل تقييماته معه', () => {
    const moved = summarizeTeamRatings(
      totals([
        ['mod-a', [5, 4]],
        ['mod-b', [3]],
      ]),
      teamMap([
        ['mod-a', 'team-1'],
        ['mod-b', 'team-2'],
      ]),
    )
    expect(moved.get('team-1')).toEqual({ rating: 4.5, reviews: 2, percent: 90 })
    expect(moved.get('team-2')).toEqual({ rating: 3, reviews: 1, percent: 60 })
  })

  it('التعريب مربوط بفريق واحد في المخطط، فلا يُحتسب لفريقين', () => {
    const shared = summarizeTeamRatings(
      totals([['mod-a', [5, 4]]]),
      teamMap([
        ['mod-a', 'team-1'],
        ['mod-b', 'team-2'],
      ]),
    )
    expect(shared.get('team-1')).toEqual({ rating: 4.5, reviews: 2, percent: 90 })
    expect(shared.has('team-2')).toBe(false)
  })
})

describe('getTeamRatings', () => {
  it('sums every rating of every published translation before dividing', async () => {
    groupBy.mockResolvedValue([
      { modId: 'mod-a', _sum: { rating: 9 }, _count: { rating: 2 } },
      { modId: 'mod-b', _sum: { rating: 3 }, _count: { rating: 1 } },
    ])
    modFindMany.mockResolvedValue([
      { id: 'mod-a', teamId: 'team-1' },
      { id: 'mod-b', teamId: 'team-1' },
    ])

    const result = await getTeamRatings(['team-1'])

    expect(result.get('team-1')).toEqual({ rating: 4, reviews: 3, percent: 80 })
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          mod: { teamId: { in: ['team-1'] }, workflowStatus: 'PUBLISHED', archivedAt: null },
        },
      }),
    )
  })

  it('returns an empty map without querying when there are no teams', async () => {
    const result = await getTeamRatings([])
    expect(result.size).toBe(0)
    expect(groupBy).not.toHaveBeenCalled()
  })
})
