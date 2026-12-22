import type { Prisma } from '@prisma/client'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireModerator } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'

export async function GET(request: Request) {
  try {
    await requireModerator()
    const { searchParams } = new URL(request.url)
    const userId = searchParams.get('userId') || 'admin'

    const searches = await db.savedSearch.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })

    return NextResponse.json(searches)
  } catch (error) {
    logger.error('[saved-searches GET]', error)
    return NextResponse.json({ error: 'خطأ في الخادم' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    await requireModerator()
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(200),
        query: z.string().trim().min(1).max(500),
        filters: z.record(z.string(), z.unknown()).optional(),
        userId: z.string().trim().min(1).max(128).optional(),
      })
      .safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: 'الاسم والاستعلام مطلوبان' }, { status: 400 })
    }
    const { name, query, filters, userId } = parsed.data

    const search = await db.savedSearch.create({
      data: {
        userId: userId || 'admin',
        name,
        query,
        filters: (filters || {}) as Prisma.InputJsonValue,
      },
    })

    return NextResponse.json(search, { status: 201 })
  } catch (error) {
    logger.error('[saved-searches POST]', error)
    return NextResponse.json({ error: 'خطأ في الخادم' }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    await requireModerator()
    const { searchParams } = new URL(request.url)
    const id = searchParams.get('id')

    if (!id) {
      return NextResponse.json({ error: 'المعرف مطلوب' }, { status: 400 })
    }

    await db.savedSearch.delete({ where: { id } })
    return NextResponse.json({ success: true })
  } catch (error) {
    logger.error('[saved-searches DELETE]', error)
    return NextResponse.json({ error: 'خطأ في الخادم' }, { status: 500 })
  }
}
