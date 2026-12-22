jest.mock('@/lib/auth', () => ({
  requireModerator: jest.fn(async () => ({ id: 'm1', username: 'mod' })),
  requireAdmin: jest.fn(async () => ({ id: 'a1', username: 'admin' })),
  canDelete: jest.fn(() => true),
}))
jest.mock('@/lib/db', () => ({
  db: {
    homepageAd: { findUnique: jest.fn(), update: jest.fn() },
    mod: { findUnique: jest.fn() },
    report: { findUnique: jest.fn(), updateMany: jest.fn() },
    reportStatusHistory: { create: jest.fn() },
    series: { findUnique: jest.fn(), update: jest.fn() },
    tierRule: { update: jest.fn() },
    user: { findUnique: jest.fn() },
  },
}))
jest.mock('@/lib/cache', () => ({ revalidateTag: jest.fn() }))
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
}))
jest.mock('@/lib/telegram-templates', () => ({
  formatPost: jest.fn(() => ({ content: '', variables: {} })),
  getDefaultTemplate: jest.fn(() => ({})),
  validatePostLength: jest.fn(() => ({ valid: true })),
}))
jest.mock('@/lib/audit', () => ({ logAction: jest.fn() }))
jest.mock('@/lib/reports/constants', () => ({ isValidTransition: jest.fn(() => true) }))
jest.mock('@/lib/reports/reporter-strike', () => ({ checkReporterStrikes: jest.fn() }))
jest.mock('@/lib/reports/trust-score', () => ({ recalculateTrustScore: jest.fn() }))
jest.mock('@/application/use-cases/factory', () => ({ getUseCases: jest.fn() }))
jest.mock('@/lib/series-helpers', () => ({
  slugify: jest.fn((s: string) => s),
  syncSeriesCounts: jest.fn(),
}))
jest.mock('@/lib/tier-engine', () => ({ revokeTier: jest.fn() }))
jest.mock('@/lib/admin/inactive-users', () => ({ getInactiveUsers: jest.fn(async () => []) }))
jest.mock('@/lib/admin/send-inactive-alert', () => ({ sendInactiveUserAlert: jest.fn() }))

import { PUT as adsPUT } from '@/app/api/admin/ads/[id]/route'
import { POST as generatePOST } from '@/app/api/admin/mods/[id]/generate-post/route'
import { POST as rejectPOST } from '@/app/api/admin/reports/[id]/reject/route'
import { PUT as seriesPUT } from '@/app/api/admin/series/[id]/route'
import { PUT as tierRulePUT } from '@/app/api/admin/tier-rules/[tier]/route'
import { POST as revokePOST } from '@/app/api/admin/users/[id]/tier/revoke/route'
import { POST as inactivePOST } from '@/app/api/admin/users/inactive/alert/route'
import { getInactiveUsers } from '@/lib/admin/inactive-users'
import { db } from '@/lib/db'

const req = (body: unknown) => ({ json: async () => body }) as never
const params = (id: string) => ({ params: Promise.resolve({ id }) })
const dbm = db as never as Record<string, Record<string, jest.Mock>>

describe('batch6 seven previously-unvalidated routes', () => {
  beforeEach(() => jest.clearAllMocks())

  it('ads PUT rejects wrong types / unbounded order before write', async () => {
    expect((await adsPUT(req({ order: 'x' }), params('a1'))).status).toBe(422)
    expect((await adsPUT(req({ title: 'x'.repeat(501) }), params('a1'))).status).toBe(422)
    expect(dbm.homepageAd.update).not.toHaveBeenCalled()
  })
  it('generate-post rejects oversized overrides', async () => {
    const res = await generatePOST(req({ customOverrides: { a: 'x'.repeat(5001) } }), params('m1'))
    expect(res.status).toBe(422)
    expect(dbm.mod.findUnique).not.toHaveBeenCalled()
  })
  it('report reject bounds resolution', async () => {
    const res = await rejectPOST(req({ resolution: 'x'.repeat(2001) }), params('r1'))
    expect(res.status).toBe(422)
    expect(dbm.report.updateMany).not.toHaveBeenCalled()
  })
  it('series PUT rejects non-boolean flags and wrong-typed name', async () => {
    expect((await seriesPUT(req({ name: 5 }), params('s1'))).status).toBe(422)
    expect((await seriesPUT(req({ isFeatured: 'yes' }), params('s1'))).status).toBe(422)
    expect(dbm.series.update).not.toHaveBeenCalled()
  })
  it('tier-rules PUT rejects negative thresholds and bad tier', async () => {
    const body = {
      name: 'x',
      nameEn: 'x',
      requiredMods: -1,
      requiredDownloads: 0,
      requiredRating: 0,
      requiredQualityScore: 0,
    }
    expect((await tierRulePUT(req(body), { params: Promise.resolve({ tier: '1' }) })).status).toBe(
      422,
    )
    expect(
      (
        await tierRulePUT(req({ ...body, requiredMods: 0 }), {
          params: Promise.resolve({ tier: 'abc' }),
        })
      ).status,
    ).toBe(422)
    expect(dbm.tierRule.update).not.toHaveBeenCalled()
  })
  it('tier revoke bounds reason', async () => {
    const res = await revokePOST(req({ reason: 'x'.repeat(1001) }), params('u1'))
    expect(res.status).toBe(422)
    expect(dbm.user.findUnique).not.toHaveBeenCalled()
  })
  it('inactive alert rejects negative/huge threshold before scan', async () => {
    expect((await inactivePOST(req({ daysThreshold: -5 }))).status).toBe(422)
    expect((await inactivePOST(req({ daysThreshold: 99999 }))).status).toBe(422)
    expect(getInactiveUsers).not.toHaveBeenCalled()
    expect((await inactivePOST(req({}))).status).toBe(200)
  })
})
