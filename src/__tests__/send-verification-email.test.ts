/**
 * Tests for POST /api/auth/send-verification-email.
 * Public resend: generic accepted response, per-IP + per-recipient caps,
 * upstream failures logged/reported internally only.
 */

const mockResend = jest.fn()
const mockRateLimit = jest.fn(async () => ({ success: true }))
const mockReportError = jest.fn()

jest.mock('@/lib/rate-limit', () => ({
  rateLimit: (...args: unknown[]) => mockRateLimit(...(args as [])),
  rateLimitHeaders: () => ({}),
}))

jest.mock('@/lib/error-reporting', () => ({
  reportError: (...args: unknown[]) => mockReportError(...args),
}))

jest.mock('@/lib/supabase/server', () => ({
  createClient: jest.fn(async () => ({ auth: { resend: mockResend } })),
  createAdminClient: jest.fn(),
}))

import { POST } from '@/app/api/auth/send-verification-email/route'

const req = (email: string) => ({ json: async () => ({ email }) }) as never

describe('POST /api/auth/send-verification-email', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRateLimit.mockResolvedValue({ success: true })
  })

  it('resends and returns generic accepted (not sent)', async () => {
    mockResend.mockResolvedValue({ error: null })
    const res = await POST(req('User@Mail.com'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { accepted: true } })
    expect(mockResend).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'signup', email: 'user@mail.com' }),
    )
    expect(mockReportError).not.toHaveBeenCalled()
  })

  it('same generic response on upstream failure, reported internally', async () => {
    mockResend.mockResolvedValue({ error: { message: 'user not found' } })
    const res = await POST(req('ghost@mail.com'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { accepted: true } })
    expect(mockReportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'user not found' }),
      expect.objectContaining({ route: 'POST /api/auth/send-verification-email' }),
    )
  })

  it('enforces per-recipient cap regardless of source IP', async () => {
    mockRateLimit
      .mockResolvedValueOnce({ success: true }) // per-IP
      .mockResolvedValueOnce({ success: false }) // per-recipient
    const res = await POST(req('victim@mail.com'))
    expect(res.status).toBe(429)
    expect(mockResend).not.toHaveBeenCalled()
    expect(mockRateLimit).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        limit: 3,
        window: 3600,
        keyPrefix: 'auth:resend-verify-recipient',
        identifier: 'victim@mail.com',
      }),
    )
  })

  it('applies a minimum response floor (timing blunting)', async () => {
    mockResend.mockResolvedValue({ error: null })
    const started = Date.now()
    await POST(req('user@mail.com'))
    expect(Date.now() - started).toBeGreaterThanOrEqual(350)
  })

  it('validates the email', async () => {
    const res = await POST(req('nope'))
    expect(res.status).toBe(422)
    expect(mockResend).not.toHaveBeenCalled()
  })
})
