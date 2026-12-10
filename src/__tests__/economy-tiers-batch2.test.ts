import {
  formatSpecialRoles,
  getTierBadge,
  getTierColor,
  parseSpecialRoles,
} from '@/lib/tier-helpers'
import {
  CREATOR_TIER_REQUIREMENTS,
  getRequirementsForRole,
  MODERATOR_TIER_REQUIREMENTS,
  PUBLISHER_TIER_REQUIREMENTS,
} from '@/lib/tier-requirements'
import {
  getMaxTierForRole,
  getTierConfig,
  getTierDescription,
  getTierLabel,
  ROLE_TIERS,
} from '@/lib/tiers'

describe('lib/tiers', () => {
  it('defines contiguous levels starting at each role base', () => {
    for (const configs of Object.values(ROLE_TIERS)) {
      const levels = configs.map((c) => c.level)
      expect(levels).toEqual([...levels].sort((a, b) => a - b))
      expect(new Set(levels).size).toBe(levels.length)
      for (const config of configs) {
        expect(config.label.length).toBeGreaterThan(0)
        expect(config.description.length).toBeGreaterThan(0)
      }
    }
    expect(ROLE_TIERS.member.map((c) => c.level)).toEqual([0])
    expect(ROLE_TIERS.creator.map((c) => c.level)).toEqual([1, 2, 3, 4, 5])
  })

  it('resolves a known role and tier', () => {
    expect(getTierConfig('creator', 3)).toBe(ROLE_TIERS.creator[2])
    expect(getTierLabel('publisher', 2)).toBe(ROLE_TIERS.publisher[1].label)
    expect(getTierDescription('moderator', 1)).toBe(ROLE_TIERS.moderator[0].description)
  })

  it('falls back to member for missing or unknown roles', () => {
    expect(getTierConfig(null, null)).toBe(ROLE_TIERS.member[0])
    expect(getTierConfig(undefined, undefined)).toBe(ROLE_TIERS.member[0])
    expect(getTierConfig('not-a-role', 3)).toBe(ROLE_TIERS.member[0])
    expect(getMaxTierForRole('not-a-role')).toBe(0)
    expect(getMaxTierForRole(null)).toBe(0)
  })

  it('falls back to the first tier for unknown or missing tier values', () => {
    expect(getTierConfig('creator', 99)).toBe(ROLE_TIERS.creator[0])
    expect(getTierConfig('creator', null)).toBe(ROLE_TIERS.creator[0])
    expect(getTierConfig('admin', 0)).toBe(ROLE_TIERS.admin[0])
  })

  it('reports the maximum tier per role', () => {
    expect(getMaxTierForRole('creator')).toBe(5)
    expect(getMaxTierForRole('publisher')).toBe(3)
    expect(getMaxTierForRole('owner')).toBe(1)
  })
})

describe('lib/tier-helpers', () => {
  it('returns a distinct badge per defined tier', () => {
    const badges = [0, 1, 2, 3, 4, 5].map(getTierBadge)
    for (const badge of badges) {
      expect(badge.label.length).toBeGreaterThan(0)
      expect(badge.icon.length).toBeGreaterThan(0)
      expect(badge.color).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(getTierColor(2)).toBe(getTierBadge(2).color)
  })

  it('falls back to the tier 0 badge for out-of-range tiers', () => {
    expect(getTierBadge(99)).toEqual(getTierBadge(0))
    expect(getTierBadge(-1)).toEqual(getTierBadge(0))
  })

  it('parses and formats special roles, dropping empty entries', () => {
    expect(parseSpecialRoles('')).toEqual([])
    expect(parseSpecialRoles('vip')).toEqual(['vip'])
    expect(parseSpecialRoles('vip,,beta,')).toEqual(['vip', 'beta'])
    expect(formatSpecialRoles(['vip', 'beta'])).toBe('vip,beta')
    expect(formatSpecialRoles([])).toBe('')
    expect(parseSpecialRoles(formatSpecialRoles(['a', 'b']))).toEqual(['a', 'b'])
  })
})

describe('lib/tier-requirements', () => {
  it('returns the requirement table for each progressive role', () => {
    expect(getRequirementsForRole('creator')).toBe(CREATOR_TIER_REQUIREMENTS)
    expect(getRequirementsForRole('publisher')).toBe(PUBLISHER_TIER_REQUIREMENTS)
    expect(getRequirementsForRole('moderator')).toBe(MODERATOR_TIER_REQUIREMENTS)
    expect(getRequirementsForRole('admin').map((r) => r.level)).toEqual([1, 2])
    expect(getRequirementsForRole('manager').map((r) => r.level)).toEqual([1, 2, 3])
  })

  it('returns a fixed level 0 for member and owner', () => {
    expect(getRequirementsForRole('member')).toEqual([{ level: 0 }])
    expect(getRequirementsForRole('owner')).toEqual([{ level: 0 }])
  })

  it('keeps thresholds monotonic and gates top creator tiers on admin approval', () => {
    const counts = CREATOR_TIER_REQUIREMENTS.map((r) => r.minPublishedCount ?? 0)
    expect(counts).toEqual([...counts].sort((a, b) => a - b))
    const gated = CREATOR_TIER_REQUIREMENTS.filter((r) => r.requiresAdminApproval)
    expect(gated.map((r) => r.level)).toEqual([4, 5])
    const auto = CREATOR_TIER_REQUIREMENTS.filter((r) => !r.requiresAdminApproval)
    expect(auto.map((r) => r.level)).toEqual([1, 2, 3])
  })

  it('aligns requirement levels with the tier configs for progressive roles', () => {
    for (const role of ['creator', 'publisher', 'moderator'] as const) {
      expect(getRequirementsForRole(role).map((r) => r.level)).toEqual(
        ROLE_TIERS[role].map((c) => c.level),
      )
    }
  })
})
