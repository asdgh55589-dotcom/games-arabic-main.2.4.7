/**
 * Tests for POST /api/admin/notifications/send — إرسال إشعار من لوحة الإدارة.
 *
 * P1 كان يُرجع `sent` يساوي عدد المستلمين دائماً. الاختبار هنا يثبّت
 * "المستلمون يطابقون ما حدث فعلاً": `created` / `skipped` / `queued` تُنقل
 * كما أعادها `sendNotification` بلا تجميل.
 */

jest.mock('@/lib/db', () => ({
  db: {
    user: {
      findMany: jest.fn(),
    },
  },
}))

jest.mock('@/lib/auth', () => ({
  // P3: الإرسال الجماعي = requireManager (لا ينزل عن تحرير القوالب).
  requireManager: jest.fn(),
}))

jest.mock('@/lib/audit', () => ({
  logAction: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@/lib/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}))

jest.mock('@/lib/notifications/service', () => ({
  sendNotification: jest.fn(),
}))

import { NextRequest } from 'next/server'
import { logAction } from '@/lib/audit'
import { requireManager } from '@/lib/auth'
import { db } from '@/lib/db'
import { sendNotification } from '@/lib/notifications/service'
import { POST } from '../route'

const mockRequireManager = requireManager as jest.Mock
const mockUserFindMany = db.user.findMany as jest.Mock
const mockSend = sendNotification as jest.Mock
const mockLogAction = logAction as jest.Mock

const ADMIN = { id: 'admin-1', username: 'root', role: 'owner' }

function post(body: unknown, url = 'http://localhost/api/admin/notifications/send') {
  return POST(
    new NextRequest(url, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
  )
}

const BASE = {
  type: 'system_alert',
  title: 'صيانة مجدولة',
  message: 'ستتم الصيانة يوم الجمعة',
}

describe('POST /api/admin/notifications/send — happy path', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRequireManager.mockResolvedValue(ADMIN)
    mockUserFindMany.mockResolvedValue([
      { id: 'u1', username: 'ali', displayName: 'علي' },
      { id: 'u2', username: 'sara', displayName: null },
    ])
    mockSend.mockResolvedValue({ created: 2, skipped: 0, queued: 0 })
  })

  it('broadcasts to every active user', async () => {
    const res = await post({ ...BASE, target: 'all' })

    expect(res.status).toBe(200)
    expect(mockUserFindMany).toHaveBeenCalledWith({
      where: { banStatus: 'active' },
      select: { id: true },
    })
  })

  it('reports created/skipped/queued honestly instead of a fake "sent" count', async () => {
    mockSend.mockResolvedValue({ created: 1, skipped: 4, queued: 2 })

    const res = await post({ ...BASE, target: 'all' })
    const body = await res.json()

    expect(body.data).toMatchObject({ created: 1, skipped: 4, queued: 2 })
    expect(body.data.sent).toBeUndefined()
  })

  it('returns a zero-result instead of pretending it sent something', async () => {
    mockSend.mockResolvedValue({ created: 0, skipped: 7, queued: 0 })

    const body = await (await post({ ...BASE, target: 'all' })).json()

    expect(body.data).toMatchObject({ created: 0, skipped: 7, queued: 0 })
  })

  it('targets a role', async () => {
    await post({ ...BASE, target: 'role', role: 'moderator' })

    expect(mockUserFindMany).toHaveBeenCalledWith({
      where: { role: 'moderator', banStatus: 'active' },
      select: { id: true },
    })
  })

  it('targets explicit user ids', async () => {
    await post({ ...BASE, target: 'users', userIds: ['u1', 'u2'] })

    expect(mockUserFindMany).toHaveBeenCalledWith({
      where: { id: { in: ['u1', 'u2'] } },
      select: { id: true },
    })
  })

  it('defaults to the in_app channel only', async () => {
    const body = await (await post({ ...BASE, target: 'all' })).json()

    expect(body.data.channels).toEqual(['in_app'])
    const arg = mockSend.mock.calls[0][0] as { recipients: Array<{ channels: string[] }> }
    expect(arg.recipients[0].channels).toEqual(['in_app'])
  })

  it('honours an explicit multi-channel request', async () => {
    const body = await (
      await post({ ...BASE, target: 'all', channels: ['in_app', 'email'] })
    ).json()

    expect(body.data.channels).toEqual(['in_app', 'email'])
  })

  it('trims the title and message before persisting', async () => {
    await post({ ...BASE, title: '  صيانة  ', message: '  نص  ', target: 'all' })

    const arg = mockSend.mock.calls[0][0] as { title: string; message: string }
    expect(arg.title).toBe('صيانة')
    expect(arg.message).toBe('نص')
  })

  it('attributes the send to the acting admin', async () => {
    await post({ ...BASE, target: 'all' })

    const arg = mockSend.mock.calls[0][0] as { actorId: string; data: Record<string, unknown> }
    expect(arg.actorId).toBe('admin-1')
    expect(arg.data).toMatchObject({ sentBy: 'root', target: 'all' })
  })

  it('falls back to system_alert when no type is supplied', async () => {
    await post({ title: 't', message: 'm', target: 'all' })

    expect(mockSend.mock.calls[0][0]).toMatchObject({ type: 'system_alert' })
  })

  it('audits the send with the real outcome counts', async () => {
    mockSend.mockResolvedValue({ created: 2, skipped: 1, queued: 3 })

    await post({ ...BASE, target: 'all', channels: ['email'] })

    expect(mockLogAction).toHaveBeenCalledTimes(1)
    const audit = mockLogAction.mock.calls[0][0] as { action: string; details: string }
    expect(audit.action).toBe('NOTIFICATION_SENT')
    expect(JSON.parse(audit.details)).toMatchObject({
      recipientsCount: 2,
      createdCount: 2,
      skippedCount: 1,
      queuedCount: 3,
      channels: ['email'],
    })
  })
})

