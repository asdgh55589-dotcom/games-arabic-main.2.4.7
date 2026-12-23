/**
 * Batch 8 — fail-closed validation for four weak P1 routes.
 *
 * The important regression property is not merely "422": a rejected body must
 * not reach a destructive DB call, a profile write, or the notification
 * fan-out. Valid payloads from the current admin/settings clients keep their
 * existing response and DB-call shapes.
 */

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))

jest.mock('@/lib/error-reporting', () => ({ reportError: jest.fn() }))

jest.mock('@/lib/audit', () => ({
  logAction: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@/lib/notifications/service', () => ({
  sendNotification: jest.fn(),
}))

const mockRequireModerator = jest.fn()
const mockRequireAdmin = jest.fn()
const mockRequireManager = jest.fn()
const mockGetOptionalSession = jest.fn()
jest.mock('@/lib/auth', () => ({
  requireModerator: (...a: unknown[]) => mockRequireModerator(...a),
  requireAdmin: (...a: unknown[]) => mockRequireAdmin(...a),
  requireManager: (...a: unknown[]) => mockRequireManager(...a),
  getOptionalSession: (...a: unknown[]) => mockGetOptionalSession(...a),
  authErrorStatus: (err: unknown) =>
    typeof (err as { status?: unknown })?.status === 'number'
      ? (err as { status: number }).status
      : 401,
}))

const mockVideoDeleteMany = jest.fn()
const mockAuditCreate = jest.fn()
const mockSessionDeleteMany = jest.fn()
const mockSessionDelete = jest.fn()
const mockUserFindMany = jest.fn()
const mockUserFindFirst = jest.fn()
const mockUserUpdate = jest.fn()
jest.mock('@/lib/db', () => ({
  db: {
    videoMetadataCache: {
      count: jest.fn(),
      findMany: jest.fn(),
      deleteMany: (...a: unknown[]) => mockVideoDeleteMany(...a),
    },
    auditLog: { create: (...a: unknown[]) => mockAuditCreate(...a) },
    session: {
      count: jest.fn(),
      findMany: jest.fn(),
      deleteMany: (...a: unknown[]) => mockSessionDeleteMany(...a),
      delete: (...a: unknown[]) => mockSessionDelete(...a),
    },
    user: {
      findMany: (...a: unknown[]) => mockUserFindMany(...a),
      findFirst: (...a: unknown[]) => mockUserFindFirst(...a),
      update: (...a: unknown[]) => mockUserUpdate(...a),
    },
  },
}))

import { NextRequest } from 'next/server'
import { POST as sendNotificationPOST } from '@/app/api/admin/notifications/send/route'
import { POST as sessionsPOST } from '@/app/api/admin/sessions/route'
import { DELETE as videoCacheDELETE } from '@/app/api/admin/video-cache/route'
import { PUT as profilePUT } from '@/app/api/users/[username]/profile/route'
import { logAction } from '@/lib/audit'
import { sendNotification } from '@/lib/notifications/service'

const mockSendNotification = sendNotification as jest.Mock
const mockLogAction = logAction as jest.Mock

