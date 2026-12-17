jest.mock('@/lib/db', () => ({
  db: {
    user: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    workflowEntry: { groupBy: jest.fn(), count: jest.fn() },
    tierHistory: { create: jest.fn() },
    notification: { create: jest.fn() },
    $transaction: jest.fn(),
  },
}))
jest.mock('@/lib/auth', () => ({ requireAdmin: jest.fn() }))
jest.mock('@/lib/audit', () => ({ logUserAction: jest.fn(), logAction: jest.fn() }))
jest.mock('@/application/use-cases/factory', () => ({ getUseCases: jest.fn() }))
jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))

import { NextRequest } from 'next/server'
import { GET as pendingGET } from '@/app/api/admin/tiers/pending/route'
import { PATCH, POST } from '@/app/api/admin/users/[id]/tier/route'
import { requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'

const mockDb = db as any
const mockRequireAdmin = requireAdmin as jest.Mock
const DAY_MS = 24 * 60 * 60 * 1000

function pendingUser() {
  return {
    id: 'user-1',
    username: 'creator1',
    role: 'creator',
    tier: 3,
    joinedAt: new Date(Date.now() - 400 * DAY_MS),
    createdAt: new Date(Date.now() - 400 * DAY_MS),
    mods: Array.from({ length: 35 }, () => ({ rating: 4.6, ratingCount: 5 })),
  }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockRequireAdmin.mockResolvedValue({ id: 'admin-1', role: 'admin' })
  mockDb.user.findMany.mockResolvedValue([pendingUser()])
  mockDb.workflowEntry.groupBy.mockResolvedValue([])
  mockDb.user.update.mockResolvedValue({})
  mockDb.tierHistory.create.mockResolvedValue({})
  mockDb.notification.create.mockResolvedValue({})
  mockDb.$transaction.mockResolvedValue([])
})

describe('GET /api/admin/tiers/pending', () => {
  it('returns 401 when unauthenticated', async () => {
    mockRequireAdmin.mockRejectedValue(Object.assign(new Error('no'), { status: 401 }))
    const res = await pendingGET(new NextRequest('http://localhost/api/admin/tiers/pending'))
    expect(res.status).toBe(401)
    expect(mockDb.user.findMany).not.toHaveBeenCalled()
  })

  it('returns 403 for a non-admin', async () => {
    mockRequireAdmin.mockRejectedValue(Object.assign(new Error('no'), { status: 403 }))
    const res = await pendingGET(new NextRequest('http://localhost/api/admin/tiers/pending'))
    expect(res.status).toBe(403)
    expect(mockDb.user.findMany).not.toHaveBeenCalled()
  })

  it('lists users with a pending approval, paginated, without per-user queries', async () => {
    const res = await pendingGET(
      new NextRequest('http://localhost/api/admin/tiers/pending?page=1&limit=10'),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pagination).toMatchObject({ page: 1, limit: 10, total: 1 })
    expect(body.data).toHaveLength(1)
    expect(body.data[0]).toMatchObject({
      id: 'user-1',
      currentTier: 3,
      autoTier: 3,
      pendingApprovalTier: 4,
    })
    expect(mockDb.user.findMany).toHaveBeenCalledTimes(1)
    expect(mockDb.workflowEntry.groupBy).toHaveBeenCalledTimes(1)
  })
})

describe('manual tier assignment', () => {
  const params = { params: Promise.resolve({ id: 'user-1' }) }

  it('POST returns 410 Gone pointing to PATCH', async () => {
    const res = await POST()
    expect(res.status).toBe(410)
    const body = await res.json()
    expect(body.error.code).toBe('GONE')
    expect(body.error.message).toContain('PATCH')
  })

  it('PATCH sets a gated tier manually and notifies with tier_upgrade', async () => {
    mockDb.user.findUnique.mockResolvedValue({
      id: 'user-1',
      username: 'creator1',
      role: 'creator',
      tier: 3,
    })
    const req = new NextRequest('http://localhost/api/admin/users/user-1/tier', {
      method: 'PATCH',
      body: JSON.stringify({ tier: 4, reason: 'approved' }),
      headers: { 'content-type': 'application/json' },
    })
    const res = await PATCH(req, params)
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      data: { success: true, oldTier: 3, newTier: 4 },
    })
    expect(mockDb.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'tier_upgrade' }),
    })
  })

  it('PATCH rejects a tier below the role floor', async () => {
    mockDb.user.findUnique.mockResolvedValue({
      id: 'user-1',
      username: 'creator1',
      role: 'creator',
      tier: 3,
    })
    const req = new NextRequest('http://localhost/api/admin/users/user-1/tier', {
      method: 'PATCH',
      body: JSON.stringify({ tier: 0 }),
      headers: { 'content-type': 'application/json' },
    })
    const res = await PATCH(req, params)
    expect(res.status).toBe(422)
    expect(mockDb.$transaction).not.toHaveBeenCalled()
  })
})
