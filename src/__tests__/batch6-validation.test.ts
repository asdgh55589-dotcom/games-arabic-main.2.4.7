/**
 * Batch 6 regression tests:
 * 1. GET /api/settings/bootstrap must not leak internal siteSetting rows
 *    to merely-authenticated users (P2 — bypassed filterPublicSettings).
 * 2. Admin special-roles POST/PUT zod validation (malformed -> 422,
 *    previously-valid payloads keep their exact contract/defaults).
 * 3. Broadcast sendNotification fetches+compiles the in_app template
 *    once for all recipients, still rendering per-recipient variables,
 *    and bulk-writes notifications/jobs/logs per chunk.
 */

jest.mock('@/lib/auth', () => ({
  getOptionalSession: jest.fn(async () => ({ id: 'user-1', username: 'u', role: 'member' })),
  requireAdmin: jest.fn(async () => ({ id: 'admin-1', username: 'a', role: 'admin' })),
}))
jest.mock('@/lib/logger', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}))
jest.mock('@/lib/db', () => {
  const db = {
    user: {
      findFirst: jest.fn(async () => ({ id: 'user-1', username: 'u' })),
      findMany: jest.fn(async () => []),
    },
    notificationPreference: {
      findUnique: jest.fn(async () => ({ userId: 'user-1', emailEnabled: true })),
      create: jest.fn(async () => ({})),
      findMany: jest.fn(async () => []),
    },
    siteSetting: { findMany: jest.fn(async () => []) },
    specialRole: {
      create: jest.fn(async ({ data }: never) => ({ id: 'role-1', ...(data as object) })),
      update: jest.fn(async ({ data }: never) => ({ id: 'role-1', ...(data as object) })),
    },
    notification: {
      groupBy: jest.fn(async () => []),
      create: jest.fn(async ({ data }: never) => ({ id: 'notif-1', ...(data as object) })),
      // Broadcast fan-out is bulk-written per chunk (createManyAndReturn +
      // job/log createMany in one transaction), not one create per recipient.
      createManyAndReturn: jest.fn(async ({ data }: { data: Array<{ userId: string }> }) =>
        data.map((row, i) => ({ id: `notif-${i + 1}`, userId: row.userId })),
      ),
    },
    notificationJob: { create: jest.fn(async () => ({})), createMany: jest.fn(async () => ({})) },
    notificationLog: { create: jest.fn(async () => ({})), createMany: jest.fn(async () => ({})) },
    notificationTemplate: { findFirst: jest.fn(async () => null) },
    // Transaction-local timeout settings (set_config) — accepted, not simulated.
    $executeRaw: jest.fn(async () => 1),
  }
  return {
    db: {
      ...db,
      $transaction: jest.fn(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db)),
    },
  }
})

import { PUT as updateSpecialRole } from '@/app/api/admin/special-roles/[key]/route'
import { POST as createSpecialRole } from '@/app/api/admin/special-roles/route'
import { GET as settingsBootstrap } from '@/app/api/settings/bootstrap/route'
import { db } from '@/lib/db'
import { sendNotification } from '@/lib/notifications/service'
import { NotificationType } from '@/lib/notifications/types'

const mockDb = db as unknown as Record<string, Record<string, jest.Mock>>

function req(body: unknown) {
  return { json: async () => body, headers: new Headers(), url: 'http://localhost/x' } as never
}
function malformedReq() {
  return {
    json: async () => {
      throw new SyntaxError('bad json')
    },
    headers: new Headers(),
    url: 'http://localhost/x',
  } as never
}
const keyParams = { params: Promise.resolve({ key: 'vip' }) }

describe('batch 6: settings/bootstrap public-settings allowlist', () => {
  beforeEach(() => jest.clearAllMocks())

  it('returns only allowlisted settings to an authenticated non-admin', async () => {
    mockDb.siteSetting.findMany.mockResolvedValue([
      { key: 'site_name', value: 'Custom' },
      { key: 'theme_color', value: '#123456' },
      { key: 'setup_completed', value: 'true' },
      { key: 'maintenance_mode', value: 'on' },
      { key: 'download.trustedHosts', value: 'internal.example' },
    ])
    const res = await settingsBootstrap()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.settings).toEqual({ site_name: 'Custom', theme_color: '#123456' })
    expect(body.data.profile).toEqual({ id: 'user-1', username: 'u' })
    expect(body.data.notifications).toBeDefined()
  })
})

