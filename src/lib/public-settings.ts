/**
 * Allowlist for the public GET /api/settings response.
 * Only these keys are ever returned publicly; internal siteSetting rows
 * (setup flags, maintenance, download.* etc.) stay server-side.
 * Consumers read: site_name, theme_color, twitter, google_analytics_id
 * (settings-context); the rest are the long-standing public defaults.
 */
export const PUBLIC_SETTING_KEYS = [
  'site_name',
  'site_description',
  'site_logo',
  'site_favicon',
  'primary_color',
  'dark_mode_default',
  'meta_title',
  'meta_description',
  'og_image',
  'robots_txt',
  'site_url',
  'og_locale',
  'og_type',
  'theme_color',
  'google_analytics_id',
  'google_search_console',
  'twitter',
  'youtube',
  'telegram',
] as const

const ALLOWED = new Set<string>(PUBLIC_SETTING_KEYS)

export function filterPublicSettings(
  rows: Array<{ key: string; value: string }>,
  defaults: Record<string, string>,
): Record<string, string> {
  const settings: Record<string, string> = {}
  for (const key of PUBLIC_SETTING_KEYS) {
    if (key in defaults) settings[key] = defaults[key]
  }
  for (const row of rows) {
    if (ALLOWED.has(row.key)) settings[row.key] = row.value
  }
  return settings
}