describe('POST /api/admin/notifications/send — validation failure', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRequireManager.mockResolvedValue(ADMIN)
    mockUserFindMany.mockResolvedValue([{ id: 'u1', username: 'ali', displayName: null }])
    mockSend.mockResolvedValue({ created: 1, skipped: 0, queued: 0 })
  })

  it.each([
    ['missing title', { message: 'm', target: 'all' }],
    ['empty title', { title: '   ', message: 'm', target: 'all' }],
    ['missing message', { title: 't', target: 'all' }],
    ['whitespace-only message', { title: 't', message: '\n\t ', target: 'all' }],
  ])('rejects a request with %s', async (_label, body) => {
    const res = await post(body)
    const json = await res.json()

    expect(res.status).toBe(422)
    expect(json.error.code).toBe('VALIDATION_ERROR')
    expect(mockSend).not.toHaveBeenCalled()
  })

  it.each([
    ['unknown target', { target: 'everyone' }],
    ['missing target', {}],
    ['role target without a role', { target: 'role' }],
    ['users target with an empty array', { target: 'users', userIds: [] }],
    ['users target with a non-array', { target: 'users', userIds: 'u1' }],
  ])('rejects %s', async (_label, extra) => {
    const res = await post({ ...BASE, ...extra })

    expect(res.status).toBe(422)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('reports "no recipients" when the target matches zero users', async () => {
    mockUserFindMany.mockResolvedValue([])

    const res = await post({ ...BASE, target: 'role', role: 'owner' })
    const json = await res.json()

    expect(res.status).toBe(422)
    expect(json.error.code).toBe('VALIDATION_ERROR')
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('does not audit a rejected request', async () => {
    await post({ title: '', message: 'm', target: 'all' })

    expect(mockLogAction).not.toHaveBeenCalled()
  })

  it('rejects a malformed JSON body with 422 (Batch 8)', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/admin/notifications/send', {
        method: 'POST',
        body: 'not json',
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    expect(res.status).toBe(422)
    expect(mockSend).not.toHaveBeenCalled()
  })
})

describe('POST /api/admin/notifications/send — auth failure', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockUserFindMany.mockResolvedValue([{ id: 'u1', username: 'ali', displayName: null }])
  })

  it('returns 401 when the caller is not signed in', async () => {
    mockRequireManager.mockRejectedValue(Object.assign(new Error('Unauthorized'), { status: 401 }))

    const res = await post({ ...BASE, target: 'all' })
    const json = await res.json()

    expect(res.status).toBe(401)
    expect(json.error.code).toBe('UNAUTHORIZED')
    expect(mockSend).not.toHaveBeenCalled()
    expect(mockUserFindMany).not.toHaveBeenCalled()
  })

  it('returns 403 when the caller is not a manager', async () => {
    mockRequireManager.mockRejectedValue(
      Object.assign(new Error('Forbidden — manager access required'), { status: 403 }),
    )

    const res = await post({ ...BASE, target: 'all' })

    expect(res.status).toBe(403)
    expect(mockSend).not.toHaveBeenCalled()
    expect(mockLogAction).not.toHaveBeenCalled()
  })
})