function request(method: string, path: string, body?: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function rawRequest(method: string, path: string, body: string) {
  return new NextRequest(`http://localhost${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body,
  })
}

const admin = { id: 'admin-1', username: 'admin', role: 'admin' }
const manager = { id: 'manager-1', username: 'manager', role: 'manager' }
const profileOwner = { id: 'user-1', username: 'Ali_User', role: 'member' }

beforeEach(() => {
  jest.clearAllMocks()
  mockRequireModerator.mockResolvedValue(admin)
  mockRequireAdmin.mockResolvedValue(admin)
  mockRequireManager.mockResolvedValue(manager)
  mockGetOptionalSession.mockResolvedValue(profileOwner)
  mockVideoDeleteMany.mockResolvedValue({ count: 2 })
  mockAuditCreate.mockResolvedValue({})
  mockSessionDeleteMany.mockResolvedValue({ count: 3 })
  mockSessionDelete.mockResolvedValue({})
  mockUserFindMany.mockResolvedValue([{ id: 'u1', username: 'ali', displayName: 'علي' }])
  mockUserFindFirst.mockResolvedValue(null)
  mockUserUpdate.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
    id: profileOwner.id,
    username: profileOwner.username,
    ...data,
  }))
  mockSendNotification.mockResolvedValue({
    created: 1,
    skipped: 0,
    queued: 0,
    deduplicated: 0,
  })
  mockLogAction.mockResolvedValue(undefined)
})

describe('Batch 8: DELETE /api/admin/video-cache is fail-closed', () => {
  it('clears everything only for explicit all=true', async () => {
    const res = await videoCacheDELETE(request('DELETE', '/api/admin/video-cache', { all: true }))

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ data: { ok: true, cleared: 2 } })
    expect(mockVideoDeleteMany).toHaveBeenCalledWith({})
    expect(mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          details: expect.stringContaining('"scoped":false'),
        }),
      }),
    )
  })

  it('deletes only the listed URLs and de-duplicates them', async () => {
    const res = await videoCacheDELETE(
      request('DELETE', '/api/admin/video-cache', {
        urls: ['https://youtube.example/a', 'https://youtube.example/a'],
      }),
    )

    expect(res.status).toBe(200)
    expect(mockVideoDeleteMany).toHaveBeenCalledWith({
      where: { url: { in: ['https://youtube.example/a'] } },
    })
  })

  it('preserves an explicit empty URL list as a scoped no-op', async () => {
    mockVideoDeleteMany.mockResolvedValue({ count: 0 })
    const res = await videoCacheDELETE(request('DELETE', '/api/admin/video-cache', { urls: [] }))

    expect(res.status).toBe(200)
    expect(mockVideoDeleteMany).toHaveBeenCalledWith({ where: { url: { in: [] } } })
  })

  it.each([
    ['no body', undefined],
    ['empty object', {}],
    ['all=false', { all: false }],
    ['all as a string', { all: 'true' }],
    ['urls as a string', { urls: 'https://youtube.example/a' }],
    ['a non-string URL', { urls: [42] }],
    ['an empty URL', { urls: [''] }],
    ['both all and urls', { all: true, urls: ['https://youtube.example/a'] }],
    ['more than 200 URLs', { urls: Array.from({ length: 201 }, (_, i) => `https://x/${i}`) }],
    ['an over-long URL', { urls: [`https://x/${'a'.repeat(2048)}`] }],
  ])('rejects %s without deleting or auditing', async (_label, body) => {
    const res = await videoCacheDELETE(request('DELETE', '/api/admin/video-cache', body))

    expect(res.status).toBe(422)
    expect(mockVideoDeleteMany).not.toHaveBeenCalled()
    expect(mockAuditCreate).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON without wiping the cache', async () => {
    const res = await videoCacheDELETE(rawRequest('DELETE', '/api/admin/video-cache', '{'))

    expect(res.status).toBe(422)
    expect(mockVideoDeleteMany).not.toHaveBeenCalled()
    expect(mockAuditCreate).not.toHaveBeenCalled()
  })

  it('keeps moderator-only callers forbidden before body validation', async () => {
    mockRequireModerator.mockResolvedValue({ id: 'mod-1', username: 'mod', role: 'moderator' })

    const res = await videoCacheDELETE(request('DELETE', '/api/admin/video-cache', { all: true }))

    expect(res.status).toBe(403)
    expect(mockVideoDeleteMany).not.toHaveBeenCalled()
  })

  it('returns 401 instead of 500 when the moderator guard rejects a guest', async () => {
    mockRequireModerator.mockRejectedValue(
      Object.assign(new Error('Unauthorized'), { status: 401 }),
    )

    const res = await videoCacheDELETE(request('DELETE', '/api/admin/video-cache', { all: true }))

    expect(res.status).toBe(401)
    expect(mockVideoDeleteMany).not.toHaveBeenCalled()
  })
})

