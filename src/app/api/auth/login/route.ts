import bcrypt from 'bcryptjs'
import { type NextRequest, NextResponse } from 'next/server'
import {
  accountLocked,
  fail,
  forbidden,
  ok,
  rateLimited,
  unauthorized,
  validationFail,
} from '@/lib/api-response'
import { logAction } from '@/lib/audit'
import {
  createSupabaseAuthUser,
  getBanStatus,
  hashPassword,
  setRoleCookie,
  type UserRole,
} from '@/lib/auth'
import { db } from '@/lib/db'
import { reportError } from '@/lib/error-reporting'
import { isIpBannedInDb } from '@/lib/ip-ban'
import { logger } from '@/lib/logger'
import {
  ACCOUNT_LOCKED_MESSAGE,
  clearLoginFailures,
  failureKey,
  getLockoutRemainingSeconds,
  getLoginFailures,
  LOCKOUT_THRESHOLD,
  LOGIN_GENERIC_ERROR,
  loginDelayFor,
  recordLoginFailure,
  sleep,
  specificErrorAllowed,
} from '@/lib/login-defense'
import { handlePrismaError } from '@/lib/prisma-errors'
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit'
import { LoginSchema } from '@/lib/schemas'
import { hashSecurityKey, isSecurityKeyExpired, verifySecurityKey } from '@/lib/security-key'
import { createClient } from '@/lib/supabase/server'

function requireOwnerEnv() {
  const username = process.env.OWNER_USERNAME
  const email = process.env.OWNER_EMAIL
  const password = process.env.OWNER_PASSWORD
  const securityKey = process.env.OWNER_SECURITY_KEY
  if (!username || !email || !password) {
    throw new Error('OWNER_USERNAME, OWNER_EMAIL, OWNER_PASSWORD must be set — configure env vars')
  }
  if (!securityKey) {
    throw new Error('OWNER_SECURITY_KEY must be set — no insecure default allowed')
  }
  return { username, email, password, securityKey }
}

// كاش لمنع ensureOwnerExists من الاستدعاء المتكرر في نفس البروسيس
let ownerEnsured = false

/** ضمان وجود حساب الـ owner في قاعدة البيانات و Supabase Auth */
async function ensureOwnerExists() {
  if (ownerEnsured) return

  const existing = await db.user.findFirst({ where: { role: 'owner' } })
  if (existing) {
    try {
      const { username, email, password, securityKey } = requireOwnerEnv()
      // لو المالك الحالي مختلف عن المطلوب (GADMIx → L0L0Y8) — خفّض القديم إلى عضو
      if (existing.username !== username) {
        await db.user.update({
          where: { id: existing.id },
          data: { role: 'member' },
        })
        // إنشاء المالك الجديد لو غير موجود
        const alreadyExists = await db.user.findUnique({ where: { username } })
        if (!alreadyExists) {
          const hash = await hashPassword(password)
          const secHash = await hashSecurityKey(securityKey)
          const newOwner = await db.user.create({
            data: {
              username,
              email,
              password: hash,
              securityKey: secHash,
              securityKeyExpiresAt: null,
              securityKeyChangedAt: new Date(),
              role: 'owner',
              bio: 'مالك و مؤسس منصة ألعاب بالعربي',
              onboardingCompleted: true,
            },
          })
          const supabaseId = await createSupabaseAuthUser(email, password, username).catch(
            () => null,
          )
          if (supabaseId) {
            await db.user.update({ where: { id: newOwner.id }, data: { supabaseId } })
          }
        }
        ownerEnsured = true
        return
      }
      // نفس اسم المستخدم — حدّث البيانات لو تغيّرت
      const needsUpdate = existing.email !== email || !existing.securityKey
      if (needsUpdate) {
        const hash = await hashPassword(password)
        const secHash = await hashSecurityKey(securityKey)
        await db.user.update({
          where: { id: existing.id },
          data: {
            email,
            password: hash,
            securityKey: secHash,
            securityKeyExpiresAt: null,
            securityKeyChangedAt: new Date(),
          },
        })
        await createSupabaseAuthUser(email, password, username).catch(() => null)
      }
    } catch (err) {
      // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort owner provisioning, continues regardless
      logger.warn({ err, context: 'auth-login-ensureOwner' }, 'ensureOwnerExists failed')
    }
    ownerEnsured = true
    return
  }

  const { username, email, password, securityKey } = requireOwnerEnv()

  // إنشاء الـ owner في قاعدة البيانات مع مفتاح الأمان
  const hash = await hashPassword(password)
  const secHash = await hashSecurityKey(securityKey)
  const owner = await db.user.create({
    data: {
      username,
      email,
      password: hash,
      securityKey: secHash,
      securityKeyExpiresAt: null,
      securityKeyChangedAt: new Date(),
      role: 'owner',
      bio: 'مالك و مؤسس منصة ألعاب بالعربي',
    },
  })

  // محاولة إنشاء الـ owner في Supabase Auth
  const supabaseId = await createSupabaseAuthUser(email, password, username)
  if (supabaseId) {
    await db.user.update({
      where: { id: owner.id },
      data: { supabaseId },
    })
  }

  ownerEnsured = true
}