describe('batch 6: admin special-roles zod validation', () => {
  beforeEach(() => jest.clearAllMocks())

  it('POST preserves the valid contract incl. defaults and empty nameEn', async () => {
    const res = await createSpecialRole(
      req({ key: 'vip', name: 'زائر VIP', nameEn: '', icon: null, extra: 'ignored' }),
    )
    expect(res.status).toBe(200)
    expect(mockDb.specialRole.create).toHaveBeenCalledWith({
      data: {
        key: 'vip',
        name: 'زائر VIP',
        nameEn: '',
        icon: 'Star',
        color: '#6b7280',
        description: '',
      },
    })
  })

  it.each([
    ['missing key', { name: 'x', nameEn: 'X' }],
    ['empty key', { key: '', name: 'x', nameEn: 'X' }],
    ['non-string name', { key: 'vip', name: 42, nameEn: 'X' }],
    ['missing nameEn', { key: 'vip', name: 'x' }],
    [
      'oversized description',
      { key: 'vip', name: 'x', nameEn: 'X', description: 'x'.repeat(2001) },
    ],
    ['non-object body', 'vip'],
    ['null body', null],
  ])('POST rejects %s with 422 and writes nothing', async (_label, body) => {
    expect((await createSpecialRole(req(body))).status).toBe(422)
    expect(mockDb.specialRole.create).not.toHaveBeenCalled()
  })

  it('POST rejects malformed JSON with 422 instead of 500', async () => {
    expect((await createSpecialRole(malformedReq())).status).toBe(422)
    expect(mockDb.specialRole.create).not.toHaveBeenCalled()
  })

  it('PUT preserves partial-update contract (absent fields untouched)', async () => {
    const res = await updateSpecialRole(req({ isActive: false, description: '' }), keyParams)
    expect(res.status).toBe(200)
    expect(mockDb.specialRole.update).toHaveBeenCalledWith({
      where: { key: 'vip' },
      data: {
        name: undefined,
        nameEn: undefined,
        icon: undefined,
        color: undefined,
        description: '',
        isActive: false,
      },
    })
  })

  it.each([
    ['non-string name', { name: 42 }],
    ['null name', { name: null }],
    ['non-boolean isActive', { isActive: 'yes' }],
    ['oversized color', { color: 'x'.repeat(51) }],
    ['array body', []],
  ])('PUT rejects %s with 422 and writes nothing', async (_label, body) => {
    expect((await updateSpecialRole(req(body), keyParams)).status).toBe(422)
    expect(mockDb.specialRole.update).not.toHaveBeenCalled()
  })

  it('PUT rejects malformed JSON with 422 instead of 500', async () => {
    expect((await updateSpecialRole(malformedReq(), keyParams)).status).toBe(422)
    expect(mockDb.specialRole.update).not.toHaveBeenCalled()
  })
})

describe('batch 6: broadcast template hoist', () => {
  beforeEach(() => jest.clearAllMocks())

  it('fetches the template once for many recipients, rendering each name', async () => {
    mockDb.user.findMany.mockResolvedValue([
      { id: 'u1', username: 'sara', displayName: 'سارة', telegramUrl: null },
      { id: 'u2', username: 'omar', displayName: 'عمر', telegramUrl: null },
      { id: 'u3', username: 'laila', displayName: null, telegramUrl: null },
    ])
    mockDb.notificationTemplate.findFirst.mockResolvedValue({
      titleTemplate: 'مرحباً {{recipientName}}',
      bodyTemplate: 'أهلاً {{username}}',
    })

    const result = await sendNotification({
      type: NotificationType.SystemAlert,
      title: 'fallback title',
      message: 'fallback message',
      skipDeduplication: true,
      recipients: [
        { userId: 'u1', channels: ['in_app'] },
        { userId: 'u2', channels: ['in_app'] },
        { userId: 'u3', channels: ['in_app'] },
      ],
    })

    expect(result.created).toBe(3)
    expect(mockDb.notificationTemplate.findFirst).toHaveBeenCalledTimes(1)
    expect(mockDb.notificationTemplate.findFirst).toHaveBeenCalledWith({
      where: { type: 'system_alert', channel: 'in_app', isActive: true },
    })
    const titles = mockDb.notification.createManyAndReturn.mock.calls.flatMap((call) =>
      (call[0] as { data: Array<{ title: string }> }).data.map((row) => row.title),
    )
    expect(titles).toEqual(['مرحباً سارة', 'مرحباً عمر', 'مرحباً laila'])
    expect(mockDb.notification.create).not.toHaveBeenCalled()
  })

  it('falls back for every recipient when no template exists (one fetch)', async () => {
    mockDb.user.findMany.mockResolvedValue([
      { id: 'u1', username: 'sara', displayName: 'سارة', telegramUrl: null },
      { id: 'u2', username: 'omar', displayName: 'عمر', telegramUrl: null },
    ])
    mockDb.notificationTemplate.findFirst.mockResolvedValue(null)

    const result = await sendNotification({
      type: NotificationType.SystemAlert,
      title: 'fallback title',
      message: 'fallback message',
      skipDeduplication: true,
      recipients: [
        { userId: 'u1', channels: ['in_app'] },
        { userId: 'u2', channels: ['in_app'] },
      ],
    })

    expect(result.created).toBe(2)
    expect(mockDb.notificationTemplate.findFirst).toHaveBeenCalledTimes(1)
    const titles = mockDb.notification.createManyAndReturn.mock.calls.flatMap((call) =>
      (call[0] as { data: Array<{ title: string }> }).data.map((row) => row.title),
    )
    expect(titles).toEqual(['fallback title', 'fallback title'])
    expect(mockDb.notification.create).not.toHaveBeenCalled()
  })
})
