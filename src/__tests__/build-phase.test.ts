/**
 * Batch A build reliability: the build-phase gate must be true ONLY during
 * `next build` (NEXT_PHASE=phase-production-build, set by Next itself) and
 * false for the production server, dev server, tests, and unset env, so it
 * can never disable database access during production runtime.
 */
import { isProductionBuildPhase } from '@/lib/build-phase'

describe('isProductionBuildPhase', () => {
  const original = process.env.NEXT_PHASE

  afterEach(() => {
    if (original === undefined) delete process.env.NEXT_PHASE
    else process.env.NEXT_PHASE = original
  })

  it('is true only for phase-production-build', () => {
    process.env.NEXT_PHASE = 'phase-production-build'
    expect(isProductionBuildPhase()).toBe(true)
  })

  it.each([
    'phase-production-server',
    'phase-development-server',
    'phase-export',
    'phase-test',
    '',
  ])('is false for %s', (phase) => {
    process.env.NEXT_PHASE = phase
    expect(isProductionBuildPhase()).toBe(false)
  })

  it('is false when NEXT_PHASE is unset', () => {
    delete process.env.NEXT_PHASE
    expect(isProductionBuildPhase()).toBe(false)
  })
})