// POST /api/auth/login — تسجيل الدخول باستخدام Supabase Auth
export async function POST(req: NextRequest) {
  try {
    await ensureOwnerExists()

    const body = await req.json().catch(() => ({}))
    const parsed = LoginSchema.safeParse(body)
    if (!parsed.success) {
      return validationFail(parsed.error.flatten())
    }

    const { username, email, password, securityKey } = parsed.data

    const rl = await rateLimit(req, { limit: 5, window: 60, keyPrefix: 'auth:login' })
    if (!rl.success) {
      return rateLimited()
    }

    const loginIp =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'unknown'

    // Authoritative check (cache may be cold): a permanent ban must survive
    // the Edge cache TTL and Redis outages.
    if (await isIpBannedInDb(loginIp)) {
      return fail('IP_BANNED', 'تم حظر عنوان IP الخاص بك', 403)
    }

    // Audit D.2: anti-enumeration — every credential failure below returns
    // the SAME 401 message after a progressive per-IP+username delay.
    // Phase 4A: 10 failures in 15 minutes hard-lock the composite key for
    // 15 minutes (429 ACCOUNT_LOCKED + Retry-After).
    const fkey = failureKey(loginIp, typeof body?.username === 'string' ? body.username : '')

    const lockedSeconds = await getLockoutRemainingSeconds(fkey)
    if (lockedSeconds > 0) {
      return accountLocked(ACCOUNT_LOCKED_MESSAGE, lockedSeconds)
    }

    const maybeLogLockout = async (fails: number) => {
      // Log ONLY the activation (once per lockout — never per blocked hit,
      // so attackers can't spam the audit table).
      if (fails === LOCKOUT_THRESHOLD) {
        try {
          await logAction({
            username: typeof body?.username === 'string' ? body.username : 'unknown',
            action: 'account_locked',
            entity: 'user',
            details: JSON.stringify({ reason: 'repeated_login_failures' }),
            request: req,
          })
        } catch {
          // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort audit logging
        }
      }
    }

    const failClosed = async () => {
      const fails = await recordLoginFailure(fkey)
      await maybeLogLockout(fails)
      await sleep(loginDelayFor(fails) * 1000)
      return fail('INVALID_CREDENTIALS', LOGIN_GENERIC_ERROR, 401)
    }

    // S3 compromise: attempts 1–2 on this IP+identifier key return a SPECIFIC
    // {code,field,message} (no delay — legitimate typo recovery); attempt 3+
    // falls back to the generic 401 after the progressive delay above.
    // `priorFails` is read BEFORE recording so the 1st/2nd failures are specific.
    const priorFails = await getLoginFailures(fkey).catch(() => 0)
    const failSpecific = async (code: string, field: string, message: string) => {
      if (!specificErrorAllowed(priorFails)) return failClosed()
      const fails = await recordLoginFailure(fkey)
      await maybeLogLockout(fails)
      return fail(code, message, 401, { field } as never)
    }

    // 1. البحث عن المستخدم بواسطة اسم المستخدم أولاً (لرسائل دقيقة)
    const userByUsername = await db.user.findUnique({
      where: { username },
    })

    if (!userByUsername || !userByUsername.password) {
      return failSpecific('UNKNOWN_USER', 'username', 'اسم المستخدم غير موجود')
    }

    // 2. التحقق من تطابق البريد (حساسية حالة الأحرف غير مهمة)
    if (userByUsername.email.toLowerCase() !== email.toLowerCase()) {
      return failSpecific('EMAIL_MISMATCH', 'email', 'البريد الإلكتروني لا يطابق هذا المستخدم')
    }

    const neonUser = userByUsername

    // 3. التحقق من كلمة المرور
    const passwordValid = await bcrypt.compare(password, neonUser.password!)
    if (!passwordValid) {
      return failSpecific('WRONG_PASSWORD', 'password', 'كلمة المرور غير صحيحة')
    }

    // 4. التحقق من وجود مفتاح الأمان
    if (!neonUser.securityKey) {
      return failSpecific('MISSING_SECURITY_KEY', 'securityKey', 'لا يوجد مفتاح أمان لهذا الحساب')
    }

    // 5. التحقق من مفتاح الأمان
    const keyValid = await verifySecurityKey(securityKey, neonUser.securityKey)
    if (!keyValid) {
      return failSpecific('WRONG_SECURITY_KEY', 'securityKey', 'مفتاح الأمان غير صحيح')
    }

    // 6. فحص انتهاء صلاحية المفتاح
    if (isSecurityKeyExpired(neonUser.securityKeyExpiresAt as Date | null)) {
      return failSpecific('SECURITY_KEY_EXPIRED', 'securityKey', 'انتهت صلاحية مفتاح الأمان')
    }

    // فحص الحظر قبل أي محاولة دخول
    const ban = getBanStatus(neonUser)
    if (ban.banned) {
      const msg =
        ban.type === 'perm'
          ? 'تم حظر حسابك نهائياً.'
          : `تم حظر حسابك مؤقتاً. ينتهي الحظر بتاريخ ${neonUser.bannedUntil!.toLocaleDateString('ar-EG-u-nu-latn')}`
      return forbidden(msg)
    }

    // فحص الصلاحية BEFORE تسجيل الدخول — مش مسموح لـ member الدخول
    if (neonUser.role === 'member') {
      return forbidden('هذا الحساب عضو وليس مشرفاً — سجّل الدخول بحساب مشرف أو أعلى')
    }

    // تسجيل الدخول عبر Supabase Auth
    const supabase = await createClient()
    let { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email: neonUser.email,
      password,
    })

    // لو فشل → نحاول إنشاء المستخدم في Supabase Auth ثم نعيد المحاولة
    if (authError || !authData.user) {
      logger.error({ userId: neonUser.id }, '[auth/login] Supabase Auth login failed')

      const supabaseId = await createSupabaseAuthUser(neonUser.email, password, neonUser.username)
      if (!supabaseId) {
        return unauthorized('تعذّر تجهيز حساب الدخول — حاول مجدداً لاحقاً')
      }

      // ربط الحساب في Neon DB
      await db.user.update({
        where: { id: neonUser.id },
        data: { supabaseId },
      })

      // إعادة محاولة تسجيل الدخول
      const retry = await supabase.auth.signInWithPassword({
        email: neonUser.email,
        password,
      })
      authData = retry.data
      authError = retry.error

      if (authError || !authData.user) {
        return unauthorized('تعذّر إنشاء جلسة الدخول — تحقق من الاتصال وحاول مجدداً')
      }
    }

    // ربط supabaseId لو مش موجود في Neon DB
    if (authData.user && !neonUser.supabaseId) {
      await db.user.update({
        where: { id: neonUser.id },
        data: { supabaseId: authData.user.id },
      })
    }

    // فحص MFA — إذا كان مفعلاً، لا نضع الكوكيز الآن بل نطلب رمز MFA
    const freshUser = await db.user.findUnique({
      where: { id: neonUser.id },
      select: { totpEnabled: true, totpSecret: true, recoveryCodesUsed: true },
    })

    if (freshUser?.totpEnabled && freshUser.totpSecret) {
      const { generateMFAToken } = await import('@/lib/mfa-token')
      const mfaToken = await generateMFAToken(neonUser.id)
      const remainingCodes = freshUser.recoveryCodesUsed
        ? 10 - (freshUser.recoveryCodesUsed as number[]).length
        : 10
      return ok({
        mfaRequired: true,
        mfaToken,
        recoveryCodesCount: remainingCodes,
      })
    }

    // إنشاء role cookie مع tokenVersion (لا MFA)
    await setRoleCookie(
      neonUser.id,
      neonUser.role as UserRole,
      neonUser.tokenVersion,
      false,
      neonUser.onboardingCompleted,
    )
    await clearLoginFailures(fkey)

    // تتبع تسجيل الدخول
    await db.user.update({
      where: { id: neonUser.id },
      data: { lastLoginAt: new Date(), loginCount: { increment: 1 } },
    })

    await logAction({
      userId: neonUser.id,
      username: neonUser.username,
      action: 'login',
      entity: 'user',
      entityId: neonUser.id,
      request: req,
    })

    // Telegram-first: new-device alert for linked users (no-op otherwise).
    {
      const { maybeSendLoginAlert } = await import('@/lib/notification-router')
      const ua = req.headers.get('user-agent') || null
      void maybeSendLoginAlert(neonUser.id, { ip: loginIp, userAgent: ua })
    }

    return ok({
      user: {
        id: neonUser.id,
        username: neonUser.username,
        email: neonUser.email,
        role: neonUser.role,
        avatarUrl: neonUser.avatarUrl,
      },
    })
  } catch (err) {
    logger.error({ err }, '[auth/login] failed')
    reportError(err, { route: 'POST /api/auth/login' })
    const { message, status, code } = handlePrismaError(err, {
      alreadyReported: true, // this catch already called reportError for 'POST /api/auth/login'
    })
    return fail(code, message, status)
  }
}
