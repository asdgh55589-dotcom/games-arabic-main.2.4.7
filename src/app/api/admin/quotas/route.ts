import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { forbidden, internalError, ok, unauthorized, validationFail } from '@/lib/api-response'
import { authErrorStatus, requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { reportError } from '@/lib/error-reporting'
import { logger } from '@/lib/logger'
import { BUILTIN_QUOTAS, QUOTA_RANKS } from '@/lib/quota'

// Same coercion (Math.floor(Number(...))), bounds, and messages as the
// previous hand-rolled checks; field order preserves error precedence.
const quotaPolicySchema = z.object({
  rank: z.enum(QUOTA_RANKS, { message: 'الرتبة غير صالحة' }),
  uploadsPerDay: z
    .number()
    .transform((v) => Math.floor(v))
    .pipe(
      z
        .number()
        .int()
        .min(1, 'عدد الرفعات اليومي يجب أن يكون بين 1 و 100000')
        .max(100000, 'عدد الرفعات اليومي يجب أن يكون بين 1 و 100000'),
    ),
  maxFileBytes: z
    .number()
    .transform((v) => Math.floor(v))
    .pipe(
      z
        .number()
        .int()
        .min(1024 * 1024, 'الحد الأقصى لحجم الملف يجب أن يكون بين 1MB و 1TB')
        .max(1024 ** 4, 'الحد الأقصى لحجم الملف يجب أن يكون بين 1MB و 1TB'),
    ),
  totalBytes: z
    .number()
    .transform((v) => Math.floor(v))
    .pipe(
      z
        .number()
        .int()
        .min(1024 * 1024, 'المساحة الإجمالية يجب أن تكون بين 1MB و 1TB')
        .max(1024 ** 4, 'المساحة الإجمالية يجب أن تكون بين 1MB و 1TB'),
    ),
})

// GET /api/admin/quotas — rank policies with effective values (admin+ only)
export async function GET() {
  try {
    await requireAdmin()
  } catch (err) {
    const status = authErrorStatus(err)
    if (status === 401) return unauthorized('Unauthorized')
    return forbidden('Forbidden')
  }

  try {
    const policies = await db.quotaPolicy.findMany()
    const byRank = new Map(policies.map((p) => [p.rank, p]))
    const rows = QUOTA_RANKS.map((rank) => {
      const builtin = BUILTIN_QUOTAS[rank]
      const row = byRank.get(rank)
      return {
        rank,
        uploadsPerDay: row?.uploadsPerDay ?? builtin.uploadsPerDay,
        maxFileBytes: Number(row?.maxFileBytes ?? BigInt(builtin.maxFileBytes)),
        totalBytes: Number(row?.totalBytes ?? BigInt(builtin.totalBytes)),
        source: (row ? 'policy' : 'builtin') as 'policy' | 'builtin',
        updatedAt: row?.updatedAt ?? null,
      }
    })
    return ok({ policies: rows })
  } catch (error) {
    reportError(error, { route: 'GET /api/admin/quotas' })
    logger.error({ err: error, route: 'GET /api/admin/quotas' }, 'Failed to load quota policies')
    return internalError('فشل تحميل السياسات')
  }
}

// PUT /api/admin/quotas — upsert one rank policy (bytes as numbers)
export async function PUT(req: NextRequest) {
  try {
    await requireAdmin()
  } catch (err) {
    const status = authErrorStatus(err)
    if (status === 401) return unauthorized('Unauthorized')
    return forbidden('Forbidden')
  }

  try {
    const body = await req.json().catch(() => null)
    // Coerce numeric fields exactly as before (Number(...) then floor in
    // the schema); non-object bodies fail on the rank field first.
    const parsed = quotaPolicySchema.safeParse({
      rank: typeof body?.rank === 'string' ? body.rank : '',
      uploadsPerDay: Number(body?.uploadsPerDay),
      maxFileBytes: Number(body?.maxFileBytes),
      totalBytes: Number(body?.totalBytes),
    })
    if (!parsed.success) {
      return validationFail(parsed.error.issues[0]?.message ?? 'الرتبة غير صالحة')
    }
    const { rank, uploadsPerDay, maxFileBytes, totalBytes } = parsed.data

    const policy = await db.quotaPolicy.upsert({
      where: { rank },
      create: {
        rank,
        uploadsPerDay,
        maxFileBytes: BigInt(maxFileBytes),
        totalBytes: BigInt(totalBytes),
      },
      update: { uploadsPerDay, maxFileBytes: BigInt(maxFileBytes), totalBytes: BigInt(totalBytes) },
    })
    return ok({
      policy: {
        rank: policy.rank,
        uploadsPerDay: policy.uploadsPerDay,
        maxFileBytes: Number(policy.maxFileBytes),
        totalBytes: Number(policy.totalBytes),
        updatedAt: policy.updatedAt,
      },
    })
  } catch (error) {
    reportError(error, { route: 'PUT /api/admin/quotas' })
    logger.error({ err: error, route: 'PUT /api/admin/quotas' }, 'Failed to save quota policy')
    return internalError('فشل حفظ السياسة')
  }
}