describe('POST /api/admin/notifications/send — unexpected failure', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRequireManager.mockResolvedValue(ADMIN)
    mockUserFindMany.mockResolvedValue([{ id: 'u1', username: 'ali', displayName: null }])
  })

  it('returns 500 when the notification service throws', async () => {
    mockSend.mockRejectedValue(new Error('smtp refused'))

    const res = await post({ ...BASE, target: 'all' })
    const json = await res.json()

    expect(res.status).toBe(500)
    expect(json.error.code).toBe('INTERNAL_ERROR')
    expect(JSON.stringify(json)).not.toContain('smtp')
  })

  it('does not claim success when the audit write fails after a successful send', async () => {
    mockSend.mockResolvedValue({ created: 1, skipped: 0, queued: 0 })
    mockLogAction.mockRejectedValue(new Error('audit table locked'))

    const res = await post({ ...BASE, target: 'all' })

    expect(res.status).toBe(500)
    expect(mockSend).toHaveBeenCalledTimes(1)
  })
})

describe('POST /api/admin/notifications/send — idempotency + poison reporting', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // The audit-failure test above leaves a rejected implementation behind.
    mockLogAction.mockResolvedValue(undefined)
    mockRequireManager.mockResolvedValue(ADMIN)
    mockUserFindMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }])
    mockSend.mockResolvedValue({
      created: 2,
      skipped: 0,
      queued: 0,
      deduplicated: 0,
      alreadyDelivered: 0,
      failed: 0,
      failures: [],
      failuresTruncated: false,
      broadcastId: 'nb_abc',
      actorDropped: false,
    })
  })

  function postWithHeaders(body: unknown, headers: Record<string, string>) {
    return POST(
      new NextRequest('http://localhost/api/admin/notifications/send', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', ...headers },
      }),
    )
  }

  it('passes a body idempotencyKey through and echoes it', async () => {
    const res = await post({ ...BASE, target: 'all', idempotencyKey: 'key-1' })
    expect(res.status).toBe(200)
    expect(mockSend.mock.calls[0][0]).toMatchObject({ idempotencyKey: 'key-1' })
    expect(res.headers.get('Idempotency-Key')).toBe('key-1')
    const body = await res.json()
    expect(body.data).toMatchObject({ broadcastId: 'nb_abc', alreadyDelivered: 0, failed: 0 })
  })

  it('accepts the Idempotency-Key header', async () => {
    const res = await postWithHeaders(
      { ...BASE, target: 'all' },
      { 'Idempotency-Key': 'header-key' },
    )
    expect(res.status).toBe(200)
    expect(mockSend.mock.calls[0][0]).toMatchObject({ idempotencyKey: 'header-key' })
  })

  it('rejects an invalid key instead of silently ignoring it', async () => {
    const bodyRes = await post({ ...BASE, target: 'all', idempotencyKey: 'bad key!' })
    expect(bodyRes.status).toBe(422)
    const headerRes = await postWithHeaders(
      { ...BASE, target: 'all' },
      { 'Idempotency-Key': 'bad key!' },
    )
    expect(headerRes.status).toBe(422)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('rejects header/body key mismatch', async () => {
    const res = await postWithHeaders(
      { ...BASE, target: 'all', idempotencyKey: 'key-1' },
      { 'Idempotency-Key': 'key-2' },
    )
    expect(res.status).toBe(422)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('maps a payload conflict to 409', async () => {
    mockSend.mockRejectedValue(
      Object.assign(new Error('conflict'), { code: 'IDEMPOTENCY_CONFLICT', status: 409 }),
    )
    const res = await post({ ...BASE, target: 'all', idempotencyKey: 'key-1' })
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.error.code).toBe('IDEMPOTENCY_CONFLICT')
    expect(mockLogAction).not.toHaveBeenCalled()
  })

  it('reports explicit userIds that match no user as failures', async () => {
    mockUserFindMany.mockResolvedValue([{ id: 'u1' }])
    mockSend.mockResolvedValue({
      created: 1,
      skipped: 0,
      queued: 0,
      deduplicated: 0,
      alreadyDelivered: 0,
      failed: 0,
      failures: [],
      failuresTruncated: false,
      broadcastId: null,
      actorDropped: false,
    })
    const res = await post({ ...BASE, target: 'users', userIds: ['u1', 'ghost', 'ghost'] })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.failed).toBe(1)
    expect(body.data.failures).toEqual([{ userId: 'ghost', reason: 'recipient_not_found' }])
    const audit = JSON.parse(mockLogAction.mock.calls[0][0].details)
    expect(audit).toMatchObject({ recipientsCount: 2, failedCount: 1 })
  })

  it('mints a key for an unkeyed request and returns it for safe retry', async () => {
    const res = await post({ ...BASE, target: 'all' })
    expect(res.status).toBe(200)
    const minted = mockSend.mock.calls[0][0].idempotencyKey as string
    expect(minted).toMatch(/^[A-Za-z0-9_-]{1,128}$/)
    expect(res.headers.get('Idempotency-Key')).toBe(minted)
    const body = await res.json()
    expect(body.data).toMatchObject({
      idempotencyKey: minted,
      idempotencyKeyGenerated: true,
    })
  })

  it('mints a fresh key per unkeyed request so identical repeats stay new broadcasts', async () => {
    await post({ ...BASE, target: 'all' })
    await post({ ...BASE, target: 'all' })
    const first = mockSend.mock.calls[0][0].idempotencyKey as string
    const second = mockSend.mock.calls[1][0].idempotencyKey as string
    expect(first).toBeTruthy()
    expect(second).toBeTruthy()
    expect(second).not.toBe(first)
  })

  it('marks a client-supplied key as not generated', async () => {
    const res = await post({ ...BASE, target: 'all', idempotencyKey: 'key-1' })
    const body = await res.json()
    expect(body.data).toMatchObject({ idempotencyKey: 'key-1', idempotencyKeyGenerated: false })
  })

  it('returns the minted key on a post-send 500 so the retry can resume', async () => {
    mockSend.mockRejectedValueOnce(new Error('pool timeout after chunk 1 committed'))
    const res = await post({ ...BASE, target: 'all' })
    expect(res.status).toBe(500)
    const minted = mockSend.mock.calls[0][0].idempotencyKey as string
    expect(minted).toBeTruthy()
    expect(res.headers.get('Idempotency-Key')).toBe(minted)
    const body = await res.json()
    expect(body.error.code).toBe('INTERNAL_ERROR')
    expect(body.error.details).toMatchObject({
      idempotencyKey: minted,
      retryWithSameIdempotencyKey: true,
    })
    expect(JSON.stringify(body)).not.toContain('pool timeout')

    // The documented operator retry: same payload + returned key.
    mockSend.mockResolvedValue({
      created: 1,
      skipped: 0,
      queued: 0,
      deduplicated: 0,
      alreadyDelivered: 1,
      failed: 0,
      failures: [],
      failuresTruncated: false,
      broadcastId: 'nb_abc',
      actorDropped: false,
    })
    const retry = await post({ ...BASE, target: 'all', idempotencyKey: minted })
    expect(retry.status).toBe(200)
    expect(mockSend.mock.calls[1][0]).toMatchObject({ idempotencyKey: minted })
    const retryBody = await retry.json()
    expect(retryBody.data).toMatchObject({ alreadyDelivered: 1, idempotencyKeyGenerated: false })
  })

  it('returns the key when only the audit write fails after a successful send', async () => {
    mockLogAction.mockRejectedValueOnce(new Error('audit table locked'))
    const res = await post({ ...BASE, target: 'all' })
    expect(res.status).toBe(500)
    const minted = mockSend.mock.calls[0][0].idempotencyKey as string
    expect(res.headers.get('Idempotency-Key')).toBe(minted)
    const body = await res.json()
    expect(body.error.details).toMatchObject({ idempotencyKey: minted })
  })

  it('returns 503 + Retry-After + key on bounded database wait timeout', async () => {
    mockSend.mockRejectedValueOnce(
      Object.assign(new Error('broadcast chunk aborted'), {
        code: 'BROADCAST_DATABASE_TIMEOUT',
        status: 503,
        pgCode: '55P03',
      }),
    )
    const res = await post({ ...BASE, target: 'all', idempotencyKey: 'key-1' })
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBe('10')
    expect(res.headers.get('Idempotency-Key')).toBe('key-1')
    const body = await res.json()
    expect(body.error.code).toBe('BROADCAST_DATABASE_TIMEOUT')
    expect(body.error.details).toMatchObject({
      idempotencyKey: 'key-1',
      retryWithSameIdempotencyKey: true,
      retryAfterSeconds: 10,
    })
    expect(mockLogAction).not.toHaveBeenCalled()
  })

  it('echoes the key on a 409 conflict', async () => {
    mockSend.mockRejectedValue(
      Object.assign(new Error('conflict'), { code: 'IDEMPOTENCY_CONFLICT', status: 409 }),
    )
    const res = await post({ ...BASE, target: 'all', idempotencyKey: 'key-1' })
    expect(res.status).toBe(409)
    expect(res.headers.get('Idempotency-Key')).toBe('key-1')
    const body = await res.json()
    expect(body.error.details).toMatchObject({ idempotencyKey: 'key-1' })
  })

  it('does not mint or echo a key when validation fails before any send', async () => {
    const res = await post({ ...BASE, target: 'all', idempotencyKey: 'bad key!' })
    expect(res.status).toBe(422)
    expect(res.headers.get('Idempotency-Key')).toBeNull()
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('treats an empty Idempotency-Key header as absent and mints instead', async () => {
    const res = await postWithHeaders({ ...BASE, target: 'all' }, { 'Idempotency-Key': '' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.idempotencyKeyGenerated).toBe(true)
    expect(body.data.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{1,128}$/)
  })

  it('rejects a null body idempotencyKey instead of treating it as absent', async () => {
    const res = await post({ ...BASE, target: 'all', idempotencyKey: null })
    expect(res.status).toBe(422)
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('a typo’d key field cannot silently disable retry safety: a key is minted and returned', async () => {
    const res = await post({ ...BASE, target: 'all', idempotencykey: 'caller-key' })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.idempotencyKeyGenerated).toBe(true)
    expect(body.data.idempotencyKey).not.toBe('caller-key')
  })

  it('surfaces alreadyDelivered/failed from the service honestly', async () => {
    mockSend.mockResolvedValue({
      created: 0,
      skipped: 0,
      queued: 0,
      deduplicated: 0,
      alreadyDelivered: 2,
      failed: 1,
      failures: [{ userId: 'u9', reason: 'foreign_key_violation' }],
      failuresTruncated: false,
      broadcastId: 'nb_abc',
      actorDropped: true,
    })
    const res = await post({ ...BASE, target: 'all', idempotencyKey: 'key-1' })
    const body = await res.json()
    expect(body.data).toMatchObject({
      created: 0,
      alreadyDelivered: 2,
      failed: 1,
      actorDropped: true,
    })
    expect(body.data.failures).toEqual([{ userId: 'u9', reason: 'foreign_key_violation' }])
  })
})