describe('Batch 8: POST /api/admin/sessions requires a real boolean for all', () => {
  it('does not delete every session for all="false"', async () => {
    const res = await sessionsPOST(request('POST', '/api/admin/sessions', { all: 'false' }))

    expect(res.status).toBe(422)
    expect(mockSessionDeleteMany).not.toHaveBeenCalled()
    expect(mockSessionDelete).not.toHaveBeenCalled()
  })

  it.each([
    ['all as a string true', { all: 'true' }],
    ['all as a number', { all: 1 }],
    ['token as an object', { token: { not: 'a-token' } }],
    ['sessionId as a number', { sessionId: 42 }],
    ['an over-long token', { token: 'x'.repeat(513) }],
    ['an over-long sessionId', { sessionId: 'x'.repeat(513) }],
  ])('rejects %s without revoking anything', async (_label, body) => {
    const res = await sessionsPOST(request('POST', '/api/admin/sessions', body))

    expect(res.status).toBe(422)
    expect(mockSessionDeleteMany).not.toHaveBeenCalled()
    expect(mockSessionDelete).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON without revoking anything', async () => {
    const res = await sessionsPOST(rawRequest('POST', '/api/admin/sessions', '{'))

    expect(res.status).toBe(422)
    expect(mockSessionDeleteMany).not.toHaveBeenCalled()
    expect(mockSessionDelete).not.toHaveBeenCalled()
  })

  it('keeps all=false plus a token scoped to that token', async () => {
    const res = await sessionsPOST(
      request('POST', '/api/admin/sessions', { all: false, token: 'tok-1' }),
    )

    expect(res.status).toBe(200)
    expect(mockSessionDeleteMany).toHaveBeenCalledWith({ where: { token: 'tok-1' } })
  })

  it('preserves explicit all=true, token, sessionId, and missing-selector behavior', async () => {
    const all = await sessionsPOST(request('POST', '/api/admin/sessions', { all: true }))
    expect(all.status).toBe(200)
    await expect(all.json()).resolves.toMatchObject({ data: { deleted: 3 } })
    expect(mockSessionDeleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { gt: expect.any(Date) } },
    })

    jest.clearAllMocks()
    mockRequireAdmin.mockResolvedValue(admin)
    mockSessionDeleteMany.mockResolvedValue({ count: 1 })
    const byToken = await sessionsPOST(request('POST', '/api/admin/sessions', { token: 'tok-1' }))
    expect(byToken.status).toBe(200)
    expect(mockSessionDeleteMany).toHaveBeenCalledWith({ where: { token: 'tok-1' } })

    const byId = await sessionsPOST(
      request('POST', '/api/admin/sessions', { sessionId: 'session-1' }),
    )
    expect(byId.status).toBe(200)
    expect(mockSessionDelete).toHaveBeenCalledWith({ where: { id: 'session-1' } })

    const missing = await sessionsPOST(request('POST', '/api/admin/sessions', { all: false }))
    expect(missing.status).toBe(400)
    await expect(missing.json()).resolves.toEqual({ error: 'token أو sessionId مطلوب' })
  })
})

