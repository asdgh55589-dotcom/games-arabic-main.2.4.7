import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { fail, internalError, notFound, ok } from '@/lib/api-response'
import { requireModerator } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { formatPost, getDefaultTemplate, validatePostLength } from '@/lib/telegram-templates'

const generatePostSchema = z
  .object({
    templateId: z.string().trim().min(1).max(100).optional(),
    customOverrides: z
      .record(z.string().max(100), z.string().max(5000))
      .optional()
      .refine((v) => !v || Object.keys(v).length <= 50),
  })
  .strict()

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireModerator()
    const { id } = await params
    const parsed = generatePostSchema.safeParse(await req.json().catch(() => ({})))
    if (!parsed.success) return fail('VALIDATION_ERROR', 'بيانات غير صالحة', 422)
    const { customOverrides } = parsed.data

    const mod = await db.mod.findUnique({
      where: { id },
      include: {
        game: { select: { name: true, platform: true } },
        teamRelation: { select: { name: true } },
        files: {
          select: {
            links: { select: { url: true }, take: 1 },
          },
          take: 1,
        },
      },
    })

    if (!mod) {
      return notFound('التعريب غير موجود')
    }

    const downloadUrl = mod.files[0]?.links[0]?.url || ''

    const { content, variables } = formatPost(
      {
        name: mod.headline || mod.name,
        arabicTitle: mod.arabicTitle || undefined,
        version: mod.version,
        description: mod.description || undefined,
        summary: mod.summary || undefined,
        fileSize: mod.fileSize || undefined,
        game: mod.game,
        teamRelation: mod.teamRelation,
        files: [{ downloadUrl }],
      },
      getDefaultTemplate(),
      customOverrides,
    )

    const validation = validatePostLength(content)

    return ok({
      post: content,
      variables,
      validation,
      modId: mod.id,
      modName: mod.name,
    })
  } catch (err) {
    logger.error('[admin/mods/generate-post] failed:', err)
    return internalError('فشل في توليد المنشور')
  }
}
