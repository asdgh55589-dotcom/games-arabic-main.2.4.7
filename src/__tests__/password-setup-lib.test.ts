/**
 * Unit tests for lib/password-setup provisionSupabasePassword: the three
 * provisioning paths and their coded failures. Supabase seams are mocked;
 * no plaintext password is asserted in any return value.
 */

const mockCreateClient = jest.fn()
const mockCreateAdminClient = jest.fn()
jest.mock('@/lib/supabase/server', () => ({
  createClient: (...a: Array<unknown>) => mockCreateClient(...a),
  createAdminClient: (...a: Array<unknown>) => mockCreateAdminClient(...a),
}))

jest.mock('@/lib/onboarding', () => ({
  isSyntheticTelegramEmail: (email: string | null | undefined) =>
    Boolean(email?.toLowerCase().endsWith('@telegram.local')),
}))

import { ProvisionError, provisionSupabasePassword } from '@/lib/password-setup'

const input = {
  username: 'creator2',
  email: 'creator2@example.com',
  supabaseId: 'supa-1' as string | null,
  password: 'long-enough-1',
}

function liveClient(user: unknown, updateError: unknown = null) {
  const updateUser = jest.fn().mockResolvedValue({ error: updateError })
  mockCreateClient.mockResolvedValue({
    auth: {
      getUser: jest.fn().mockResolvedValue({ data: { user } }),
      updateUser,
    },
  })
  return updateUser
}

function adminClient(overrides: Record<string, jest.Mock> = {}) {
  const admin = {
    getUserById: jest.fn().mockResolvedValue({ data: { user: { identities: [] } }, error: null }),
    updateUserById: jest.fn().mockResolvedValue({ error: null }),
    createUser: jest.fn().mockResolvedValue({ data: { user: { id: 'supa-new' } }, error: null }),
    ...overrides,
  }
  mockCreateAdminClient.mockReturnValue({ auth: { admin } })
  return admin
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toMatchObject({ name: 'ProvisionError', code })
  await expect(promise).rejects.toBeInstanceOf(ProvisionError)
}

beforeEach(() => {
  jest.clearAllMocks()
  liveClient(null)
  mockCreateAdminClient.mockReturnValue(null)
})

describe('path (a): live Supabase session', () => {
  it('sets the password via the live session and returns no id', async () => {
    const updateUser = liveClient({ id: 'supa-1' })
    adminClient()
    await expect(provisionSupabasePassword(input)).resolves.toEqual({})
    expect(updateUser).toHaveBeenCalledWith({ password: input.password })
  })

  it('refuses with HAS_PASSWORD when an email identity already exists', async () => {
    const updateUser = liveClient({ id: 'supa-1' })
    adminClient({
      getUserById: jest.fn().mockResolvedValue({
        data: { user: { identities: [{ provider: 'email' }] } },
        error: null,
      }),
    })
    await expectCode(provisionSupabasePassword(input), 'HAS_PASSWORD')
    expect(updateUser).not.toHaveBeenCalled()
  })

  it('maps an update failure to PROVISION_FAILED', async () => {
    liveClient({ id: 'supa-1' }, { message: 'boom' })
    adminClient()
    await expectCode(provisionSupabasePassword(input), 'PROVISION_FAILED')
  })

  it('falls through to admin paths when the session lookup throws', async () => {
    mockCreateClient.mockRejectedValue(new Error('no session'))
    const admin = adminClient()
    await expect(provisionSupabasePassword(input)).resolves.toEqual({})
    expect(admin.updateUserById).toHaveBeenCalledWith('supa-1', { password: input.password })
  })
})

describe('path (b): supabaseId without a live session', () => {
  it('updates via the admin API', async () => {
    const admin = adminClient()
    await expect(provisionSupabasePassword(input)).resolves.toEqual({})
    expect(admin.updateUserById).toHaveBeenCalledWith('supa-1', { password: input.password })
    expect(admin.createUser).not.toHaveBeenCalled()
  })

  it('refuses with HAS_PASSWORD when providers include email', async () => {
    const admin = adminClient({
      getUserById: jest.fn().mockResolvedValue({
        data: { user: { app_metadata: { providers: ['google', 'email'] } } },
        error: null,
      }),
    })
    await expectCode(provisionSupabasePassword(input), 'HAS_PASSWORD')
    expect(admin.updateUserById).not.toHaveBeenCalled()
  })

  it('maps an admin update failure to PROVISION_FAILED', async () => {
    adminClient({
      updateUserById: jest.fn().mockResolvedValue({ error: { message: 'boom' } }),
    })
    await expectCode(provisionSupabasePassword(input), 'PROVISION_FAILED')
  })

  it('reports SERVICE_UNAVAILABLE when no admin client is configured', async () => {
    mockCreateAdminClient.mockReturnValue(null)
    await expectCode(provisionSupabasePassword(input), 'SERVICE_UNAVAILABLE')
  })
})

describe('path (c): Telegram-only account (no supabaseId)', () => {
  const telegramInput = { ...input, supabaseId: null }

  it('requires a real email before creating an identity', async () => {
    const admin = adminClient()
    const synthetic = { ...telegramInput, email: 'tg123@telegram.local' }
    await expect(provisionSupabasePassword(synthetic)).rejects.toMatchObject({
      code: 'NEED_EMAIL',
      field: 'email',
    })
    expect(admin.createUser).not.toHaveBeenCalled()
  })

  it('creates the Supabase identity and returns its id', async () => {
    const admin = adminClient()
    await expect(provisionSupabasePassword(telegramInput)).resolves.toEqual({
      supabaseId: 'supa-new',
    })
    expect(admin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: input.email, email_confirm: true }),
    )
  })

  it('maps a create failure to PROVISION_FAILED', async () => {
    adminClient({
      createUser: jest.fn().mockResolvedValue({ data: null, error: { message: 'boom' } }),
    })
    await expectCode(provisionSupabasePassword(telegramInput), 'PROVISION_FAILED')
  })
})
