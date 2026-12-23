import type { NextRequest } from 'next/server'
import { z } from 'zod'
import {
  conflict,
  forbidden,
  internalError,
  notFound,
  ok,
  unauthorized,
  validationFail,
} from '@/lib/api-response'
import { getOptionalSession } from '@/lib/auth'
import { db } from '@/lib/db'
import { logger } from '@/lib/logger'
import { withReadObserveHeaders } from '@/lib/read-observe'
import { sanitizeUrl } from '@/lib/sanitize'
import { UsernameSchema } from '@/lib/schemas'

interface RouteParams {
  params: Promise<{ username: string }>
}

// GET /api/users/[username]/profile — بيانات الملف الشخصي
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { username } = await params
    const viewer = await getOptionalSession()

    const user = await db.user.findFirst({
      where: { username: { equals: username, mode: 'insensitive' } },
      select: {
        id: true,
        username: true,
        displayName: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
        bannerUrl: true,
        bio: true,
        websiteUrl: true,
        twitterUrl: true,
        instagramUrl: true,
        tiktokUrl: true,
        youtubeUrl: true,
        githubUrl: true,
        accentColor: true,
        profileVisibility: true,
        hideJoinDate: true,
        role: true,
        joinedAt: true,
        lastLoginAt: true,
        tier: true,
        specialRoles: true,
        qualityScore: true,
        _count: {
          select: {
            mods: true,
            comments: true,
            endorsements: true,
          },
        },
      },
    })

    if (!user) {
      return notFound()
    }

    const isOwner = viewer?.id === user.id

    if (!isOwner && user.profileVisibility === 'nobody') {
      return forbidden('Profile is private')
    }

    if (!isOwner && user.profileVisibility === 'followers') {
      if (!viewer) {
        return forbidden('Followers only')
      }

      const follow = await db.follow.findFirst({
        where: {
          followerId: viewer.id,
          followingId: user.id,
        },
        select: { id: true },
      })

      if (!follow) {
        return forbidden('Followers only')
      }
    }

    // حساب الإحصائيات
    const mods = await db.mod.findMany({
      where: { authorId: user.id },
      select: { downloads: true, endorsements: true, views: true },
    })

    const totalDownloads = mods.reduce((s, m) => s + m.downloads, 0)
    const totalEndorsements = mods.reduce((s, m) => s + m.endorsements, 0)
    const totalViews = mods.reduce((s, m) => s + m.views, 0)

    // هل المستخدم معرب؟ أي شخص نشر تعريب أو لديه دور إداري
    const isTranslator = user._count.mods > 0 || ['owner', 'admin', 'moderator'].includes(user.role)

    // تاريخ أول تعريب
    let firstModDate: string | null = null
    if (isTranslator) {
      const firstMod = await db.mod.findFirst({
        where: { authorId: user.id },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      })
      firstModDate = firstMod?.createdAt.toISOString() || null
    }

    // عدد المتابعين والمتابَعين
    const [followersCount, followingCount] = await Promise.all([
      db.follow.count({ where: { followingId: user.id } }),
      db.follow.count({ where: { followerId: user.id } }),
    ])

    // حالة الاتصال — 15 دقيقة
    const now = new Date()
    const onlineStatus =
      user.lastLoginAt && now.getTime() - user.lastLoginAt.getTime() < 15 * 60 * 1000
        ? 'online'
        : 'offline'

    // نظام XP
    const xpPoints = totalDownloads + totalEndorsements
    const xpLevels = [
      { name: 'مبتدئ', nameEn: 'Beginner', max: 100 },
      { name: 'متعلم', nameEn: 'Learner', max: 300 },
      { name: 'ماهر', nameEn: 'Skilled', max: 600 },
      { name: 'محترف', nameEn: 'Professional', max: 1000 },
      { name: 'خبير', nameEn: 'Expert', max: Infinity },
    ]
    const levelIndex = xpLevels.findIndex((l) => xpPoints <= l.max)
    const xpLevel = {
      level: levelIndex + 1,
      name: xpLevels[levelIndex].name,
      nameEn: xpLevels[levelIndex].nameEn,
      points: xpPoints,
    }
    const prevMax = levelIndex > 0 ? xpLevels[levelIndex - 1].max : 0
    const currMax = xpLevels[levelIndex].max
    const xpProgress =
      currMax === Infinity ? 100 : Math.round(((xpPoints - prevMax) / (currMax - prevMax)) * 100)

    return withReadObserveHeaders(
      req,
      ok(
        {
          profile: {
            ...user,
            stats: {
              mods: user._count.mods,
              totalDownloads,
              totalEndorsements,
              totalViews,
              followersCount,
              followingCount,
            },
            onlineStatus,
            xp: { ...xpLevel, progress: xpProgress },
            isTranslator,
            firstModDate,
            rating: user.qualityScore,
          },
        },
        {
          headers: { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' },
        },
      ),
    )
  } catch (err) {
    logger.error({ err }, '[profile GET] failed')
    return internalError('Failed')
  }
}

