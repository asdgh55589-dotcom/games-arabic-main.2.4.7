/**
 * S2 Part 2c: public settings allowlist.
 */
import { filterPublicSettings, PUBLIC_SETTING_KEYS } from '@/lib/public-settings'

describe('filterPublicSettings', () => {
  it('returns allowlisted keys with DB values overriding defaults', () => {
    const out = filterPublicSettings([{ key: 'site_name', value: 'Custom' }], {
      site_name: 'Default',
      theme_color: '#fff',
    })
    expect(out.site_name).toBe('Custom')
    expect(out.theme_color).toBe('#fff')
  })

  it('never returns non-allowlisted internal keys', () => {
    const out = filterPublicSettings(
      [
        { key: 'setup_completed', value: 'true' },
        { key: 'maintenance_mode', value: 'on' },
        { key: 'download.trustedHosts', value: 'x' },
        { key: 'site_name', value: 'Custom' },
      ],
      { site_name: 'Default' },
    )
    expect(Object.keys(out)).toEqual(['site_name'])
    for (const key of Object.keys(out)) {
      expect(PUBLIC_SETTING_KEYS).toContain(key)
    }
  })
})
