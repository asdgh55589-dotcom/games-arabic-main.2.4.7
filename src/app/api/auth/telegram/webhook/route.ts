import { timingSafeEqual } from 'node:crypto'
import type { NextRequest } from 'next/server'
import { internalError, ok, rateLimited } from '@/lib/api-response'
import { reportError } from '@/lib/error-reporting'
import { logger } from '@/lib/logger'
import { rateLimit } from '@/lib/rate-limit'
import { redisGet, redisSet, redisSetNX } from '@/lib/redis'

export async function POST(req: NextRequest) {
  try {
    // Verify Telegram webhook secret token
    const secretToken = req.headers.get('x-telegram-bot-api-secret-token')
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET
    if (!expectedSecret) {
      // Fail-closed: a missing secret means updates would be silently dropped.
      // Return 500 (not 200) so the misconfiguration is visible in Telegram's
      // getWebhookInfo (last_error_message) and in our error tracking.
      reportError(new Error('[telegram webhook] TELEGRAM_WEBHOOK_SECRET not configured'), {
        route: 'POST /api/auth/telegram/webhook',
      })
      return internalError('خدمة Telegram غير مهيأة حالياً')
    }
    const secretMatches =
      !!secretToken &&
      secretToken.length === expectedSecret.length &&
      timingSafeEqual(Buffer.from(secretToken), Buffer.from(expectedSecret))
    if (!secretMatches) {
      logger.warn('[telegram webhook] Invalid secret token')
      return ok({ ok: true }) // Return 200 to prevent Telegram from retrying
    }

    // Rate limit: 100 updates/min per IP (Telegram sends bursts; fail-open).
    // Checked AFTER secret verification so junk never consumes the budget.
    const rl = await rateLimit(req, { limit: 100, window: 60, keyPrefix: 'telegram:webhook' })
    if (!rl.success) {
      return rateLimited('تم تجاوز الحد المسموح. حاول مرة أخرى لاحقاً.', 60)
    }

    const body = await req.json()

    // Idempotency: dedup by update_id to prevent duplicate processing.
    const updateId = body?.update_id
    if (updateId != null) {
      const isNew = await redisSetNX(`tg:webhook:${updateId}`, 3600)
      if (!isNew) {
        return ok({ ok: true, deduped: true })
      }
    }

    const botToken = process.env.TELEGRAM_BOT_TOKEN
    if (!botToken || botToken === 'REPLACE_WITH_BOT_TOKEN') {
      reportError(new Error('[telegram webhook] TELEGRAM_BOT_TOKEN not configured'), {
        route: 'POST /api/auth/telegram/webhook',
      })
      return internalError('خدمة Telegram غير مهيأة حالياً')
    }

    const message = body.message || body.callback_query?.message
    if (!message) {
      return ok({ ok: true })
    }

    const user = message.from
    if (!user) {
      return ok({ ok: true })
    }

    const text = message.text || ''
    if (!text.startsWith('/start ')) {
      return ok({ ok: true })
    }

    const sessionToken = text.replace('/start ', '').trim()

    if (!sessionToken) {
      return ok({ ok: true })
    }

    const rawSession = await redisGet<any>(`telegram_session:${sessionToken}`)
    if (!rawSession) {
      await sendMessage(
        botToken,
        user.id,
        '❌ رابط تسجيل الدخول منتهي الصلاحية. يرجى المحاولة مرة أخرى من الموقع.',
      )
      return ok({ ok: true })
    }

    // redisGet يعيد object (بعد JSON.parse) في حالة memory fallback، أو string في حالة Upstash
    let session: any = rawSession
    if (typeof rawSession === 'string') {
      try {
        session = JSON.parse(rawSession)
      } catch {
        session = null
      }
    }
    if (!session || typeof session.expiresAt !== 'number') {
      await sendMessage(
        botToken,
        user.id,
        '❌ رابط تسجيل الدخول منتهي الصلاحية. يرجى المحاولة مرة أخرى من الموقع.',
      )
      return ok({ ok: true })
    }

    if (Date.now() > session.expiresAt) {
      await sendMessage(
        botToken,
        user.id,
        '❌ رابط تسجيل الدخول منتهي الصلاحية. يرجى المحاولة مرة أخرى من الموقع.',
      )
      return ok({ ok: true })
    }

    // محاولة جلب صورة المستخدم من Telegram (Task 8)
    let photoUrl: string | null = null
    try {
      const photosRes = await fetch(
        `https://api.telegram.org/bot${botToken}/getUserProfilePhotos?user_id=${user.id}&limit=1`,
      )
      const photosData = await photosRes.json().catch(() => null)
      if (photosData?.ok && photosData.result?.total_count > 0) {
        const fileId = photosData.result.photos[0][0]?.file_id
        if (fileId) {
          const fileRes = await fetch(
            `https://api.telegram.org/bot${botToken}/getFile?file_id=${fileId}`,
          )
          const fileData = await fileRes.json().catch(() => null)
          if (fileData?.ok && fileData.result?.file_path) {
            photoUrl = `https://api.telegram.org/file/bot${botToken}/${fileData.result.file_path}`
          }
        }
      }
    } catch (e) {
      logger.error('[Telegram webhook] failed to fetch photo:', e)
    }

    await redisSet(
      `telegram_session:${sessionToken}`,
      {
        used: true,
        expiresAt: session.expiresAt,
        userData: {
          telegramId: user.id,
          firstName: user.first_name,
          lastName: user.last_name || null,
          username: user.username || null,
          photoUrl,
        },
      },
      300,
    )

    const displayName = [user.first_name, user.last_name].filter(Boolean).join(' ')
    await sendMessage(
      botToken,
      user.id,
      `✅ تم تسجيل الدخول بنجاح!\n\nمرحباً ${displayName}، يمكنك الآن العودة إلى الموقع وستكون مسجّل الدخول تلقائياً.`,
    )

    return ok({ ok: true })
  } catch (err) {
    reportError(err, { route: 'POST /api/auth/telegram/webhook' })
    return ok({ ok: true })
  }
}

export async function GET() {
  return ok({ status: 'ok', message: 'Telegram webhook is active' })
}

// دالة مساعدة لإرسال رسائل Telegram
// 403 (blocked / never-started bot) is user-caused → warn only.
// Any other failure (400, 5xx, network) is a bot/config problem → Sentry.
async function sendMessage(botToken: string, chatId: number, text: string): Promise<void> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
      }),
    })
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean
      description?: string
      error_code?: number
    } | null
    if (data && data.ok === false) {
      const blocked = data.error_code === 403
      const err = new Error(`[telegram sendMessage] failed: ${data.description || 'unknown'}`)
      if (blocked) {
        logger.warn('[telegram sendMessage] user blocked bot or never started it', {
          chatId,
          error_code: data.error_code,
        })
      } else {
        reportError(err, { route: 'POST /api/auth/telegram/webhook', action: 'sendMessage' })
      }
    }
  } catch (err) {
    reportError(err, { route: 'POST /api/auth/telegram/webhook', action: 'sendMessage' })
  }
}
