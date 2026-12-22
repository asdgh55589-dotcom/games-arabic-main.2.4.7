jest.mock('@/lib/auth', () => ({
  requireOwner: jest.fn(async () => ({ id: 'owner-1', username: 'o', role: 'owner' })),
  getSession: jest.fn(async () => ({ id: 'admin-1', username: 'a', role: 'admin' })),
  invalidateUserSessions: jest.fn(async () => {}),
  authErrorStatus: jest.fn(() => 500),
}))
jest.mock('@/lib/db', () => ({
  db: {
    siteSetting: {
      findMany: jest.fn(async () => []),
      upsert: jest.fn(async () => ({})),
    },
    user: { findUnique: jest.fn(async () => null), update: jest.fn(async () => ({})) },
    uploadAsset: { findMany: jest.fn(async () => []), findUnique: jest.fn() },
    auditLog: { create: jest.fn(async () => ({})) },
  },
}))
jest.mock('@/lib/audit', () => ({ logUserAction: jest.fn(async () => {}) }))
jest.mock('@/lib/file-delete', () => ({ deleteUploadAsset: jest.fn(async () => {}) }))
jest.mock('@/lib/error-reporting', () => ({ reportError: jest.fn() }))
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}))

import { PUT as role } from '@/app/api/admin/admins/[id]/role/route'
import { POST as bulkDelete } from '@/app/api/admin/files/bulk-delete/route'
import { PUT as maintenance } from '@/app/api/admin/maintenance/route'
import { db } from '@/lib/db'

function req(body: unknown) {
  return { json: async () => body, headers: new Headers(), url: 'http://localhost/x' } as never
}
const params = { params: Promise.resolve({ id: 'user-1' }) }

describe('batch 5 high-risk zod validation', () => {
  beforeEach(() => jest.clearAllMocks())

  it('maintenance rejects non-boolean enabled and oversized text', async () => {
    expect((await maintenance(req({ enabled: 'yes' }))).status).toBe(422)
    expect((await maintenance(req({ title: 'x'.repeat(201) }))).status).toBe(422)
    expect(db.siteSetting.upsert).not.toHaveBeenCalled()
    expect((await maintenance(req({ enabled: true, title: 't' }))).status).toBe(200)
  })

  it('role rejects non-string role without writing', async () => {
    expect((await role(req({ newRole: 42 }), params)).status).toBe(422)
    expect(db.user.update).not.toHaveBeenCalled()
  })

  it('bulk-delete dedupes ids and uses one findMany', async () => {
    const res = await bulkDelete(req({ fileIds: ['a', 'a', 'b'] }))
    expect(res.status).toBe(200)
    expect(db.uploadAsset.findMany).toHaveBeenCalledTimes(1)
    expect(db.uploadAsset.findUnique).not.toHaveBeenCalled()
    expect((await bulkDelete(req({ fileIds: [1] }))).status).toBe(422)
  })
})
