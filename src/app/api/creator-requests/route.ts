import type { NextRequest } from 'next/server'
import { forbidden, internalError, ok, unauthorized, validationFail } from '@/lib/api-response'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { rateLimitMiddleware } from '@/lib/rate-limit'
import { resolveUserWithHeal } from '@/lib/resolve-with-heal'

// POST /api/creator-requests — تقديم طلب انضمام لبرنامج منشئ المحتوى
export async function POST(req: NextRequest) {
  try {
    const user = await resolveUserWithHeal()

    try {
      const limited = await rateLimitMiddleware(req, {
        limit: 3,
        window: 86400,
        keyPrefix: `creator-requests:${user.id}`,
      })
      if (limited) return limited
    } catch {
      // rate limit fail-open
    }

    // فقط الأعضاء العاديون يمكنهم التقديم
    if (user.role !== 'member') {
      return forbidden('أنت منشئ محتوى بالفعل أو لديك صلاحيات أعلى')
    }

    // D.6: لا ترقية قبل إكمال إعداد الحساب
    if (!user.onboardingCompleted) {
      return forbidden('أكمل إعداد حسابك أولاً')
    }

    // منع الطلبات المكررة (قيد المراجعة)
    const existing = await db.creatorRequest.findFirst({
      where: { userId: user.id, status: 'pending' },
    })
    if (existing) {
      return validationFail('لديك طلب قيد المراجعة بالفعل')
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return validationFail('بيانات غير صالحة')
    const {
      experience,
      preferredGames,
      portfolioLinks,
      reason,
      twitterUrl,
      youtubeUrl,
      websiteUrl,
      track,
      portfolioUrls,
      experienceYears,
      samplesCount,
      agreeToTerms,
    } = body as {
      experience?: string
      preferredGames?: string
      portfolioLinks?: string
      reason?: string
      twitterUrl?: string
      youtubeUrl?: string
      websiteUrl?: string
      track?: string
      portfolioUrls?: string
      experienceYears?: number
      samplesCount?: number
      agreeToTerms?: boolean
    }

    const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
    const experienceS = str(experience)
    const reasonS = str(reason)
    if (!experienceS?.trim() || !reasonS?.trim()) {
      return validationFail('الخبرة وسبب الرغبة مطلوبان')
    }

    const reasonLen = reasonS.trim().length
    if (reasonLen < 100 || reasonLen > 1000) {
      return validationFail('نبذة الدافع يجب أن تكون بين 100 و1000 حرف')
    }

    // المسار: ناشر أو معرّب (افتراضي معرّب للتوافق)
    const cleanTrack = str(track)?.trim() || 'translator'
    if (!['publisher', 'translator'].includes(cleanTrack)) {
      return validationFail('المسار المختار غير صحيح')
    }

    // ملف الأعمال: 3-5 روابط صالحة
    const isValidHttpUrl = (val: string) => {
      try {
        const u = new URL(val)
        return ['http:', 'https:'].includes(u.protocol)
      } catch {
        return false
      }
    }
    const portfolioList = (str(portfolioUrls) || '')
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (portfolioList.length < 3 || portfolioList.length > 5) {
      return validationFail('أضف من 3 إلى 5 روابط لأعمالك (كل رابط في سطر)')
    }
    if (!portfolioList.every(isValidHttpUrl)) {
      return validationFail('أحد روابط الأعمال غير صحيح — يجب أن يبدأ بـ http')
    }

    // سنوات الخبرة 0-50 وعدد الأعمال 0-100
    const years = Number(experienceYears)
    if (!Number.isInteger(years) || years < 0 || years > 50) {
      return validationFail('سنوات الخبرة يجب أن تكون رقماً بين 0 و50')
    }
    const samples = Number(samplesCount)
    if (!Number.isInteger(samples) || samples < 0 || samples > 100) {
      return validationFail('عدد الأعمال يجب أن يكون رقماً بين 0 و100')
    }

    if (agreeToTerms !== true) {
      return validationFail('يجب الموافقة على شروط البرنامج للمتابعة')
    }

    // تحقق اختياري لروابط التواصل
    const validateOptionalUrl = (val: string | undefined, fieldName: string) => {
      if (!val?.trim()) return null
      try {
        const u = new URL(val.trim())
        if (!['http:', 'https:'].includes(u.protocol)) throw new Error('invalid')
        return val.trim()
      } catch {
        throw new Error(`رابط ${fieldName} غير صحيح`)
      }
    }
    let cleanTwitter: string | null = null
    let cleanYoutube: string | null = null
    let cleanWebsite: string | null = null
    try {
      cleanTwitter = validateOptionalUrl(str(twitterUrl), 'تويتر')
      cleanYoutube = validateOptionalUrl(str(youtubeUrl), 'يوتيوب')
      cleanWebsite = validateOptionalUrl(str(websiteUrl), 'الموقع')
    } catch (e) {
      return validationFail((e as Error).message)
    }

    const created = await db.creatorRequest.create({
      data: {
        userId: user.id,
        experience: experienceS.trim().slice(0, 5000),
        preferredGames: str(preferredGames)?.trim().slice(0, 2000) || null,
        portfolioLinks: str(portfolioLinks)?.trim().slice(0, 5000) || null,
        reason: reasonS.trim(),
        twitterUrl: cleanTwitter,
        youtubeUrl: cleanYoutube,
        websiteUrl: cleanWebsite,
        track: cleanTrack,
        portfolioUrls: portfolioList.join('\n'),
        experienceYears: years,
        samplesCount: samples,
        agreeToTerms: true,
      },
    })

    // إشعار المشرفين
    try {
      const admins = await db.user.findMany({
        where: { role: { in: ['admin', 'manager', 'owner'] } },
        select: { id: true },
      })
      for (const admin of admins) {
        await db.notification.create({
          data: {
            userId: admin.id,
            actorId: user.id,
            type: 'admin_request',
            title: '🎨 طلب ترقية جديد لمُعَرِّب',
            message: `${user.username} قدم طلباً للانضمام إلى برنامج منشئ المحتوى`,
            data: { requestId: created.id, username: user.username },
          },
        })
      }
    } catch (e) {
      logger.error({ err: e }, '[creator-requests POST] admin notify failed')
    }

    return ok(created, { status: 201 })
  } catch (err) {
    const status = (err as { status?: number })?.status
    if (status === 401) return unauthorized('يجب تسجيل الدخول')
    if (status === 403) return forbidden('غير مصرح — هذه الصفحة للمشرفين فقط')
    logger.error({ err }, '[creator-requests POST] failed')
    return internalError('فشل إرسال الطلب')
  }
}

// GET /api/creator-requests — حالة طلب المستخدم الحالي
export async function GET() {
  try {
    const user = await resolveUserWithHeal()

    const latest = await db.creatorRequest.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
    })

    if (!latest) return ok(null)
    return ok(latest)
  } catch (err) {
    const status = (err as { status?: number })?.status
    if (status === 401) return unauthorized('يجب تسجيل الدخول')
    logger.error({ err }, '[creator-requests GET] failed')
    return internalError('فشل جلب حالة الطلب')
  }
}
