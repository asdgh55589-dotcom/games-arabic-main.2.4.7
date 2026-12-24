/** Public mod rating API: GET average/own rating, POST set/change + review. */
import { GET, POST } from '../route'

jest.mock('@/lib/db', () => {
  const db: any = {
    mod: { findUnique: jest.fn(), update: jest.fn() },
    modRating: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    modComment: { findUnique: jest.fn(), update: jest.fn() },
  }
  db.$transaction = jest.fn(async (fn: any) => fn(db))
  return { db }
})

jest.mock('@/lib/auth', () => ({ getOptionalSession: jest.fn() }))
jest.mock('@/lib/rate-limit', () => ({
  rateLimit: jest.fn(async () => ({ success: true, remaining: 9, resetAt: 0, limit: 10 })),
}))
jest.mock('@/lib/ip-ban', () => ({ isRequestIpBanned: jest.fn(async () => false) }))
jest.mock('@/lib/ratings', () => ({ recomputeModRatings: jest.fn() }))
jest.mock('@/lib/comments/repository', () => ({
  createRatingComment: jest.fn(),
  deleteCommentSubtree: jest.fn(),
}))
jest.mock('@/lib/error-reporting', () => ({ reportError: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

import { getOptionalSession } from '@/lib/auth'
import { createRatingComment } from '@/lib/comments/repository'
import { db } from '@/lib/db'
import { isRequestIpBanned } from '@/lib/ip-ban'
import { rateLimit } from '@/lib/rate-limit'
import { recomputeModRatings } from '@/lib/ratings'

const session = getOptionalSession as jest.Mock
const modFind = db.mod.findUnique as jest.Mock
const ratingFind = db.modRating.findUnique as jest.Mock
const ratingCreate = db.modRating.create as jest.Mock
const ratingUpdate = db.modRating.update as jest.Mock
const commentFind = db.modComment.findUnique as jest.Mock
const commentUpdate = db.modComment.update as jest.Mock
const transaction = db.$transaction as jest.Mock
const createReview = createRatingComment as jest.Mock
const recompute = recomputeModRatings as jest.Mock

const user = { id: 'user-1', role: 'member' }
const params = Promise.resolve({ slug: 'test-mod' })
const published = {
  id: 'mod-1',
  authorId: 'author-1',
  workflowStatus: 'PUBLISHED',
  rating: 4.2,
  ratingCount: 10,
}

function req(body?: unknown) {
  return { url: 'http://x/api/mods/test-mod/rating', json: async () => body ?? {} } as any
}

beforeEach(() => {
  jest.clearAllMocks()
  session.mockResolvedValue(user)
  modFind.mockResolvedValue(published)
  ratingFind.mockResolvedValue(null)
  ratingCreate.mockResolvedValue({ id: 'rating-1' })
  ratingUpdate.mockResolvedValue({})
  commentFind.mockResolvedValue(null)
  commentUpdate.mockResolvedValue({})
  transaction.mockImplementation(async (fn: any) => fn(db))
  createReview.mockResolvedValue({ id: 'review-1' })
  recompute.mockResolvedValue(undefined)
  ;(rateLimit as jest.Mock).mockResolvedValue({ success: true })
  ;(isRequestIpBanned as jest.Mock).mockResolvedValue(false)
})

describe('GET /api/mods/[slug]/rating', () => {
  it('returns null viewer fields for guests and the average', async () => {
    session.mockResolvedValue(null)
    const res = await GET({} as any, { params })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data).toEqual({
      rating: 4.2,
      ratingCount: 10,
      viewerRating: null,
      viewerReviewId: null,
    })
  })

  it('returns the viewer rating and linked review id', async () => {
    ratingFind.mockResolvedValue({ rating: 5, review: { id: 'review-9' } })
    const res = await GET({} as any, { params })
    expect((await res.json()).data).toEqual({
      rating: 4.2,
      ratingCount: 10,
      viewerRating: 5,
      viewerReviewId: 'review-9',
    })
  })

  it('404s for an unknown slug', async () => {
    modFind.mockResolvedValue(null)
    const res = await GET({} as any, { params })
    expect(res.status).toBe(404)
  })
})

describe('POST /api/mods/[slug]/rating', () => {
  it('401s guests before any write', async () => {
    session.mockResolvedValue(null)
    const res = await POST(req({ stars: 5 }), { params })
    expect(res.status).toBe(401)
    expect(transaction).not.toHaveBeenCalled()
  })

  it('422s invalid stars', async () => {
    const res = await POST(req({ stars: 6 }), { params })
    expect(res.status).toBe(422)
    expect((await res.json()).error.code).toBe('VALIDATION_ERROR')
    expect(transaction).not.toHaveBeenCalled()
  })

  it('404s non-PUBLISHED mods and 403s the author', async () => {
    modFind.mockResolvedValue({ ...published, workflowStatus: 'SCHEDULED' })
    expect((await POST(req({ stars: 5 }), { params })).status).toBe(404)
    modFind.mockResolvedValue({ ...published, authorId: 'user-1' })
    expect((await POST(req({ stars: 5 }), { params })).status).toBe(403)
    expect(transaction).not.toHaveBeenCalled()
  })

  it('429s on rate limit and 403s banned IPs', async () => {
    ;(rateLimit as jest.Mock).mockResolvedValueOnce({ success: false })
    expect((await POST(req({ stars: 5 }), { params })).status).toBe(429)
    ;(isRequestIpBanned as jest.Mock).mockResolvedValueOnce(true)
    const res = await POST(req({ stars: 5 }), { params })
    expect(res.status).toBe(403)
    expect((await res.json()).error.code).toBe('IP_BANNED')
    expect(transaction).not.toHaveBeenCalled()
  })

  it('creates a rating without a review and recomputes aggregates', async () => {
    modFind.mockResolvedValueOnce(published).mockResolvedValueOnce({ rating: 5, ratingCount: 11 })
    const res = await POST(req({ stars: 5 }), { params })
    expect(res.status).toBe(200)
    expect(ratingCreate).toHaveBeenCalledWith({
      data: { modId: 'mod-1', userId: 'user-1', rating: 5 },
    })
    expect(createReview).not.toHaveBeenCalled()
    expect(recompute).toHaveBeenCalledWith('mod-1')
    expect((await res.json()).data).toEqual(
      expect.objectContaining({ stars: 5, rating: 5, ratingCount: 11, viewerReviewId: null }),
    )
  })

  it('creates a linked root review comment with the rating', async () => {
    modFind.mockResolvedValueOnce(published).mockResolvedValueOnce({ rating: 4, ratingCount: 11 })
    const res = await POST(req({ stars: 4, review: '  مراجعة ممتازة  ' }), { params })
    expect(res.status).toBe(200)
    expect(createReview).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        modId: 'mod-1',
        userId: 'user-1',
        text: 'مراجعة ممتازة',
        ratingId: 'rating-1',
      }),
    )
    expect((await res.json()).data.viewerReviewId).toBe('review-1')
  })

  it('changes stars and review text, and keeps the review when no text is given', async () => {
    ratingFind.mockResolvedValue({ id: 'rating-2' })
    commentFind.mockResolvedValue({ id: 'review-2' })
    modFind.mockResolvedValueOnce(published).mockResolvedValueOnce({ rating: 3, ratingCount: 10 })

    const changed = await POST(req({ stars: 2, review: 'مراجعة معدلة' }), { params })
    expect(changed.status).toBe(200)
    expect(ratingUpdate).toHaveBeenCalledWith({
      where: { id: 'rating-2' },
      data: { rating: 2 },
    })
    expect(commentUpdate).toHaveBeenCalledWith({
      where: { id: 'review-2' },
      data: { text: 'مراجعة معدلة', isEdited: true },
    })
    expect(createReview).not.toHaveBeenCalled()

    commentUpdate.mockClear()
    const kept = await POST(req({ stars: 1 }), { params })
    expect(kept.status).toBe(200)
    expect(commentUpdate).not.toHaveBeenCalled()
    expect((await kept.json()).data.viewerReviewId).toBe('review-2')
  })

  it('changing stars with identical review text never marks it edited', async () => {
    ratingFind.mockResolvedValue({ id: 'rating-2' })
    commentFind.mockResolvedValue({ id: 'review-2', text: 'نفس المراجعة' })
    modFind.mockResolvedValueOnce(published).mockResolvedValueOnce({ rating: 3, ratingCount: 10 })
    const res = await POST(req({ stars: 3, review: 'نفس المراجعة' }), { params })
    expect(res.status).toBe(200)
    expect(ratingUpdate).toHaveBeenCalledWith({
      where: { id: 'rating-2' },
      data: { rating: 3 },
    })
    expect(commentUpdate).not.toHaveBeenCalled()
    expect((await res.json()).data.viewerReviewId).toBe('review-2')
  })

  it('adds a review later when the rating had none', async () => {
    ratingFind.mockResolvedValue({ id: 'rating-3' })
    modFind.mockResolvedValueOnce(published).mockResolvedValueOnce({ rating: 2, ratingCount: 10 })
    const res = await POST(req({ stars: 2, review: 'مراجعة لاحقة' }), { params })
    expect(res.status).toBe(200)
    expect(createReview).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ ratingId: 'rating-3', text: 'مراجعة لاحقة' }),
    )
  })

  it('recovers from a P2002 race with fresh server state', async () => {
    transaction.mockImplementationOnce(async () => {
      throw { code: 'P2002' }
    })
    ratingFind.mockResolvedValue({ rating: 3, review: { id: 'review-7' } })
    modFind.mockResolvedValue({ ...published, rating: 3.4, ratingCount: 12 })
    const res = await POST(req({ stars: 3 }), { params })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual(
      expect.objectContaining({ viewerRating: 3, viewerReviewId: 'review-7', ratingCount: 12 }),
    )
    expect(recompute).not.toHaveBeenCalled()
  })

  it('500s with a generic message on unexpected DB errors', async () => {
    transaction.mockImplementationOnce(async () => {
      throw new Error('raw secret detail')
    })
    const res = await POST(req({ stars: 5 }), { params })
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('raw secret detail')
  })
})