describe('Batch 8: PUT /api/users/[username]/profile uses bounded zod validation', () => {
  const putProfile = (body: unknown, username = 'ali_user') =>
    profilePUT(request('PUT', `/api/users/${username}/profile`, body), {
      params: Promise.resolve({ username }),
    })

  it('preserves a valid settings payload and existing normalization', async () => {
    const res = await putProfile({
      username: 'New_Name',
      displayName: 'علي',
      firstName: 'Ali',
      lastName: '',
      bio: 'نبذة',
      websiteUrl: ' https://example.com ',
      twitterUrl: 'javascript:alert(1)',
      instagramUrl: '',
      tiktokUrl: null,
      youtubeUrl: 'https://youtube.example/@ali',
      githubUrl: '/relative-profile',
      accentColor: ' #AbC ',
      avatarUrl: 'https://cdn.example/avatar.webp',
      bannerUrl: null,
      profileVisibility: 'followers',
      hideJoinDate: true,
      role: 'owner',
    })

    expect(res.status).toBe(200)
    expect(mockUserFindFirst).toHaveBeenCalledWith({
      where: { username: { equals: 'New_Name', mode: 'insensitive' } },
    })
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-1' },
        data: {
          username: 'New_Name',
          displayName: 'علي',
          firstName: 'Ali',
          lastName: '',
          bio: 'نبذة',
          websiteUrl: 'https://example.com',
          twitterUrl: null,
          instagramUrl: null,
          tiktokUrl: null,
          youtubeUrl: 'https://youtube.example/@ali',
          githubUrl: '/relative-profile',
          accentColor: '#AbC',
          avatarUrl: 'https://cdn.example/avatar.webp',
          bannerUrl: null,
          profileVisibility: 'followers',
          hideJoinDate: true,
        },
      }),
    )
  })

  it('preserves empty/null clearing semantics and a same-name case-only username', async () => {
    const res = await putProfile({
      username: 'ALI_USER',
      displayName: null,
      firstName: '',
      bio: '',
      accentColor: '',
      avatarUrl: '',
      bannerUrl: null,
    })

    expect(res.status).toBe(200)
    expect(mockUserFindFirst).not.toHaveBeenCalled()
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          displayName: null,
          firstName: '',
          bio: null,
          accentColor: null,
          avatarUrl: '',
          bannerUrl: null,
        },
      }),
    )
  })

  it('preserves the username conflict response', async () => {
    mockUserFindFirst.mockResolvedValue({ id: 'other-user' })

    const res = await putProfile({ username: 'Taken_Name' })

    expect(res.status).toBe(409)
    expect(mockUserUpdate).not.toHaveBeenCalled()
  })

  it.each([
    ['a short username', { username: 'ab' }],
    ['a username with spaces', { username: 'bad name' }],
    ['a username over 30 chars', { username: 'a'.repeat(31) }],
    ['a numeric username', { username: 42 }],
    ['a displayName over 100 chars', { displayName: 'a'.repeat(101) }],
    ['a firstName over 100 chars', { firstName: 'a'.repeat(101) }],
    ['a bio over 500 chars', { bio: 'a'.repeat(501) }],
    ['a social URL over 2048 chars', { websiteUrl: `https://x/${'a'.repeat(2048)}` }],
    ['a numeric social URL', { websiteUrl: 42 }],
    ['a javascript avatar URL', { avatarUrl: 'javascript:alert(1)' }],
    ['a data banner URL', { bannerUrl: 'data:image/png;base64,AAAA' }],
    ['an avatar URL over 2048 chars', { avatarUrl: `https://x/${'a'.repeat(2048)}` }],
    ['an invalid accent color', { accentColor: 'red' }],
    ['an invalid visibility', { profileVisibility: 'friends' }],
    ['hideJoinDate as the string false', { hideJoinDate: 'false' }],
    ['hideJoinDate as null', { hideJoinDate: null }],
  ])('rejects %s before any profile write', async (_label, body) => {
    const res = await putProfile(body)

    expect(res.status).toBe(422)
    expect(mockUserFindFirst).not.toHaveBeenCalled()
    expect(mockUserUpdate).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON and non-object bodies before any profile write', async () => {
    const malformed = await profilePUT(rawRequest('PUT', '/api/users/ali_user/profile', '{'), {
      params: Promise.resolve({ username: 'ali_user' }),
    })
    expect(malformed.status).toBe(422)

    const arrayBody = await putProfile(['not', 'an', 'object'])
    expect(arrayBody.status).toBe(422)
    expect(mockUserUpdate).not.toHaveBeenCalled()
  })

  it('keeps ownership checks ahead of validation and writes', async () => {
    const res = await putProfile({ username: 'bad name' }, 'someone_else')

    expect(res.status).toBe(403)
    expect(mockUserUpdate).not.toHaveBeenCalled()
  })
})

