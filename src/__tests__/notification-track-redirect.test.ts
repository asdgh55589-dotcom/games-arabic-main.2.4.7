/**
 * S2 Part 2b: open-redirect guard for notification click tracking.
 */
import { safeTrackRedirectTarget } from '@/lib/notifications/track-redirect'

const ORIGIN = 'https://games-arabic.com'

describe('safeTrackRedirectTarget', () => {
  it('allows relative paths and own-origin absolute URLs', () => {
    expect(safeTrackRedirectTarget('/mod/x', ORIGIN)).toBe('/mod/x')
    expect(safeTrackRedirectTarget(`${ORIGIN}/mod/x`, ORIGIN)).toBe(`${ORIGIN}/mod/x`)
  })

  it('allows the configured site base origin (email link builder)', () => {
    expect(
      safeTrackRedirectTarget(
        'https://www.games-arabic.com/mod/x',
        ORIGIN,
        'https://www.games-arabic.com',
      ),
    ).toBe('https://www.games-arabic.com/mod/x')
  })

  it('sends external, protocol-relative and scheme tricks home', () => {
    expect(safeTrackRedirectTarget('https://evil.example/phish', ORIGIN)).toBe('/')
    expect(safeTrackRedirectTarget('//evil.example/phish', ORIGIN)).toBe('/')
    expect(safeTrackRedirectTarget('/\\evil.example/phish', ORIGIN)).toBe('/')
    expect(safeTrackRedirectTarget('javascript:alert(1)', ORIGIN)).toBe('/')
    expect(safeTrackRedirectTarget('data:text/html,x', ORIGIN)).toBe('/')
    expect(safeTrackRedirectTarget(null, ORIGIN)).toBe('/')
    expect(safeTrackRedirectTarget('', ORIGIN)).toBe('/')
  })
})
