/**
 * CommentRepository — طبقة الوصول لبيانات التعليقات.
 * كل استعلامات Prisma الخاصة بالتعليقات هنا؛ مسارات API مندوبة رقيقة
 * (تحقق جلسة + تحقق مدخلات + استدعاء مستودع + تغليف استجابة).
 * الإشعارات تبقى في المسارات (آثار جانبية، ليست وصول بيانات).
 */

import { Prisma } from '@prisma/client'
import { COMMENTS_CONFIG } from '@/lib/comments-config'
import { db } from '@/lib/db'

export const commentSelect = {
  id: true,
  userId: true,
  guestName: true,
  guestAvatar: true,
  parentId: true,
  text: true,
  likes: true,
  isPinned: true,
  isEdited: true,
  depth: true,
  createdAt: true,
  updatedAt: true,
} as const

export const commentUserSelect = {
  id: true,
  username: true,
  avatarUrl: true,
  role: true,
  tier: true,
  specialRoles: true,
} as const

export type SortMode = 'newest' | 'popular' | 'oldest'

export async function getModIdBySlug(slug: string) {
  return db.mod.findUnique({ where: { slug }, select: { id: true } })
}

export async function getModForComment(slug: string) {
  return db.mod.findUnique({
    where: { slug },
    select: { id: true, name: true, authorId: true },
  })
}

type CursorRow = { id: string; likes: number; isPinned: boolean; createdAt: Date }

/**
 * ترتيب الجذور في قاعدة البيانات (مثبّت أولاً دائماً).
 * `id` كاسر تعادل أخير حتى يكون ترتيب الصفحات حتمياً عند تساوي
 * createdAt/likes — قبل ذلك كان ترتيب المتعادلين غير محدد (فرز JS فوق
 * صفوف بلا orderBy). في popular يُفضَّل الأحدث عند تساوي الإعجاب.
 */
