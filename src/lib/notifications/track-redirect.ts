/**
 * Open-redirect guard for /api/notifications/track click events.
 * Only the site's own origin (request origin or configured site base) and
 * single-slash relative paths are allowed; anything else goes home.
 */
export function safeTrackRedirectTarget(
  rawUrl: string | null,
  requestOrigin: string,
  configuredBase?: string,
): string {
  const home = '/'
  if (!rawUrl) return home
  const raw = rawUrl.trim()
  if (!raw) return home

  // Relative path: exactly one leading slash, no backslash tricks.
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')) {
    return raw
  }
  if (raw.startsWith('\\')) return home

  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return home
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return home

  const allowedOrigins = new Set<string>()
  try {
    allowedOrigins.add(new URL(requestOrigin).origin)
  } catch {
    // ignore malformed request origin
  }
  if (configuredBase) {
    try {
      allowedOrigins.add(new URL(configuredBase).origin)
    } catch {
      // ignore malformed configured base
    }
  }
  return allowedOrigins.has(parsed.origin) ? parsed.toString() : home
}
