import type { NextRequest } from 'next/server'
import { fail, internalError, ok } from '@/lib/api-response'
import { requireAdmin } from '@/lib/auth'
import { db } from '@/lib/db'
import { specialRoleCreateSchema } from './schema'

export async function GET() {
  try {
    await requireAdmin()
    const roles = await db.specialRole.findMany({ take: 100, orderBy: { name: 'asc' } })
    return ok({ roles })
  } catch (err) {
    return internalError('خطأ في الخادم')
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireAdmin()
    const parsed = specialRoleCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    const body = parsed.data
    const role = await db.specialRole.create({
      data: {
        key: body.key,
        name: body.name,
        nameEn: body.nameEn,
        icon: body.icon || 'Star',
        color: body.color || '#6b7280',
        description: body.description || '',
      },
    })
    return ok({ role })
  } catch (err) {
    return internalError('خطأ في الخادم')
  }
}
