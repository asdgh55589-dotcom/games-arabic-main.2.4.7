import { clamp, parseIntParam, parsePagination, pickSort } from '@/lib/api-utils'

describe('parsePagination (batch 2 admin list routes)', () => {
  it('defaults page 1 limit 50 max 100', () => {
    expect(parsePagination(null, null, { limit: 50, maxLimit: 100 })).toEqual({
      page: 1,
      limit: 50,
    })
  })
  it('clamps limit to max and page/limit to at least 1', () => {
    expect(parsePagination('0', '0', { limit: 50, maxLimit: 100 }).limit).toBe(50)
    expect(parsePagination('0', '500', { limit: 50, maxLimit: 100 })).toEqual({
      page: 1,
      limit: 100,
    })
  })
  it('non-numeric values fall back to defaults instead of NaN', () => {
    expect(parsePagination('abc', 'xyz', { limit: 50, maxLimit: 100 })).toEqual({
      page: 1,
      limit: 50,
    })
  })
  it('negative values fall back to defaults', () => {
    expect(parsePagination('-3', '-5', { limit: 50, maxLimit: 100 })).toEqual({
      page: 1,
      limit: 50,
    })
  })
  it('empty and fractional values are bounded safely', () => {
    expect(parsePagination('', '', { limit: 20, maxLimit: 50 })).toEqual({ page: 1, limit: 20 })
    expect(parsePagination('2.9', '10.9', { limit: 20, maxLimit: 50 })).toEqual({
      page: 2,
      limit: 10,
    })
  })
  it('huge page is clamped', () => {
    expect(parsePagination('999999', '20', { limit: 20, maxLimit: 50 }).page).toBe(10_000)
  })
  it('valid values pass through', () => {
    expect(parsePagination('3', '25', { limit: 50, maxLimit: 100 })).toEqual({
      page: 3,
      limit: 25,
    })
  })
})

describe('parseIntParam / clamp / pickSort', () => {
  it('parseIntParam fallbacks', () => {
    expect(parseIntParam(null, 7)).toBe(7)
    expect(parseIntParam('', 7)).toBe(7)
    expect(parseIntParam('nope', 7)).toBe(7)
    expect(parseIntParam('12x', 7)).toBe(12)
  })
  it('clamp bounds', () => {
    expect(clamp(0, 1, 10)).toBe(1)
    expect(clamp(99, 1, 10)).toBe(10)
    expect(clamp(5, 1, 10)).toBe(5)
  })
  it('pickSort whitelist', () => {
    expect(pickSort('new', ['new', 'old'] as const, 'old')).toBe('new')
    expect(pickSort('bad', ['new', 'old'] as const, 'old')).toBe('old')
    expect(pickSort(null, ['new', 'old'] as const, 'old')).toBe('old')
  })
})
