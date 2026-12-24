import type { NextRequest } from 'next/server'
import {
  fail,
  forbidden,
  internalError,
  ok,
  rateLimited,
  unauthorized,
  validationFail,
} from '@/lib/api-response'
import { getOptionalSession } from '@/lib/auth'
import * as cloudinaryLib from '@/lib/cloudinary'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { handlePrismaError } from '@/lib/prisma-errors'
import { rateLimit } from '@/lib/rate-limit'
import { readBoundedFormData } from '@/lib/upload-limits'
import {
  UPLOAD_HEAD_BYTES,
  validateUploadContent,
  validateUploadMeta,
} from '@/lib/upload-validation'

type CloudinarySA1 = {
  uploadToCloudinary: (
    buffer: Buffer,
    opts: { folder: string; transform?: string; publicId?: string },
  ) => Promise<{ url: string; publicId: string }>
  deleteFromCloudinary: (publicId: string) => Promise<{ ok: boolean }>
  isCloudinaryEnabled: () => boolean
  checkAvatarQuota: (userId: string, bytes: number) => Promise<{ ok: boolean; reasonAr?: string }>
}

const { uploadToCloudinary, deleteFromCloudinary, isCloudinaryEnabled, checkAvatarQuota } =
  cloudinaryLib as unknown as CloudinarySA1

interface RouteParams {
  params: Promise<{ username: string }>
}

// POST /api/users/[username]/banner — رفع صورة بانر
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const neonUser = await getOptionalSession()
    if (!neonUser) {
      return unauthorized()
    }

    const { username } = await params
    if (neonUser.username.toLowerCase() !== username.toLowerCase()) {
      return forbidden()
    }

    if (!isCloudinaryEnabled()) {
      return fail('SERVICE_UNAVAILABLE', 'خدمة الصور غير مفعّلة حالياً', 503)
    }

    // Rate limit على رفع الملفات
    const rl = await rateLimit(req, {
      limit: 5,
      window: 300,
      keyPrefix: `upload:banner:${neonUser.id}`,
    })
    if (!rl.success) {
      return rateLimited()
    }

    const bounded = await readBoundedFormData(req, 60 * 1024 * 1024)
    if (!bounded.ok) {
      return fail('PAYLOAD_TOO_LARGE', 'حجم الطلب كبير جداً', 413)
    }

    const formData = bounded.formData
    const file = formData.get('file') as File | null
    if (!file) {
      return validationFail({ file: 'No file' })
    }

    // حظر SVG
    const ext = file.name.split('.').pop()?.toLowerCase()
    if (ext === 'svg' || file.type === 'image/svg+xml') {
      return validationFail({ file: 'ملفات SVG غير مسموحة' })
    }

    // فحص الحجم (P2: unified 60MB — matches client)
    if (file.size > 60 * 1024 * 1024) {
      return validationFail({ file: 'حجم الصورة كبير جداً — الحد الأقصى 60MB (60 ميجابايت)' })
    }

    // Shared magic-byte validation (upload-validation): declared type,
    // extension and file signature must all agree on an image format.
    const meta = validateUploadMeta(file.type, file.name)
    if (!meta.ok || meta.rule.kind !== 'image') {
      return validationFail({ file: 'نوع الملف غير مسموح' })
    }
    const head = Buffer.from(await file.slice(0, UPLOAD_HEAD_BYTES).arrayBuffer())
    if (!validateUploadContent(head, meta.rule)) {
      return validationFail({ file: 'نوع الملف غير مسموح' })
    }

    const arrayBuffer = await file.arrayBuffer()

    // حصة صور الحساب (creators: quota engine, others: 50MB lifetime)
    const quota = await checkAvatarQuota(neonUser.id, file.size)
    if (!quota.ok) {
      return validationFail({ file: quota.reasonAr ?? 'تجاوزت حد الرفع المسموح' })
    }

    const buffer = Buffer.from(arrayBuffer)

    // حذف البانر القديم قبل الرفع (best-effort — لا يحجب الرفع عند الفشل)
    // P3: verify result + log the publicId when remote delete fails.
    try {
      const existing = await db.user.findUnique({
        where: { id: neonUser.id },
        select: { bannerPublicId: true },
      })
      if (existing?.bannerPublicId) {
        const result = await deleteFromCloudinary(existing.bannerPublicId).catch(() => null)
        if (!result?.ok) {
          logger.warn('[banner upload] old asset cleanup unverified', {
            publicId: existing.bannerPublicId,
          })
        }
      }
    } catch {
      logger.warn('[banner upload] old asset cleanup failed')
    }

    let uploaded: { url: string; publicId: string }
    try {
      uploaded = await uploadToCloudinary(buffer, {
        folder: 'games-arabic/banners',
        transform: 'w_1500,h_500,c_fill,q_auto,f_webp',
      })
    } catch (err) {
      logger.error('[banner upload] failed:', err)
      return internalError('Failed')
    }

    await db.user.update({
      where: { id: neonUser.id },
      data: { bannerUrl: uploaded.url, bannerPublicId: uploaded.publicId },
    })

    return ok({ url: uploaded.url, publicId: uploaded.publicId })
  } catch (err) {
    logger.error('[banner upload] failed:', err)
    const { message, status, code } = handlePrismaError(err)
    return fail(code, message, status)
  }
}

// DELETE /api/users/[username]/banner — حذف صورة البانر
export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  try {
    const neonUser = await getOptionalSession()
    if (!neonUser) {
      return unauthorized()
    }

    const { username } = await params
    if (neonUser.username.toLowerCase() !== username.toLowerCase()) {
      return forbidden()
    }

    try {
      const existing = await db.user.findUnique({
        where: { id: neonUser.id },
        select: { bannerPublicId: true },
      })
      if (existing?.bannerPublicId) {
        await deleteFromCloudinary(existing.bannerPublicId).catch(() => {})
      }
    } catch {
      logger.warn('[banner delete] old asset cleanup failed')
    }

    try {
      await db.user.update({
        where: { id: neonUser.id },
        data: { bannerUrl: null, bannerPublicId: null },
      })
    } catch {
      logger.warn('[banner delete] db clear failed')
    }

    return ok({ message: 'تم حذف صورة البانر' })
  } catch (err) {
    logger.error('[banner delete] failed:', err)
    return ok({ message: 'تم حذف صورة البانر' })
  }
}
