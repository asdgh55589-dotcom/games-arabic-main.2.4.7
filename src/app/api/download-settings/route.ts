import type { NextRequest } from 'next/server'
import { setCacheControl } from '@/lib/api-cache'
import { forbidden, internalError, ok, unauthorized, validationFail } from '@/lib/api-response'
import { AuthError, requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import {
  brandLogoUrl,
  DEFAULT_TRUSTED_HOSTS,
  DEFAULT_WARNING_MESSAGE,
  DOWNLOAD_TRUST_SETTING_KEY,
  DOWNLOAD_WARNING_SETTING_KEY,
  type TrustedHostService,
} from '@/lib/download-trust'
import { reportError } from '@/lib/error-reporting'
import { logger } from '@/lib/logger'

const HOSTNAME_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/

function sanitizeServices(input: unknown): TrustedHostService[] | null {
  if (!Array.isArray(input) || input.length > 100) return null
  const out: TrustedHostService[] = []
  for (const item of input) {
    if (typeof item !== 'object' || item === null) return null
    const name =
      typeof (item as Record<string, unknown>).name === 'string'
        ? ((item as Record<string, unknown>).name as string).trim()
        : ''
    const rawDomains = (item as Record<string, unknown>).domains
    const domainsRaw: unknown[] = Array.isArray(rawDomains)
      ? rawDomains
      : String(rawDomains ?? '').split(',')
    const domains: string[] = []
    for (const d of domainsRaw) {
      const clean = String(d ?? '')
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^\*\./, '')
      if (!clean) continue
      if (!HOSTNAME_RE.test(clean) || domains.includes(clean)) continue
      domains.push(clean)
    }
    if (!name || name.length > 80 || domains.length === 0 || domains.length > 20) return null
    // اللوجو: رابط صحيح يُقبل كما هو، وإلا يُعيَّن تلقائياً من أيقونة موقع الخدمة الرسمية.
    let logoUrl =
      typeof (item as Record<string, unknown>).logoUrl === 'string'
        ? ((item as Record<string, unknown>).logoUrl as string).trim()
        : ''
    if (!/^https?:\/\/.{4,500}$/.test(logoUrl)) {
      logoUrl = brandLogoUrl(domains[0])
    }
    out.push({ name: name.slice(0, 80), domains, logoUrl: logoUrl.slice(0, 500) })
  }
  if (out.length === 0) return null
  return out
}

// GET /api/download-settings — عام: قائمة الخدمات الموثوقة + رسالة التحذير.
// تُستخدم في تبويبة التحميل ونماذج النشر (بدون مصادقة).
export async function GET() {
  try {
    const rows = await db.siteSetting.findMany({
      where: { key: { in: [DOWNLOAD_TRUST_SETTING_KEY, DOWNLOAD_WARNING_SETTING_KEY] } },
      select: { key: true, value: true },
    })
    const byKey = new Map(rows.map((r) => [r.key, r.value]))

    let services = DEFAULT_TRUSTED_HOSTS
    const rawServices = byKey.get(DOWNLOAD_TRUST_SETTING_KEY)
    if (rawServices) {
      try {
        const parsed = sanitizeServices(JSON.parse(rawServices))
        if (parsed) services = parsed
      } catch {
        // قيمة مخزنة تالفة — نستخدم الافتراضي
      }
    }

    const warningMessage = byKey.get(DOWNLOAD_WARNING_SETTING_KEY) || DEFAULT_WARNING_MESSAGE

    // Section 4 item 27: trusted-hosts list is public and rarely changes.
    const res = ok({ services, warningMessage })
    setCacheControl(res.headers, { type: 'public', maxAge: 300, swr: 600 })
    return res
  } catch (error) {
    reportError(error, { route: 'GET /api/download-settings' })
    logger.error(
      { err: error, route: 'GET /api/download-settings' },
      'Failed to load download settings',
    )
    return internalError('فشل تحميل إعدادات التحميل')
  }
}

// PUT /api/download-settings — حفظ القائمة والرسالة (إداريون فقط).
export async function PUT(req: NextRequest) {
  try {
    await requireAdmin()
    const body = await req.json().catch(() => null)

    const services = sanitizeServices(body?.services)
    if (!services) {
      return validationFail('قائمة الخدمات غير صالحة — كل خدمة تحتاج اسماً ونطاقاً واحداً على الأقل')
    }

    const warningMessage =
      typeof body?.warningMessage === 'string' ? body.warningMessage.trim() : ''
    if (warningMessage.length < 10 || warningMessage.length > 2000) {
      return validationFail('نص رسالة التحذير يجب أن يكون بين 10 و 2000 حرف')
    }

    await db.siteSetting.upsert({
      where: { key: DOWNLOAD_TRUST_SETTING_KEY },
      create: {
        key: DOWNLOAD_TRUST_SETTING_KEY,
        value: JSON.stringify(services),
        group: 'downloads',
      },
      update: { value: JSON.stringify(services) },
    })
    await db.siteSetting.upsert({
      where: { key: DOWNLOAD_WARNING_SETTING_KEY },
      create: {
        key: DOWNLOAD_WARNING_SETTING_KEY,
        value: warningMessage,
        group: 'downloads',
      },
      update: { value: warningMessage },
    })

    return ok({ services, warningMessage })
  } catch (error) {
    if (error instanceof AuthError) {
      return error.status === 401
        ? unauthorized('سجّل الدخول أولاً')
        : forbidden('غير مصرح — هذه الصفحة للإداريين فقط')
    }
    reportError(error, { route: 'PUT /api/download-settings' })
    logger.error(
      { err: error, route: 'PUT /api/download-settings' },
      'Failed to save download settings',
    )
    return internalError('فشل حفظ إعدادات التحميل')
  }
}
