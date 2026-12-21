/**
 * Batch 2 zod validation for PUT /api/admin/quotas and
 * PUT /api/admin/badges/settings: same coercion, bounds, messages,
 * and auth behavior as the previous hand-rolled checks.
 */
import { NextRequest } from 'next/server'

jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}))
jest.mock('@/lib/error-reporting', () => ({ reportError: jest.fn() }))

const mockRequireAdmin = jest.fn()
const mockRequireModerator = jest.fn()
jest.mock('@/lib/auth', () => ({
  requireAdmin: (...a: Array<unknown>) => mockRequireAdmin(...a),
  requireModerator: (...a: Array<unknown>) => mockRequireModerator(...a),
  authErrorStatus: (err: unknown) =>
    typeof (err as { status?: unknown })?.status === 'number'
      ? (err as { status: number }).status
      : 401,
}))

const mockQuotaUpsert = jest.fn()
const mockBadgeFindUnique = jest.fn()
const mockBadgeUpsert = jest.fn()
jest.mock('@/lib/db', () => ({
  db: {
    quotaPolicy: { findMany: jest.fn(), upsert: mockQuotaUpsert },
    badgeSettings: { findUnique: mockBadgeFindUnique, upsert: mockBadgeUpsert },
  },
}))

const mockLogBadgeChange = jest.fn()
jest.mock('@/lib/badges', () => ({
  DEFAULT_FEATURED_TIERS: [],
  DEFAULT_POPULAR_THRESHOLD: 100,
  DEFAULT_TRENDING_THRESHOLD: 10,
  logBadgeChange: (...a: Array<unknown>) => mockLogBadgeChange(...a),
  normalizeTiers: (tiers: Array<{ downloads: number; durationDays: number }>) =>
    [...tiers].sort((a, b) => a.downloads - b.downloads),
  resolveBadgeSettings: jest.fn(),
}))

import { PUT as badgesPut } from '@/app/api/admin/badges/settings/route'
import { PUT as quotasPut } from '@/app/api/admin/quotas/route'

function req(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/test', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockRequireAdmin.mockResolvedValue({ id: 'admin-1' })
  mockRequireModerator.mockResolvedValue({ id: 'mod-1' })
  mockQuotaUpsert.mockImplementation(async ({ create }) => ({
    ...create,
    updatedAt: new Date(0),
  }))
  mockBadgeFindUnique.mockResolvedValue(null)
  mockBadgeUpsert.mockImplementation(async ({ create }) => create)
  mockLogBadgeChange.mockResolvedValue(undefined)
})

describe('PUT /api/admin/quotas zod validation', () => {
  it('accepts valid input and floors numeric fields', async () => {
    const res = await quotasPut(
      req({ rank: 'creator', uploadsPerDay: 10.9, maxFileBytes: 2097152, totalBytes: 4194304 }),
    )
    expect(res.status).toBe(200)
    expect(mockQuotaUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ rank: 'creator', uploadsPerDay: 10 }),
      }),
    )
  })

  it('rejects invalid rank first with the original message', async () => {
    const res = await quotasPut(req({ rank: 'nope', uploadsPerDay: 0 }))
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(JSON.stringify(body)).toContain('الرتبة غير صالحة')
    expect(mockQuotaUpsert).not.toHaveBeenCalled()
  })

  it('rejects out-of-range uploads with the original message', async () => {
    const res = await quotasPut(
      req({ rank: 'creator', uploadsPerDay: 0, maxFileBytes: 2097152, totalBytes: 4194304 }),
    )
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(JSON.stringify(body)).toContain('عدد الرفعات اليومي يجب أن يكون بين 1 و 100000')
  })
})

describe('PUT /api/admin/badges/settings zod validation', () => {
  it('accepts valid partial update, floors thresholds, ignores system fields', async () => {
    const res = await badgesPut(req({ trendingThreshold: 25.7, newDurationHours: 999 }))
    expect(res.status).toBe(200)
    expect(mockBadgeUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { trendingThreshold: 25 } }),
    )
  })

  it('rejects out-of-range threshold with the original message', async () => {
    const res = await badgesPut(req({ trendingThreshold: 0 }))
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(JSON.stringify(body)).toContain('trendingThreshold must be 1-100000')
    expect(mockBadgeUpsert).not.toHaveBeenCalled()
  })

  it('rejects invalid tier with the original message', async () => {
    const res = await badgesPut(req({ featuredTiers: [{ downloads: 0, durationDays: 7 }] }))
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(JSON.stringify(body)).toContain(
      'each tier needs downloads 1-1000000 and durationDays 1-30',
    )
  })

  it('rejects empty update as nothing to update', async () => {
    const res = await badgesPut(req({}))
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(JSON.stringify(body)).toContain('nothing to update')
  })
})
