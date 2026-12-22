jest.mock('@/lib/auth', () => ({
  getOptionalSession: jest.fn(async () => ({ id: 'user-1' })),
  getUserIdFromRequestCookies: jest.fn(async () => 'user-1'),
  requireModerator: jest.fn(async () => ({ id: 'mod-1' })),
}))
jest.mock('@/lib/db', () => ({
  db: {
    notification: { deleteMany: jest.fn(async () => ({ count: 2 })) },
    searchClick: { create: jest.fn(async () => ({})) },
    uTMTracking: { create: jest.fn(async () => ({})) },
    savedSearch: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 's1',
        ...data,
      })),
    },
  },
}))
jest.mock('@/lib/rate-limit', () => ({
  rateLimitMiddleware: jest.fn(async () => null),
}))
jest.mock('@/lib/counters', () => ({ getClientIP: jest.fn(() => '127.0.0.1') }))

import { POST as createSearch } from '@/app/api/admin/searches/route'
import { DELETE as bulkDelete } from '@/app/api/notifications/bulk/route'
import { POST as searchTrack } from '@/app/api/search/track/route'
import { POST as utmTrack } from '@/app/api/utm/track/route'
import { db } from '@/lib/db'

function req(body: unknown) {
  return { json: async () => body, headers: new Headers() } as never
}

describe('batch 3 zod validation', () => {
  beforeEach(() => jest.clearAllMocks())

  it('bulk delete rejects non-string and oversized id lists without writing', async () => {
    expect((await bulkDelete(req({ ids: [1] }))).status).toBe(422)
    expect((await bulkDelete(req({ ids: Array(101).fill('x') }))).status).toBe(422)
    expect(db.notification.deleteMany).not.toHaveBeenCalled()
  })

  it('bulk delete accepts bounded ids', async () => {
    expect((await bulkDelete(req({ ids: ['a', 'b'] }))).status).toBe(200)
    expect(db.notification.deleteMany).toHaveBeenCalled()
  })

  it('tracking routes keep tracked:false contract on invalid shapes', async () => {
    const search = await searchTrack(req({ query: 42 }))
    expect(await search.json()).toEqual({ data: { tracked: false, reason: 'query too short' } })
    const utm = await utmTrack(req({ source: 42 }))
    expect(await utm.json()).toEqual({ data: { tracked: false, reason: 'no utm params' } })
    expect(db.searchClick.create).not.toHaveBeenCalled()
    expect(db.uTMTracking.create).not.toHaveBeenCalled()
  })

  it('admin saved search rejects invalid shapes with existing 400 contract', async () => {
    const res = await createSearch(req({ name: 42, query: 'x' }))
    expect(res.status).toBe(400)
    expect(db.savedSearch.create).not.toHaveBeenCalled()
  })

  it('admin saved search accepts valid bounded input', async () => {
    const res = await createSearch(req({ name: 'n', query: 'q', filters: { a: 1 } }))
    expect(res.status).toBe(201)
    expect(db.savedSearch.create).toHaveBeenCalled()
  })
})
