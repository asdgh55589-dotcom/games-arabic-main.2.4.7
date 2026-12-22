/**
 * PR #108 focused security review regressions:
 * 1. Public siteSetting allowlist is pinned exactly (no silent additions).
 * 2. Anonymous platform-view tracking only accepts known platform keys.
 * 3. YouTube metadata malformed JSON / oversized URL -> validation, not 500.
 * 4. Creator-requests wrong-type fields -> validation, not 500, no writes.
 */
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}))
jest.mock('@/lib/rate-limit', () => ({
  rateLimit: jest.fn(async () => ({ success: true })),
  rateLimitMiddleware: jest.fn(async () => null),
}))
jest.mock('@/lib/auth', () => ({
  getUserIdFromRequestCookies: jest.fn(async () => null),
  requireAdmin: jest.fn(async () => ({ id: 'admin-1', role: 'admin' })),
  requireCreatorStudio: jest.fn(async () => ({ user: { id: 'c1', role: 'creator' }, error: null })),
}))
jest.mock('@/lib/resolve-with-heal', () => ({
  resolveUserWithHeal: jest.fn(async () => ({
    id: 'user-1',
    username: 'u',
    role: 'member',
    onboardingCompleted: true,
  })),
}))
jest.mock('@/lib/db', () => ({
  db: {
    platformView: { create: jest.fn(async () => ({})) },
    creatorRequest: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'cr-1' })),
    },
    user: { findMany: jest.fn(async () => []) },
    notification: { create: jest.fn(async () => ({})) },
    scheduledJob: {
      create: jest.fn(async () => ({ id: 'job-1' })),
      findUnique: jest.fn(async () => ({ id: 'job-1', status: 'pending' })),
      update: jest.fn(async () => ({ id: 'job-1' })),
    },
    videoMetadataCache: {
      findUnique: jest.fn(async () => null),
      upsert: jest.fn(async () => ({})),
      delete: jest.fn(async () => ({})),
    },
  },
}))

import { PATCH as schedulerPatch, POST as schedulerPost } from '@/app/api/admin/scheduler/route'
import { POST as creatorRequest } from '@/app/api/creator-requests/route'
import { POST as platformView } from '@/app/api/platforms/[slug]/view/route'
import { POST as youtubeMetadata } from '@/app/api/youtube/metadata/route'
import { db } from '@/lib/db'
import { PUBLIC_SETTING_KEYS } from '@/lib/public-settings'

const mockDb = db as unknown as Record<string, Record<string, jest.Mock>>
const req = (body: unknown) =>
  ({ json: async () => body, headers: new Headers(), url: 'http://localhost/x' }) as never
const malformed = () =>
  ({
    json: async () => {
      throw new SyntaxError('bad json')
    },
    headers: new Headers(),
    url: 'http://localhost/x',
  }) as never

describe('public siteSetting allowlist pinned', () => {
  it('contains exactly the 19 public keys, no internal/secret keys', () => {
    expect([...PUBLIC_SETTING_KEYS].sort()).toEqual(
      [
        'dark_mode_default',
        'google_analytics_id',
        'google_search_console',
        'meta_description',
        'meta_title',
        'og_image',
        'og_locale',
        'og_type',
        'primary_color',
        'robots_txt',
        'site_description',
        'site_favicon',
        'site_logo',
        'site_name',
        'site_url',
        'telegram',
        'theme_color',
        'twitter',
        'youtube',
      ].sort(),
    )
  })
})

describe('platform view slug allowlist', () => {
  beforeEach(() => jest.clearAllMocks())
  it('rejects arbitrary slug without writing', async () => {
    const res = await platformView(req({}), { params: Promise.resolve({ slug: 'junk-xyz' }) })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ data: { tracked: false } })
    expect(mockDb.platformView.create).not.toHaveBeenCalled()
  })
  it('accepts known platform key', async () => {
    const res = await platformView(req({}), { params: Promise.resolve({ slug: 'PC' }) })
    expect(await res.json()).toMatchObject({ data: { tracked: true } })
    expect(mockDb.platformView.create).toHaveBeenCalled()
  })
})

describe('youtube metadata input hardening', () => {
  beforeEach(() => jest.clearAllMocks())
  it('malformed JSON -> validation error, not 500', async () => {
    const res = await youtubeMetadata(malformed())
    expect(res.status).not.toBe(500)
    expect(res.status).toBeGreaterThanOrEqual(400)
  })
  it('oversized URL -> validation error', async () => {
    const res = await youtubeMetadata(
      req({ url: `https://youtube.com/watch?v=${'a'.repeat(3000)}` }),
    )
    expect(res.status).not.toBe(500)
    expect(res.status).toBeGreaterThanOrEqual(400)
  })
})

describe('creator-requests wrong-type hardening', () => {
  beforeEach(() => jest.clearAllMocks())
  it('non-string experience/reason -> validation, no write', async () => {
    const res = await creatorRequest(req({ experience: 123, reason: { x: 1 } }))
    expect(res.status).not.toBe(500)
    expect(mockDb.creatorRequest.create).not.toHaveBeenCalled()
  })
  it('malformed JSON -> validation, no write', async () => {
    const res = await creatorRequest(malformed())
    expect(res.status).not.toBe(500)
    expect(mockDb.creatorRequest.create).not.toHaveBeenCalled()
  })
})

describe('admin scheduler validation', () => {
  beforeEach(() => jest.clearAllMocks())
  it('invalid date -> 422, no create', async () => {
    const res = await schedulerPost(req({ type: 'backup', scheduledAt: 'not-a-date' }))
    expect(res.status).toBe(422)
    expect(mockDb.scheduledJob.create).not.toHaveBeenCalled()
  })
  it('invalid status -> 422, no update', async () => {
    const res = await schedulerPatch(req({ id: 'job-1', status: 'bogus' }))
    expect(res.status).toBe(422)
    expect(mockDb.scheduledJob.update).not.toHaveBeenCalled()
  })
})
