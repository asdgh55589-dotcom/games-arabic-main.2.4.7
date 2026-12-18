import type { NextRequest } from 'next/server'
import { ok, unauthorized, validationFail } from '@/lib/api-response'
import { getOptionalSession } from '@/lib/auth'
import { rateLimitMiddleware } from '@/lib/rate-limit'
import { assertPublicHttpUrl } from '@/lib/ssrf-guard'

export const runtime = 'nodejs'

const MAX_REDIRECTS = 3
const MAX_BYTES = 512 * 1024
const TIMEOUT_MS = 5000

async function fetchWithSsrfGuard(startUrl: string): Promise<string> {
  let current = startUrl
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = await assertPublicHttpUrl(current)
    const res = await fetch(parsed, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GamesArabicBot/1.0)' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'manual',
    })
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location || hop === MAX_REDIRECTS) throw new Error('too many redirects')
      current = new URL(location, parsed).toString()
      continue
    }
    if (!res.body) return ''
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BYTES) {
        await reader.cancel().catch(() => {})
        break
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  throw new Error('too many redirects')
}

export async function GET(req: NextRequest) {
  // Only caller is the logged-in creator/admin mod form (site-link autofill).
  const user = await getOptionalSession().catch(() => null)
  if (!user) return unauthorized()

  try {
    const limited = await rateLimitMiddleware(req, {
      limit: 30,
      window: 60,
      keyPrefix: 'fetch-url-meta',
    })
    if (limited) return limited
  } catch {
    // rate limit fail-open
  }

  const url = req.nextUrl.searchParams.get('url')?.trim()
  if (!url) return validationFail('url مطلوب')
  let parsed: URL
  try {
    parsed = await assertPublicHttpUrl(url)
  } catch {
    return validationFail('رابط غير صالح')
  }

  let title: string | null = null
  let siteName: string | null = null
  try {
    const html = await fetchWithSsrfGuard(parsed.toString())
    const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i)
    if (titleMatch) title = titleMatch[1].trim().slice(0, 500) || null
    const ogSite = html.match(
      /<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']*)["']/i,
    )
    if (ogSite) siteName = ogSite[1].trim().slice(0, 200) || null
    if (!siteName) {
      const ogTitle = html.match(
        /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']*)["']/i,
      )
      if (ogTitle && !title) title = ogTitle[1].trim().slice(0, 500) || null
    }
    if (!siteName) siteName = parsed.hostname.replace(/^www\./, '')
  } catch {
    // best-effort: return what we have
  }

  return ok({ title, siteName, domain: parsed.hostname.replace(/^www\./, '') })
}
