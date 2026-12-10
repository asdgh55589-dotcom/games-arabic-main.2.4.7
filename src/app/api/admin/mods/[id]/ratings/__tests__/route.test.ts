/** Admin ratings route regression: auth, upsert, audit, response shape and shared recompute. */
import { DELETE, GET, POST } from '../route'

jest.mock('@/lib/auth', () => ({ requireModerator: jest.fn() }))
jest.mock('@/lib/audit', () => ({ logAction: jest.fn() }))
jest.mock('@/lib/db', () => ({
  db: {
    modRating: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    mod: { findUnique: jest.fn(), update: jest.fn() },
  },
}))
jest.mock('@/lib/ratings', () => ({ recomputeModRatings: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn() } }))

import { logAction } from '@/lib/audit'
import { requireModerator } from '@/lib/auth'
import { db } from '@/lib/db'
import { recomputeModRatings } from '@/lib/ratings'

const guard = requireModerator as jest.Mock
const findMany = db.modRating.findMany as jest.Mock
const findUnique = db.modRating.findUnique as jest.Mock
const create = db.modRating.create as jest.Mock
const update = db.modRating.update as jest.Mock
const remove = db.modRating.delete as jest.Mock
const modFind = db.mod.findUnique as jest.Mock
const modUpdate = db.mod.update as jest.Mock
const recompute = recomputeModRatings as jest.Mock
const audit = logAction as jest.Mock

const params = Promise.resolve({ id: 'mod-1' })
const req = (body?: unknown, url = 'http://x/api/admin/mods/mod-1/ratings') =>
  ({ url, json: async () => body ?? {} }) as any

beforeEach(() => {
  jest.clearAllMocks()
  guard.mockResolvedValue({ id: 'staff-1', role: 'moderator' })
  findMany.mockResolvedValue([])
  findUnique.mockResolvedValue(null)
  create.mockResolvedValue({ id: 'rating-1' })
  update.mockResolvedValue({})
  remove.mockResolvedValue({})
  modFind.mockResolvedValue({ qualityRating: 4, qualityRatingsCount: 2, qualityRatingsTotal: 8 })
  modUpdate.mockResolvedValue({})
  recompute.mockResolvedValue(undefined)
  audit.mockResolvedValue(undefined)
})

describe('admin ratings route (shared recompute regression)', () => {
  it('GET keeps its raw response shape', async () => {
    const res = await GET(req(), { params })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toEqual({
      ratings: [],
      stats: {
        average: 4,
        count: 2,
        distribution: [1, 2, 3, 4, 5].map((star) => ({ star, count: 0 })),
      },
    })
  })

  it('POST creates a rating, calls the shared helper, logs and keeps response shape', async () => {
    const res = await POST(req({ userId: 'user-1', rating: 5, comment: 'ملاحظة' }), { params })
    expect(res.status).toBe(200)
    expect(create).toHaveBeenCalledWith({
      data: { modId: 'mod-1', userId: 'user-1', rating: 5, comment: 'ملاحظة' },
    })
    expect(recompute).toHaveBeenCalledTimes(1)
    expect(recompute).toHaveBeenCalledWith('mod-1')
    expect(modUpdate).not.toHaveBeenCalled()
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'create_rating', entity: 'mod', entityId: 'mod-1' }),
    )
    expect(await res.json()).toEqual({ success: true })
  })

  it('POST updates an existing rating and logs update_rating', async () => {
    findUnique.mockResolvedValue({ id: 'rating-9', rating: 2, comment: null })
    const res = await POST(req({ userId: 'user-1', rating: 4 }), { params })
    expect(update).toHaveBeenCalledWith({
      where: { id: 'rating-9' },
      data: { rating: 4, comment: null },
    })
    expect(recompute).toHaveBeenCalledWith('mod-1')
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'update_rating' }))
    expect(await res.json()).toEqual({ success: true })
  })

  it('DELETE removes the rating, recomputes and keeps response shape', async () => {
    findUnique.mockResolvedValue({ id: 'rating-9' })
    const res = await DELETE(
      req(undefined, 'http://x/api/admin/mods/mod-1/ratings?userId=user-1'),
      { params },
    )
    expect(res.status).toBe(200)
    expect(remove).toHaveBeenCalledWith({ where: { id: 'rating-9' } })
    expect(recompute).toHaveBeenCalledWith('mod-1')
    expect(await res.json()).toEqual({ success: true })
  })

  it('still rejects guests with 500-style errors via the raw catch path', async () => {
    guard.mockRejectedValueOnce(new Error('no session'))
    const res = await GET(req(), { params })
    expect(res.status).toBe(500)
  })
})
