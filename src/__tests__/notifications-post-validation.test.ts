/**
 * Regression: POST /api/notifications must validate payload shape with zod.
 * Non-string title/message previously reached Prisma and became a 500.
 */
jest.mock('@/lib/auth', () => ({
  getOptionalSession: jest.fn(async () => ({ id: 'user-1' })),
}))
jest.mock('@/lib/db', () => ({
  db: {
    notification: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'n1',
        ...data,
      })),
    },
  },
}))

import { POST } from '@/app/api/notifications/route'
import { db } from '@/lib/db'

function req(body: unknown) {
  return { json: async () => body } as never
}

describe('POST /api/notifications validation', () => {
  beforeEach(() => jest.clearAllMocks())

  it('rejects non-string title with 422 and does not write', async () => {
    const res = await POST(req({ type: 'comment_reply', title: { x: 1 }, message: 'hi' }))
    expect(res.status).toBe(422)
    expect(db.notification.create).not.toHaveBeenCalled()
  })

  it('rejects missing fields with 422', async () => {
    const res = await POST(req({ type: 'comment_reply' }))
    expect(res.status).toBe(422)
    expect(db.notification.create).not.toHaveBeenCalled()
  })

  it('rejects disallowed type with 422', async () => {
    const res = await POST(req({ type: 'NOPE', title: 't', message: 'm' }))
    expect(res.status).toBe(422)
    expect(db.notification.create).not.toHaveBeenCalled()
  })
})
