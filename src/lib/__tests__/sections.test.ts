import { PLATFORM_COLORS, PLATFORM_KEY_MAP } from '@/lib/constants/platforms'
import { FALLBACK_SECTIONS } from '@/lib/sections'

describe('FALLBACK_SECTIONS', () => {
  it('keeps the established platform order and unique keys', () => {
    expect(FALLBACK_SECTIONS.map((section) => section.key)).toEqual([
      'PC',
      'X360',
      'NS',
      'PS4',
      'PS3',
      'PS2',
      'PS1',
      'PS5',
      'ANDROID',
    ])
    expect(new Set(FALLBACK_SECTIONS.map((section) => section.key)).size).toBe(
      FALLBACK_SECTIONS.length,
    )
    expect(FALLBACK_SECTIONS.map((section) => section.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('uses compact header labels without changing full section names', () => {
    for (const section of FALLBACK_SECTIONS) {
      expect(section.name).not.toContain('ARABIC')
      expect(section.shortLabel).toBeTruthy()
      expect(section.shortLabel).not.toContain('ARABIC')
    }
  })

  it('uses the canonical platform colours', () => {
    for (const section of FALLBACK_SECTIONS) {
      expect(section.color).toBe(PLATFORM_COLORS[PLATFORM_KEY_MAP[section.key]])
    }
  })
})
