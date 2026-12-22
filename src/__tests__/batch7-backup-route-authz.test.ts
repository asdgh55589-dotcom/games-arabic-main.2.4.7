/**
 * batch7-backup-route-authz.test.ts — Batch 7 Scope A
 *
 * /api/admin/backup is owner-only for list/create/delete. There is no
 * download or restore endpoint; unauthorized callers must get 401/403
 * (not a masking 500) and must never reach the backup service.
 */

const mockRequireOwner = jest.fn()
const mockListBackups = jest.fn(() => [])
const mockCreate = jest.fn(async () => ({ filename: 'db-backup-x.sql.gz', status: 'partial' }))
const mockDelete = jest.fn((_filename: string) => true)
const mockCleanup = jest.fn(async () => 0)
const mockTotalSize = jest.fn(() => 0)

jest.mock('@/lib/auth', () => {
  class AuthError extends Error {
    status: number
    constructor(message: string, status: number) {
      super(message)
      this.name = 'AuthError'
      this.status = status
    }
  }
  return { AuthError, requireOwner: (...args: unknown[]) => mockRequireOwner(...args) }
})

jest.mock('@/lib/backup', () => ({
  listBackups: () => mockListBackups(),
  createDatabaseBackup: () => mockCreate(),
  deleteBackup: (f: string) => mockDelete(f),
  cleanupOldBackups: () => mockCleanup(),
  getTotalBackupSize: () => mockTotalSize(),
}))

jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}))

import { DELETE, GET, POST } from '@/app/api/admin/backup/route'
import { AuthError } from '@/lib/auth'

function req(url: string, body?: unknown) {
  return {
    nextUrl: new URL(url),
    json: async () => body ?? {},
  } as never
}

beforeEach(() => {
  jest.clearAllMocks()
  mockListBackups.mockReturnValue([])
  mockDelete.mockReturnValue(true)
})

describe('/api/admin/backup authz', () => {
  it.each([
    ['GET', () => GET()],
    ['POST', () => POST(req('http://localhost/api/admin/backup', {}))],
    ['DELETE', () => DELETE(req('http://localhost/api/admin/backup?filename=db-backup-x.sql.gz'))],
  ])('%s returns 401 when unauthenticated and touches nothing', async (_name, call) => {
    mockRequireOwner.mockRejectedValue(new AuthError('Unauthorized', 401))
    const res = await call()
    expect(res.status).toBe(401)
    expect(mockListBackups).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it.each([
    ['GET', () => GET()],
    ['POST', () => POST(req('http://localhost/api/admin/backup', {}))],
    ['DELETE', () => DELETE(req('http://localhost/api/admin/backup?filename=db-backup-x.sql.gz'))],
  ])('%s returns 403 for non-owner and touches nothing', async (_name, call) => {
    mockRequireOwner.mockRejectedValue(new AuthError('Forbidden — owner access required', 403))
    const res = await call()
    expect(res.status).toBe(403)
    expect(mockListBackups).not.toHaveBeenCalled()
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('owner can list backups', async () => {
    mockRequireOwner.mockResolvedValue({ id: 'u1', role: 'owner' })
    const res = await GET()
    expect(res.status).toBe(200)
    expect(mockListBackups).toHaveBeenCalled()
  })
})