function isSafeProfileImageUrl(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  // Relative image paths stay valid; protocol-relative URLs do not (they are
  // absolute URLs to another origin, matching sanitizeUrl's rule).
  if (/^[/\\]{2}/.test(trimmed)) return false
  if (/^(\/|\.\/|\.\.\/)/.test(trimmed)) return true
  try {
    const url = new URL(trimmed)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

const ProfileImageUrlSchema = z
  .string()
  .max(2048)
  .refine(isSafeProfileImageUrl, { message: 'Invalid profile image URL' })
  .nullable()
  .optional()

const ProfileSocialUrlSchema = z.string().max(2048).nullable().optional()

// Batch 8: PUT كان يقرأ body بلا schema — أنواع خاطئة تصل إلى Prisma أو
// ترمي 500، وhideJoinDate="false" يتحول بـBoolean() إلى true، وروابط
// avatar/banner تُحفظ كما هي بلا حد. الحدود هنا تطابق عميل الإعدادات
// الحالي (username 3-30، bio 500) مع إبقاء null/empty semantics كما هي.
const ProfilePutSchema = z.object({
  username: z
    .union([UsernameSchema, z.literal('')])
    .nullable()
    .optional(),
  displayName: z.string().max(100).nullable().optional(),
  firstName: z.string().max(100).nullable().optional(),
  lastName: z.string().max(100).nullable().optional(),
  bio: z.string().max(500).nullable().optional(),
  websiteUrl: ProfileSocialUrlSchema,
  twitterUrl: ProfileSocialUrlSchema,
  instagramUrl: ProfileSocialUrlSchema,
  tiktokUrl: ProfileSocialUrlSchema,
  youtubeUrl: ProfileSocialUrlSchema,
  githubUrl: ProfileSocialUrlSchema,
  accentColor: z
    .string()
    .trim()
    .regex(/^(#([0-9A-F]{3}){1,2})?$/i, { message: 'Invalid accent color' })
    .nullable()
    .optional(),
  avatarUrl: ProfileImageUrlSchema,
  bannerUrl: ProfileImageUrlSchema,
  profileVisibility: z
    .enum(['everyone', 'followers', 'nobody'], { message: 'Invalid profile visibility' })
    .optional(),
  hideJoinDate: z.boolean().optional(),
})

// PUT /api/users/[username]/profile — تعديل الملف الشخصي
export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    const { username } = await params
    const neonUser = await getOptionalSession()
    if (!neonUser) {
      return unauthorized()
    }

    // فقط صاحب الملف يمكنه التعديل — مقارنة غير حساسة لحالة الأحرف
    if (neonUser.username.toLowerCase() !== username.toLowerCase()) {
      return forbidden()
    }

    const parsed = ProfilePutSchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) {
      return validationFail(parsed.error.issues[0]?.message, parsed.error.flatten())
    }
    const body = parsed.data
    logger.info({ username, fields: Object.keys(body) }, '[API] Profile PUT')

    const updateData: Record<string, string | null | boolean> = {}

    // Handle username change separately — فحص غير حساس لحالة الأحرف
    if (body.username && body.username.toLowerCase() !== neonUser.username.toLowerCase()) {
      const existingUser = await db.user.findFirst({
        where: { username: { equals: body.username, mode: 'insensitive' } },
      })
      if (existingUser) {
        return conflict('Username already taken')
      }
      updateData.username = body.username
    }

    // الحقول القابلة لـnull تُحفظ كما أُرسلت (بما فيها '' للأسماء والصور)،
    // تماماً كما قبل Batch 8؛ الـschema وحده هو ما تغيّر.
    const nullableFields = [
      'avatarUrl',
      'bannerUrl',
      'displayName',
      'firstName',
      'lastName',
    ] as const
    for (const field of nullableFields) {
      if (body[field] !== undefined) updateData[field] = body[field]
    }

    if (body.bio !== undefined) updateData.bio = body.bio || null

    const urlFields = [
      'websiteUrl',
      'twitterUrl',
      'instagramUrl',
      'tiktokUrl',
      'youtubeUrl',
      'githubUrl',
    ] as const
    for (const field of urlFields) {
      if (body[field] !== undefined) {
        const value = body[field]
        updateData[field] = value ? sanitizeUrl(value) || null : null
      }
    }

    if (body.accentColor !== undefined) updateData.accentColor = body.accentColor || null
    if (body.profileVisibility !== undefined) {
      updateData.profileVisibility = body.profileVisibility
    }
    if (body.hideJoinDate !== undefined) updateData.hideJoinDate = body.hideJoinDate

    const updatedUser = await db.user.update({
      where: { id: neonUser.id },
      data: updateData,
      select: {
        id: true,
        username: true,
        displayName: true,
        firstName: true,
        lastName: true,
        bio: true,
        websiteUrl: true,
        twitterUrl: true,
        instagramUrl: true,
        tiktokUrl: true,
        youtubeUrl: true,
        githubUrl: true,
        accentColor: true,
        avatarUrl: true,
        bannerUrl: true,
        profileVisibility: true,
        hideJoinDate: true,
      },
    })

    return ok({ profile: updatedUser })
  } catch (err) {
    logger.error({ err }, '[profile PUT] failed')
    return internalError('Failed')
  }
}
