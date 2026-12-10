/**
 * Unit tests for lib/ip-ban (authoritative DB check, fail-closed) and
 * lib/ip-ban-cache (Edge cache: strict vs permissive reads, TTL clamping).
 * DB and Redis seams are mocked per docs/TESTING.md.
 */

jest.mock('@/lib/logger', () => ({
  logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}))

const mockFindUnique = jest.fn()
jest.mock('@/lib/db', () => ({
  db: { ipBan: { findUnique: mockFindUnique } },
}))

const mockHash = jest.fn()
const mockRedisGetSafe = jest.fn()
const mockRedisSet = jest.fn()
const mockRedisDel = jest.fn()
jest.mock('@/lib/redis', () => ({
  hashRedisIdentifier: (...a: Array<unknown>) => mockHash(...a),
  redisGetSafe: (...a: Array<unknown>) => mockRedisGetSafe(...a),
  redisSet: (...a: Array<unknown>) => mockRedisSet(...a),
  redisDel: (...a: Array<unknown>) => mockRedisDel(...a),
}))

import { getRequestIp, isIpBannedInDb, isRequestIpBanned } from '@/lib/ip-ban'
import {
  deleteIpBanCache,
  getIpBanCache,
  getIpBanCacheResult,
  setIpBanCache,
} from '@/lib/ip-ban-cache'

function reqWith(headers: Record<string, string>) {
  return { headers: new Headers(headers) }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockFindUnique.mockResolvedValue(null)
  mockHash.mockResolvedValue('hashed-ip')
  mockRedisSet.mockResolvedValue(true)
  mockRedisDel.mockResolvedValue(true)
  mockRedisGetSafe.mockResolvedValue({ ok: true, value: null })
})

describe('getRequestIp', () => {
  it('takes the first x-forwarded-for hop', () => {
    expect(getRequestIp(reqWith({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }))).toBe('1.2.3.4')
  })

  it('falls back to x-real-ip', () => {
    expect(getRequestIp(reqWith({ 'x-real-ip': '9.9.9.9' }))).toBe('9.9.9.9')
  })

  it('returns null without headers or a request', () => {
    expect(getRequestIp(reqWith({}))).toBeNull()
    expect(getRequestIp(null)).toBeNull()
    expect(getRequestIp(undefined)).toBeNull()
  })
})

describe('isIpBannedInDb', () => {
  it('never queries for a missing or unknown IP', async () => {
    await expect(isIpBannedInDb(null)).resolves.toBe(false)
    await expect(isIpBannedInDb('unknown')).resolves.toBe(false)
    expect(mockFindUnique).not.toHaveBeenCalled()
  })

  it('is false when no ban row exists', async () => {
    await expect(isIpBannedInDb('1.2.3.4')).resolves.toBe(false)
    expect(mockFindUnique).toHaveBeenCalledWith({
      where: { ipAddress: '1.2.3.4' },
      select: { expiresAt: true },
    })
  })

  it('is true for a permanent ban and a future-expiry ban', async () => {
    mockFindUnique.mockResolvedValueOnce({ expiresAt: null })
    await expect(isIpBannedInDb('1.2.3.4')).resolves.toBe(true)
    mockFindUnique.mockResolvedValueOnce({ expiresAt: new Date(Date.now() + 60_000) })
    await expect(isIpBannedInDb('1.2.3.4')).resolves.toBe(true)
  })

  it('is false once the ban has expired', async () => {
    mockFindUnique.mockResolvedValue({ expiresAt: new Date(Date.now() - 1000) })
    await expect(isIpBannedInDb('1.2.3.4')).resolves.toBe(false)
  })

  it('fails closed when the DB check errors', async () => {
    mockFindUnique.mockRejectedValue(new Error('db down'))
    await expect(isIpBannedInDb('1.2.3.4')).resolves.toBe(true)
  })

  it('isRequestIpBanned resolves the IP from headers first', async () => {
    mockFindUnique.mockResolvedValue({ expiresAt: null })
    await expect(isRequestIpBanned(reqWith({ 'x-forwarded-for': '1.2.3.4' }))).resolves.toBe(true)
    await expect(isRequestIpBanned(null)).resolves.toBe(false)
  })
})

describe('ip-ban-cache writes', () => {
  it('stores a permanent ban under a hashed key with a 90-day TTL', async () => {
    await expect(setIpBanCache('1.2.3.4', { banned: true, reason: 'spam' })).resolves.toBe(true)
    expect(mockRedisSet).toHaveBeenCalledWith(
      'ipban:hashed-ip',
      { banned: true, reason: 'spam', expiresAt: null },
      60 * 60 * 24 * 90,
    )
  })

  it('clamps a past-expiry TTL to the 60-second floor', async () => {
    const past = new Date(Date.now() - 60_000)
    await setIpBanCache('1.2.3.4', { banned: true, expiresAt: past })
    expect(mockRedisSet).toHaveBeenCalledWith(
      'ipban:hashed-ip',
      expect.objectContaining({ expiresAt: past.toISOString() }),
      60,
    )
  })

  it('deletes by hashed key', async () => {
    await expect(deleteIpBanCache('1.2.3.4')).resolves.toBe(true)
    expect(mockRedisDel).toHaveBeenCalledWith('ipban:hashed-ip')
  })
})

describe('ip-ban-cache reads', () => {
  it('strict read distinguishes unavailable from miss', async () => {
    mockRedisGetSafe.mockResolvedValueOnce({ ok: false, value: null })
    await expect(getIpBanCacheResult('1.2.3.4')).resolves.toEqual({
      status: 'unavailable',
      value: null,
    })
    mockRedisGetSafe.mockResolvedValueOnce({ ok: true, value: null })
    await expect(getIpBanCacheResult('1.2.3.4')).resolves.toEqual({ status: 'miss', value: null })
  })

  it('strict read hits on a live ban and misses on an expired one', async () => {
    const live = { banned: true, expiresAt: new Date(Date.now() + 60_000).toISOString() }
    mockRedisGetSafe.mockResolvedValueOnce({ ok: true, value: live })
    await expect(getIpBanCacheResult('1.2.3.4')).resolves.toEqual({ status: 'hit', value: live })
    const expired = { banned: true, expiresAt: new Date(Date.now() - 1000).toISOString() }
    mockRedisGetSafe.mockResolvedValueOnce({ ok: true, value: expired })
    await expect(getIpBanCacheResult('1.2.3.4')).resolves.toEqual({ status: 'miss', value: null })
  })

  it('permissive read returns the value on hit and null otherwise', async () => {
    const live = { banned: true, expiresAt: null }
    mockRedisGetSafe.mockResolvedValueOnce({ ok: true, value: live })
    await expect(getIpBanCache('1.2.3.4')).resolves.toEqual(live)
    mockRedisGetSafe.mockResolvedValueOnce({ ok: false, value: null })
    await expect(getIpBanCache('1.2.3.4')).resolves.toBeNull()
  })
})