describe('Batch 8: POST /api/admin/notifications/send bounds', () => {
  const base = {
    target: 'all',
    type: 'system_alert',
    title: 'صيانة',
    message: 'ستتم الصيانة قريباً',
    channels: ['in_app'],
  }
  const postSend = (body: unknown) =>
    sendNotificationPOST(request('POST', '/api/admin/notifications/send', body))

  it('preserves a valid broadcast, trims content, and de-duplicates channels', async () => {
    const res = await postSend({
      ...base,
      title: '  صيانة  ',
      message: '  ستتم الصيانة قريباً  ',
      channels: ['in_app', 'email', 'in_app'],
    })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      data: { created: 1, channels: ['in_app', 'email'] },
    })
    expect(mockSendNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'system_alert',
        title: 'صيانة',
        message: 'ستتم الصيانة قريباً',
        recipients: [{ userId: 'u1', channels: ['in_app', 'email'] }],
      }),
    )
  })

  it('preserves defaults for omitted type and empty channels', async () => {
    const res = await postSend({ target: 'all', title: 't', message: 'm', channels: [] })

    expect(res.status).toBe(200)
    expect(mockSendNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'system_alert',
        recipients: [{ userId: 'u1', channels: ['in_app'] }],
      }),
    )
  })

  it('preserves role and explicit-user targeting, de-duplicating user ids', async () => {
    await postSend({ ...base, target: 'role', role: 'moderator' })
    expect(mockUserFindMany).toHaveBeenCalledWith({
      where: { role: 'moderator', banStatus: 'active' },
      select: { id: true, username: true, displayName: true },
    })

    jest.clearAllMocks()
    mockRequireManager.mockResolvedValue(manager)
    mockUserFindMany.mockResolvedValue([{ id: 'u1', username: 'ali', displayName: null }])
    mockSendNotification.mockResolvedValue({
      created: 1,
      skipped: 0,
      queued: 0,
      deduplicated: 0,
    })
    await postSend({ ...base, target: 'users', userIds: ['u1', 'u1', 'u2'] })
    expect(mockUserFindMany).toHaveBeenCalledWith({
      where: { id: { in: ['u1', 'u2'] } },
      select: { id: true, username: true, displayName: true },
    })
  })

  it.each([
    ['a numeric title', { ...base, title: 42 }],
    ['a title over 500 chars', { ...base, title: 'a'.repeat(501) }],
    ['a message over 5000 chars', { ...base, message: 'a'.repeat(5001) }],
    ['an unknown type', { ...base, type: 'not_a_type' }],
    ['an unknown channel', { ...base, channels: ['sms'] }],
    ['channels as a string', { ...base, channels: 'email' }],
    ['more than three channels', { ...base, channels: ['in_app', 'email', 'telegram', 'in_app'] }],
    ['an unknown target', { ...base, target: 'everyone' }],
    ['a role target without a role', { ...base, target: 'role' }],
    ['an unknown role', { ...base, target: 'role', role: 'superuser' }],
    ['users without ids', { ...base, target: 'users', userIds: [] }],
    ['a non-string user id', { ...base, target: 'users', userIds: [42] }],
    ['an empty user id', { ...base, target: 'users', userIds: [''] }],
    ['an over-long user id', { ...base, target: 'users', userIds: ['x'.repeat(129)] }],
    [
      'more than 500 user ids',
      { ...base, target: 'users', userIds: Array.from({ length: 501 }, (_, i) => `u${i}`) },
    ],
  ])('rejects %s before recipient lookup, send, or audit', async (_label, body) => {
    const res = await postSend(body)

    expect(res.status).toBe(422)
    const json = await res.json()
    expect(json.error.code).toBe('VALIDATION_ERROR')
    expect(mockUserFindMany).not.toHaveBeenCalled()
    expect(mockSendNotification).not.toHaveBeenCalled()
    expect(mockLogAction).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON with 422 instead of a 500', async () => {
    const res = await sendNotificationPOST(
      rawRequest('POST', '/api/admin/notifications/send', 'not json'),
    )

    expect(res.status).toBe(422)
    expect(mockUserFindMany).not.toHaveBeenCalled()
    expect(mockSendNotification).not.toHaveBeenCalled()
  })

  it('keeps the existing Arabic messages for missing content and bad recipients', async () => {
    const missingContent = await postSend({ target: 'all', title: ' ', message: '' })
    expect(missingContent.status).toBe(422)
    await expect(missingContent.json()).resolves.toMatchObject({
      error: { message: 'العنوان والرسالة مطلوبان' },
    })

    const badTarget = await postSend({ ...base, target: 'everyone' })
    expect(badTarget.status).toBe(422)
    await expect(badTarget.json()).resolves.toMatchObject({
      error: { message: 'حدد المستلمين بشكل صحيح' },
    })
  })
})