function rootOrderBy(sort: string): Prisma.ModCommentOrderByWithRelationInput[] {
  if (sort === 'oldest') return [{ isPinned: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }]
  if (sort === 'popular')
    return [{ isPinned: 'desc' }, { likes: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
  return [{ isPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
}

/**
 * شرط keyset: الصفوف الواقعة بعد صف الـcursor في ترتيب rootOrderBy نفسه.
 * المقارنة معجمية (lexicographic) على مفاتيح الترتيب بعد isPinned؛
 * والمثبّت يسبق غير المثبّت، فمن مثبّت ننتقل لبقية المثبّتين ثم لغيرهم،
 * ومن غير مثبّت نبقى داخل غير المثبّتين فقط.
 */
function afterCursorWhere(sort: string, cursor: CursorRow): Prisma.ModCommentWhereInput {
  const afterKey: Prisma.ModCommentWhereInput =
    sort === 'oldest'
      ? {
          OR: [
            { createdAt: { gt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { gt: cursor.id } },
          ],
        }
      : sort === 'popular'
        ? {
            OR: [
              { likes: { lt: cursor.likes } },
              { likes: cursor.likes, createdAt: { lt: cursor.createdAt } },
              { likes: cursor.likes, createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }
        : {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          }
  return cursor.isPinned
    ? { OR: [{ isPinned: true, AND: [afterKey] }, { isPinned: false }] }
    : { isPinned: false, AND: [afterKey] }
}

/**
 * قائمة عامة مرقّمة: صفحة جذور (المخفية مستبعدة دائماً).
 * الترقيم keyset داخل قاعدة البيانات: take = limit+1 (الصف الزائد يكشف
 * وجود صفحة تالية دون عدّ)، وعدّ الردود المباشرة بـgroupBy — لا تُنقل
 * كل الجذور ولا كل صفوف الردود إلى التطبيق كما كان يحدث سابقاً.
 * cursor غير صالح/محذوف/مخفي/من تعريب آخر يعيد الصفحة الأولى (السلوك السابق).
 */
export async function listVisibleComments(
  modId: string,
  opts: { sort?: string; limit?: number; cursor?: string | null },
) {
  const sort = opts.sort || 'newest'
  const requestedLimit =
    opts.limit !== undefined && Number.isFinite(opts.limit)
      ? opts.limit
      : COMMENTS_CONFIG.pageSize
  const limit = Math.min(COMMENTS_CONFIG.maxPageSize, Math.max(1, Math.floor(requestedLimit)))
  const visibleWhere = { modId, isHidden: false }
  const rootWhere: Prisma.ModCommentWhereInput = { ...visibleWhere, parentId: null }

  let pageWhere = rootWhere
  if (opts.cursor) {
    const cursorRow = await db.modComment.findFirst({
      where: { ...rootWhere, id: opts.cursor },
      select: { id: true, likes: true, isPinned: true, createdAt: true },
    })
    if (cursorRow) pageWhere = { ...rootWhere, AND: [afterCursorWhere(sort, cursorRow)] }
  }

  const [rows, total, totalRoots] = await Promise.all([
    db.modComment.findMany({
      where: pageWhere,
      orderBy: rootOrderBy(sort),
      take: limit + 1,
      select: {
        ...commentSelect,
        rating: { select: { rating: true } },
        user: { select: commentUserSelect },
      },
    }),
    db.modComment.count({ where: visibleWhere }),
    db.modComment.count({ where: rootWhere }),
  ])

  const hasNextPage = rows.length > limit
  const pageRows = hasNextPage ? rows.slice(0, limit) : rows
  const nextCursor = hasNextPage ? (pageRows[pageRows.length - 1]?.id ?? null) : null
  const pageIds = pageRows.map((r) => r.id)

  // direct reply counts for each root (no nested population) — one groupBy,
  // at most one row per root on the page, however many replies exist
  const replyCountMap = new Map<string, number>()
  if (pageIds.length > 0) {
    const grouped = await db.modComment.groupBy({
      by: ['parentId'],
      where: { ...visibleWhere, parentId: { in: pageIds } },
      _count: { _all: true },
    })
    for (const g of grouped) {
      if (g.parentId) replyCountMap.set(g.parentId, g._count._all)
    }
  }

  const comments = pageRows.map((c) => ({
    ...c,
    rating: c.rating?.rating ?? null,
    depth: c.depth ?? 0,
    canReply: (c.depth ?? 0) < COMMENTS_CONFIG.maxDepth,
    replyCount: replyCountMap.get(c.id) ?? 0,
  }))

  return { comments, total, totalRoots, nextCursor }
}

export async function getParentForReply(parentId: string) {
  return db.modComment.findUnique({
    where: { id: parentId },
    select: { id: true, modId: true, depth: true, userId: true, isHidden: true },
  })
}

/** إنشاء + عدّاد ذرياً؛ العمق محسوب من الأب */
export async function createComment(input: {
  modId: string
  parentId: string | null
  userId: string
  text: string
  depth: number
}) {
  const [comment] = await db.$transaction([
    db.modComment.create({
      data: {
        modId: input.modId,
        parentId: input.parentId,
        userId: input.userId,
        text: input.text,
        depth: input.depth,
      },
    }),
    db.mod.update({
      where: { id: input.modId },
      data: { comments: { increment: 1 } },
    }),
  ])
  return comment
}

/** Create a review comment linked to a rating inside an existing transaction. */
export async function createRatingComment(
  tx: Prisma.TransactionClient,
  input: { modId: string; userId: string; text: string; ratingId: string },
) {
  const comment = await tx.modComment.create({
    data: {
      modId: input.modId,
      userId: input.userId,
      text: input.text,
      parentId: null,
      depth: 0,
      ratingId: input.ratingId,
    },
  })
  await tx.mod.update({ where: { id: input.modId }, data: { comments: { increment: 1 } } })
  return comment
}

export async function getCommentOwnership(id: string) {
  return db.modComment.findUnique({
    where: { id },
    select: { id: true, userId: true, modId: true },
  })
}

export async function updateCommentText(id: string, text: string) {
  return db.modComment.update({
    where: { id },
    data: { text: text.trim(), isEdited: true },
    select: { id: true, text: true, isEdited: true, updatedAt: true },
  })
}

/** حذف شجرة عبر مسح مستويات محدودة + تصحيح العدّاد ذرياً */
export async function deleteCommentSubtree(id: string, modId: string) {
  const idsToDelete = [id]
  let frontier = [id]
  for (let level = 0; level < COMMENTS_CONFIG.maxDeleteLevels && frontier.length > 0; level++) {
    const children = await db.modComment.findMany({
      where: { modId, parentId: { in: frontier } },
      select: { id: true },
    })
    if (children.length === 0) break
    const childIds = children.map((c) => c.id)
    idsToDelete.push(...childIds)
    frontier = childIds
  }
  const totalToDelete = idsToDelete.length
  await db.$transaction([
    db.modComment.deleteMany({ where: { id: { in: idsToDelete } } }),
    db.mod.update({
      where: { id: modId },
      data: { comments: { decrement: totalToDelete } },
    }),
  ])
  return { success: true as const, deletedCount: totalToDelete }
}

export type ReactionValue = 'like' | 'dislike'

/** toggle/switch موحّد؛ يعيد الحالة والعدادات */
export async function reactToComment(input: {
  commentId: string
  userId: string
  value: ReactionValue
}) {
  const { commentId: id, userId, value } = input
  const other = value === 'like' ? 'dislike' : 'like'
  const countField = (v: ReactionValue): 'likes' | 'dislikes' =>
    v === 'like' ? 'likes' : 'dislikes'

  const comment = await db.modComment.findUnique({
    where: { id },
    select: { id: true, likes: true, dislikes: true },
  })
  if (!comment) return null

  const existing = await db.commentLike.findUnique({
    where: { userId_commentId: { userId, commentId: id } },
  })

  // العدادات تأتي من صف الـupdate نفسه داخل المعاملة — لا إعادة قراءة بعدها
  const counterSelect = { select: { likes: true, dislikes: true } } as const
  let updated: { likes: number; dislikes: number }
  try {
    if (!existing) {
      ;[, updated] = await db.$transaction([
        db.commentLike.create({ data: { userId, commentId: id, value } }),
        db.modComment.update({
          where: { id },
          data: { [countField(value)]: { increment: 1 } },
          ...counterSelect,
        }),
      ])
    } else if (existing.value === value) {
      ;[, updated] = await db.$transaction([
        db.commentLike.delete({ where: { id: existing.id } }),
        db.modComment.update({
          where: { id },
          data: { [countField(value)]: { decrement: 1 } },
          ...counterSelect,
        }),
      ])
    } else {
      ;[, updated] = await db.$transaction([
        db.commentLike.update({ where: { id: existing.id }, data: { value } }),
        db.modComment.update({
          where: { id },
          data: {
            [countField(value)]: { increment: 1 },
            [countField(other)]: { decrement: 1 },
          },
          ...counterSelect,
        }),
      ])
    }
  } catch (err: unknown) {
    // P2002 = سباق تزامني — نعيد العدادات الحقيقية بدل 500
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'P2002'
    ) {
      const fresh = await db.modComment.findUnique({
        where: { id },
        select: { likes: true, dislikes: true },
      })
      return {
        value,
        liked: value === 'like',
        disliked: value === 'dislike',
        likes: fresh?.likes ?? 0,
        dislikes: fresh?.dislikes ?? 0,
      }
    }
    throw err
  }

  const active = !existing ? value : existing.value === value ? null : value
  return {
    value: active,
    liked: active === 'like',
    disliked: active === 'dislike',
    likes: updated.likes,
    dislikes: updated.dislikes,
  }
}

export async function adminListComments(opts: { search: string; page: number; limit: number }) {
  const { search, page, limit } = opts
  const skip = (page - 1) * limit
  const where = search
    ? {
        OR: [
          { text: { contains: search, mode: 'insensitive' as const } },
          { guestName: { contains: search, mode: 'insensitive' as const } },
        ],
      }
    : {}
  const [comments, total] = await Promise.all([
    db.modComment.findMany({
      where,
      include: {
        mod: { select: { id: true, name: true, slug: true } },
        user: { select: { id: true, username: true, avatarUrl: true } },
      },
      // id كاسر تعادل: ترتيب حتمي بين الصفحات عند تساوي createdAt
      orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: limit,
    }),
    db.modComment.count({ where }),
  ])
  return { comments, total }
}

/** حذف إداري + إعادة عدّ دقيقة */
export async function adminDeleteComment(id: string) {
  const comment = await db.modComment.findUnique({
    where: { id },
    select: { id: true, modId: true },
  })
  if (!comment) return null
  await db.$transaction(async (tx) => {
    await tx.modComment.delete({ where: { id } })
    const count = await tx.modComment.count({ where: { modId: comment.modId } })
    await tx.mod.update({ where: { id: comment.modId }, data: { comments: count } })
  })
  return { success: true as const }
}

export async function setCommentPinned(id: string, isPinned?: boolean) {
  // قيمة صريحة (المسار الإداري دائماً): تحديث واحد، وP2025 يعني غير موجود.
  // بلا قيمة نحتاج القيمة الحالية أولاً (قراءة ضيقة بدل الصف كاملاً).
  let next = isPinned
  if (next === undefined) {
    const comment = await db.modComment.findUnique({
      where: { id },
      select: { isPinned: true },
    })
    if (!comment) return null
    next = comment.isPinned
  }
  try {
    return await db.modComment.update({ where: { id }, data: { isPinned: next } })
  } catch (err: unknown) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'P2025'
    ) {
      return null
    }
    throw err
  }
}

/** تعليق + مؤلف تعريبه + مالكه في قراءة واحدة (صلاحيات إجراءات المُعَرِّب) */
export async function getCommentModAuthor(id: string) {
  return db.modComment.findUnique({
    where: { id },
    select: { id: true, modId: true, userId: true, mod: { select: { authorId: true } } },
  })
}

export async function creatorListComments(
  authorId: string,
  opts: { filter: string; page: number; limit: number; sort?: string },
) {
  const { filter, page, limit } = opts
  const sort = opts.sort || 'newest'
  const skip = (page - 1) * limit
  const where: Record<string, unknown> = { mod: { authorId } }
  if (filter === 'visible') where.isHidden = false
  else if (filter === 'hidden') where.isHidden = true
  // كاسرات تعادل حتمية (createdAt ثم id) حتى لا تتكرر/تختفي صفوف بين الصفحات
  const orderBy: Prisma.ModCommentOrderByWithRelationInput[] =
    sort === 'oldest'
      ? [{ createdAt: 'asc' }, { id: 'asc' }]
      : sort === 'popular'
        ? [{ likes: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
        : [{ createdAt: 'desc' }, { id: 'desc' }]
  const [comments, total] = await Promise.all([
    db.modComment.findMany({
      where,
      include: {
        user: { select: { id: true, username: true, avatarUrl: true, role: true } },
        mod: { select: { id: true, name: true, slug: true } },
        parent: { select: { id: true, text: true } },
        _count: { select: { replies: true } },
      },
      orderBy,
      skip,
      take: limit,
    }),
    db.modComment.count({ where }),
  ])
  const mapped = comments.map((c) => ({
    ...c,
    depth: c.depth ?? 0,
    canReply: (c.depth ?? 0) < 5 && !c.isHidden,
    replyCount: c._count?.replies ?? 0,
    parentExcerpt: c.parent?.text ? String(c.parent.text).slice(0, 80) : null,
  }))
  return { comments: mapped, total }
}

export async function creatorSetHidden(id: string, isHidden: boolean) {
  return db.modComment.update({ where: { id }, data: { isHidden } })
}

/** تثبيت المُعَرِّب لتعليق على تعريبه (صلاحية جديدة — الإداري كما هو) */
export async function creatorSetPinned(id: string, isPinned: boolean) {
  return db.modComment.update({ where: { id }, data: { isPinned } })
}

/** تعديل المُعَرِّب لردّه الخاص فقط — يتحقق المتصل من الملكية */
export async function creatorEditReply(id: string, text: string) {
  return db.modComment.update({ where: { id }, data: { text, isEdited: true } })
}

/** Bulk hide/unhide for creator-owned comments (caller verifies ownership of ALL ids) */
export async function creatorBulkSetHidden(ids: string[], isHidden: boolean) {
  return db.modComment.updateMany({ where: { id: { in: ids } }, data: { isHidden } })
}

/** حذف المُعَرِّب + إعادة عدّ (إصلاح انحراف العدّاد) */
export async function creatorDeleteComment(id: string, modId: string) {
  await db.$transaction(async (tx) => {
    await tx.modComment.delete({ where: { id } })
    const count = await tx.modComment.count({ where: { modId } })
    await tx.mod.update({ where: { id: modId }, data: { comments: count } })
  })
  return { success: true as const }
}
