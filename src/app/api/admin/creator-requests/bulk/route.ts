import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { forbidden, internalError, ok, unauthorized, validationFail } from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth'
import { approveCreatorRequest, rejectCreatorRequest } from '@/lib/creator-requests'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'

// POST /api/admin/creator-requests/bulk — قبول/رفض جماعي (admin/manager/owner فقط)
// Body: { action: 'approve' | 'reject', ids: string[], rejectReason?: string }
// يتجاوز الطلبات غير المعلقة مع تقرير per-item بدل فشل الدفعة كاملة.
export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin()
    const body = await req.json().catch(() => ({}))
    const raw = body as { action?: unknown }
    if (!raw.action || !['approve', 'reject'].includes(raw.action as string)) {
      return validationFail('إجراء غير صالح')
    }
    const parsed = z
      .looseObject({
        action: z.enum(['approve', 'reject']),
        ids: z.array(z.string().min(1).max(100)).min(1).max(50),
        rejectReason: z.string().max(1000).optional(),
        approveNote: z.string().max(1000).optional(),
      })
      .safeParse(body)
    if (!parsed.success) {
      return validationFail('اختر من 1 إلى 50 طلباً')
    }
    const { action, ids, rejectReason, approveNote } = parsed.data
    if (action === 'reject' && !rejectReason?.trim()) {
      return validationFail('يجب كتابة سبب الرفض للرفض الجماعي')
    }

    const uniqueIds = [...new Set(ids)]
    const results: Array<{ id: string; ok: boolean; error?: string }> = []

    for (const id of uniqueIds) {
      const request = await db.creatorRequest.findUnique({ where: { id } })
      if (!request) {
        results.push({ id, ok: false, error: 'غير موجود' })
        continue
      }
      if (request.status !== 'pending') {
        results.push({ id, ok: false, error: 'تمت معالجته بالفعل' })
        continue
      }
      try {
        if (action === 'approve') {
          await approveCreatorRequest(request, admin.id, { approveNote })
        } else {
          await rejectCreatorRequest(request, admin.id, rejectReason!.trim())
        }
        results.push({ id, ok: true })
      } catch (e) {
        logger.error({ err: e, id }, '[admin/creator-requests bulk] failed')
        results.push({ id, ok: false, error: 'خطأ داخلي' })
      }
    }

    const succeeded = results.filter((r) => r.ok).length
    return ok({ succeeded, failed: results.length - succeeded, results })
  } catch (err) {
    const status = (err as { status?: number })?.status
    if (status === 401) return unauthorized('يجب تسجيل الدخول')
    if (status === 403) return forbidden('ليس لديك صلاحية')
    logger.error('[admin/creator-requests bulk] failed:', err)
    return internalError('فشل العملية الجماعية')
  }
}
