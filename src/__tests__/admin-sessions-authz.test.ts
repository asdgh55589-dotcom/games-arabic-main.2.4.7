/**
 * Authz tests for /api/admin/sessions (admin+): guest -> 401,
 * non-admin -> 403, and session revocation never runs when denied.
 */
import { NextRequest } from 'next/server'

jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}))

const mockRequireAdmin = jest.fn()
jest.mock('@/lib/auth', () => ({
  requireAdmin: (...a: Array<unknown>) => mockRequireAdmin(...a),
  authErrorStatus: (err: unknown) =>
    typeof (err as { status?: unknown })?.status === 'number'
      ? (err as { status: number }).status
      : 401,
}))

const mockCount = jest.fn()
const mockFindMany = jest.fn()
const mockDeleteMany = jest.fn()
const mockDelete = jest.fn()
jest.mock('@/lib/db', () => ({
  db: {
    session: {
      count: mockCount,
      findMany: mockFindMany,
      deleteMany: mockDeleteMany,
      delete: mockDelete,
    },
  },
}))

import { GET, POST } from '@/app/api/admin/sessions/route'

function authError(status: number) {
  return Object.assign(new Error(`auth ${status}`), { status })
}

function req(method: string, body?: unknown, query = '') {
  return new NextRequest(`http://x/api/admin/sessions${query}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockRequireAdmin.mockResolvedValue({ id: 'admin-1', role: 'admin' })
  mockDeleteMany.mockResolvedValue({ count: 3 })
  mockDelete.mockResolvedValue({})
})

describe('GET /api/admin/sessions', () => {
  it('401s a guest without querying sessions', async () => {
    mockRequireAdmin.mockRejectedValue(authError(401))
    const res = await GET(req('GET'))
    expect(res.status).toBe(401)
    expect(mockCount).not.toHaveBeenCalled()
    expect(mockFindMany).not.toHaveBeenCalled()
  })

  it('403s a non-admin without querying sessions', async () => {
    mockRequireAdmin.mockRejectedValue(authError(403))
    const res = await GET(req('GET'))
    expect(res.status).toBe(403)
    expect(mockCount).not.toHaveBeenCalled()
    expect(mockFindMany).not.toHaveBeenCalled()
  })

  it('returns sessions, pagination, and stats for an admin', async () => {
    // Call order: total count, session page, then stats counts + agents.
    mockCount.mockResolvedValueOnce(2).mockResolvedValueOnce(5).mockResolvedValueOnce(1)
    mockFindMany
      .mockResolvedValueOnce([{ id: 's1' }, { id: 's2' }])
      .mockResolvedValueOnce([{ userAgent: 'agent-a' }, { userAgent: 'agent-a' }])
    const res = await GET(req('GET', undefined, '?page=1&limit=50'))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      data: {
        sessions: [{ id: 's1' }, { id: 's2' }],
        pagination: { page: 1, limit: 50, total: 2, totalPages: 1 },
        stats: { totalActive: 5, todayCount: 1, uniqueDevices: 1 },
      },
    })
  })

  it('clamps an oversized limit to 100', async () => {
    mockCount.mockResolvedValue(0)
    mockFindMany.mockResolvedValue([])
    const res = await GET(req('GET', undefined, '?limit=9999'))
    expect(res.status).toBe(200)
    expect(mockFindMany).toHaveBeenCalledWith(expect.objectContaining({ take: 100 }))
  })
})

describe('POST /api/admin/sessions (revoke)', () => {
  it('401s a guest and revokes nothing, even with all=true', async () => {
    mockRequireAdmin.mockRejectedValue(authError(401))
    const res = await POST(req('POST', { all: true }))
    expect(res.status).toBe(401)
    expect(mockDeleteMany).not.toHaveBeenCalled()
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('403s a non-admin and revokes nothing', async () => {
    mockRequireAdmin.mockRejectedValue(authError(403))
    const res = await POST(req('POST', { sessionId: 's1' }))
    expect(res.status).toBe(403)
    expect(mockDeleteMany).not.toHaveBeenCalled()
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('400s when neither token, sessionId, nor all is supplied', async () => {
    const res = await POST(req('POST', {}))
    expect(res.status).toBe(400)
    expect(mockDeleteMany).not.toHaveBeenCalled()
    expect(mockDelete).not.toHaveBeenCalled()
  })

  it('revokes by token', async () => {
    const res = await POST(req('POST', { token: 'tok-1' }))
    expect(res.status).toBe(200)
    expect(mockDeleteMany).toHaveBeenCalledWith({ where: { token: 'tok-1' } })
  })

  it('revokes by sessionId', async () => {
    const res = await POST(req('POST', { sessionId: 's1' }))
    expect(res.status).toBe(200)
    expect(mockDelete).toHaveBeenCalledWith({ where: { id: 's1' } })
  })

  it('revokes all active sessions and reports the count', async () => {
    const res = await POST(req('POST', { all: true }))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ data: { deleted: 3 } })
    expect(mockDeleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { gt: expect.any(Date) } },
    })
  })
})
