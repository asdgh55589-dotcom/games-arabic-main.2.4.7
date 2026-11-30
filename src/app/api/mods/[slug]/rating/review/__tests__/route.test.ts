/** Review deletion: comment subtree only, stars and aggregates untouched. */
import { DELETE } from '../route'

jest.mock('@/lib/db', () => ({
  db: {
    mod: { findUnique: jest.fn(), update: jest.fn() },
    modRating: { findUnique: jest.fn(), update: jest.fn() },
  },
}))

jest.mock('@/lib/auth', () => ({ getOptionalSession: jest.fn() }))
jest.mock('@/lib/rate-limit', () => ({
  rateLimit: jest.fn(async () => ({ success: true, remaining: 9, resetAt: 0, limit: 10 })),
}))
jest.mock('@/lib/ip-ban', () => ({ isRequestIpBanned: jest.fn(async () => false) }))
jest.mock('@/lib/comments/repository', () => ({
  deleteCommentSubtree: jest.fn(),
}))
jest.mock('@/lib/error-reporting', () => ({ reportError: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

import { getOptionalSession } from '@/lib/auth'
import { deleteCommentSubtree } from '@/lib/comments/repository'
import { db } from '@/lib/db'
import { isRequestIpBanned } from '@/lib/ip-ban'
import { rateLimit } from '@/lib/rate-limit'

const session = getOptionalSession as jest.Mock
const modFind = db.mod.findUnique as jest.Mock
const ratingFind = db.modRating.findUnique as jest.Mock
const ratingUpdate = db.modRating.update as jest.Mock
const removeTree = deleteCommentSubtree as jest.Mock

const params = Promise.resolve({ slug: 'test-mod' })
const req = () => ({ url: 'http://x/api/mods/test-mod/rating/review' }) as any

beforeEach(() => {
  jest.clearAllMocks()
  session.mockResolvedValue({ id: 'user-1', role: 'member' })
  modFind.mockResolvedValue({ id: 'mod-1' })
  ratingFind.mockResolvedValue({ review: { id: 'review-1', userId: 'user-1' } })
  removeTree.mockResolvedValue({ success: true, deletedCount: 2 })
  ;(rateLimit as jest.Mock).mockResolvedValue({ success: true })
  ;(isRequestIpBanned as jest.Mock).mockResolvedValue(false)
})

describe('DELETE /api/mods/[slug]/rating/review', () => {
  it('401s guests and 429s on rate limit without touching data', async () => {
    session.mockResolvedValue(null)
    expect((await DELETE(req(), { params })).status).toBe(401)
    session.mockResolvedValue({ id: 'user-1', role: 'member' })
    ;(rateLimit as jest.Mock).mockResolvedValueOnce({ success: false })
    expect((await DELETE(req(), { params })).status).toBe(429)
    expect(removeTree).not.toHaveBeenCalled()
  })

  it('404s an unknown mod or a rating without a review', async () => {
    modFind.mockResolvedValue(null)
    expect((await DELETE(req(), { params })).status).toBe(404)
    modFind.mockResolvedValue({ id: 'mod-1' })
    ratingFind.mockResolvedValue(null)
    expect((await DELETE(req(), { params })).status).toBe(404)
    expect(removeTree).not.toHaveBeenCalled()
  })

  it('403s a non-owner, non-staff user', async () => {
    ratingFind.mockResolvedValue({ review: { id: 'review-1', userId: 'someone-else' } })
    const res = await DELETE(req(), { params })
    expect(res.status).toBe(403)
    expect((await res.json()).error.code).toBe('FORBIDDEN')
    expect(removeTree).not.toHaveBeenCalled()
  })

  it('deletes only the linked comment subtree and keeps the star rating', async () => {
    const res = await DELETE(req(), { params })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toEqual({
      success: true,
      deletedCount: 2,
      viewerReviewId: null,
    })
    expect(removeTree).toHaveBeenCalledWith('review-1', 'mod-1')
    expect(ratingUpdate).not.toHaveBeenCalled()
    expect(db.mod.update).not.toHaveBeenCalled()
  })

  it('allows moderators to remove a review they do not own', async () => {
    session.mockResolvedValue({ id: 'staff-1', role: 'moderator' })
    ratingFind.mockResolvedValue({ review: { id: 'review-1', userId: 'user-1' } })
    expect((await DELETE(req(), { params })).status).toBe(200)
    expect(removeTree).toHaveBeenCalledWith('review-1', 'mod-1')
  })
})
