jest.mock('@/lib/auth', () => ({
  requireAdmin: jest.fn(async () => ({ id: 'admin-1', username: 'admin', role: 'admin' })),
  getClientIp: jest.fn(() => '127.0.0.1'),
  invalidateUserSessions: jest.fn(async () => {}),
  authErrorStatus: jest.fn(() => 500),
}))
jest.mock('@/lib/db', () => ({
  db: {
    user: {
      findUnique: jest.fn(async () => ({ id: 'user-1', username: 'u', role: 'member' })),
      update: jest.fn(async () => ({})),
    },
    notification: { create: jest.fn(async () => ({})) },
    creatorRequest: { findUnique: jest.fn(async () => null) },
    userAction: { findFirst: jest.fn(async () => null) },
    ipBan: { upsert: jest.fn(async () => ({})) },
  },
}))
jest.mock('@/lib/audit', () => ({ logUserAction: jest.fn(async () => {}) }))
jest.mock('@/lib/ip-ban-cache', () => ({
  setIpBanCache: jest.fn(async () => true),
  deleteIpBanCache: jest.fn(async () => {}),
}))
jest.mock('@/application/use-cases/factory', () => ({
  getUseCases: jest.fn(() => ({ sendAutoBan: { execute: jest.fn(async () => {}) } })),
}))
jest.mock('@/lib/creator-requests', () => ({
  approveCreatorRequest: jest.fn(async () => {}),
  rejectCreatorRequest: jest.fn(async () => {}),
}))
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}))

import { POST as creatorBulk } from '@/app/api/admin/creator-requests/bulk/route'
import { POST as ban } from '@/app/api/admin/users/[id]/ban/route'
import { POST as warn } from '@/app/api/admin/users/[id]/warn/route'
import { db } from '@/lib/db'

function req(body: unknown) {
  return { json: async () => body, headers: new Headers(), url: 'http://localhost/x' } as never
}
const params = { params: Promise.resolve({ id: 'user-1' }) }

describe('batch 4 high-risk zod validation', () => {
  beforeEach(() => jest.clearAllMocks())

  it('ban rejects non-string reason and unbounded days without writing', async () => {
    expect((await ban(req({ type: 'perm', reason: 42 }), params)).status).toBe(422)
    expect((await ban(req({ type: 'temp', days: 999999 }), params)).status).toBe(422)
    expect((await ban(req({ type: 'temp', days: 'abc' }), params)).status).toBe(422)
    expect(db.user.update).not.toHaveBeenCalled()
  })

  it('ban accepts valid bounded input', async () => {
    expect((await ban(req({ type: 'temp', days: 7, reason: 'spam' }), params)).status).toBe(200)
    expect(db.user.update).toHaveBeenCalled()
  })

  it('warn rejects short/oversized reason with existing 400 contract', async () => {
    expect((await warn(req({ reason: 'no' }), params)).status).toBe(400)
    expect((await warn(req({ reason: 'x'.repeat(1001) }), params)).status).toBe(400)
    expect(db.notification.create).not.toHaveBeenCalled()
    expect((await warn(req({ reason: 'valid reason' }), params)).status).toBe(200)
  })

  it('creator bulk rejects non-string ids and oversized notes', async () => {
    expect((await creatorBulk(req({ action: 'approve', ids: [1] }))).status).toBe(422)
    expect(
      (await creatorBulk(req({ action: 'reject', ids: ['a'], rejectReason: 'x'.repeat(1001) })))
        .status,
    ).toBe(422)
    expect(db.creatorRequest.findUnique).not.toHaveBeenCalled()
  })
})
