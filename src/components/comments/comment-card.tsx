'use client'

import { Edit2, Flag, MoreVertical, Reply, Star, ThumbsUp } from 'lucide-react'
import { useRef, useState } from 'react'
import { CommentEditBox } from '@/components/comments/comment-edit-box'
import { CommentHeader } from '@/components/comments/comment-header'
import { CommentToolbar } from '@/components/comments/comment-toolbar'
import { ReplyBox } from '@/components/comments/reply-box'
import { useCommentActions } from '@/components/comments/use-comment-actions'
import { MarkdownRenderer } from '@/components/markdown-renderer'
import { ReportButton } from '@/components/report-button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { SessionUser } from '@/lib/auth'
import { COMMENTS_CONFIG } from '@/lib/comments-config'
import { formatNumber } from '@/lib/format'
import type { ModCommentType } from '@/lib/types'

/** بطاقة تعليق واحد — مع ردود متداخلة (حتى 5 مستويات) */
export function CommentCard({
  comment,
  depth,
  modOwnerName,
  replyToName,
  likedIds,
  replyingTo,
  replyText,
  setReplyText,
  currentUser,
  onLike,
  onReply,
  onSubmitReply,
  onCancelReply,
  onRefresh,
  replyRef,
}: {
  comment: ModCommentType
  depth: number
  modOwnerName?: string
  replyToName?: string
  likedIds: Set<string>
  replyingTo: string | null
  replyText: string
  setReplyText: (s: string) => void
  currentUser: SessionUser | null
  onLike: (id: string) => void
  onReply: (id: string) => void
  onSubmitReply: (parentId: string) => void
  onCancelReply: () => void
  onRefresh: () => void
  replyRef: React.RefObject<HTMLTextAreaElement | null>
}) {
  const liked = likedIds.has(comment.id)
  const isNested = depth > 0
  const avatarSize = isNested ? 'h-8 w-8 min-h-[44px] min-w-[44px]' : 'h-10 w-10'
  const canReply =
    (comment.canReply ?? true) && depth < COMMENTS_CONFIG.maxDepth && !comment.isHidden
  const displayName = comment.user?.username || comment.guestName || 'مستخدم'
  const displayAvatar = comment.user?.avatarUrl || comment.guestAvatar
  const isOwner = currentUser?.id === comment.user?.id
  const isAdmin = currentUser && ['owner', 'admin', 'moderator'].includes(currentUser.role)
  const editRef = useRef<HTMLTextAreaElement>(null)
  const {
    isEditing,
    editText,
    setEditText,
    saving,
    handleEdit,
    deleteOpen,
    setDeleteOpen,
    requestDelete,
    confirmDelete,
    startEditing,
    cancelEditing,
  } = useCommentActions(comment.id, comment.text, onRefresh)

  const reviewStars =
    typeof comment.rating === 'number' && comment.rating >= 1 && comment.rating <= 5
      ? comment.rating
      : null

  return (
    <>
      <div
        className={`rounded-md border border-border bg-card transition-colors ${isNested ? 'p-2' : 'p-2.5'}`}
      >
        <div
          className={`flex gap-2 ${comment.isPinned ? 'rounded-md border border-border bg-secondary p-2 -m-1' : ''}`}
        >
          <Avatar className={`${avatarSize} shrink-0 ring-2 ring-background`}>
            <AvatarImage src={displayAvatar || undefined} alt={displayName} />
            <AvatarFallback>{displayName[0]}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <CommentHeader
              comment={comment}
              displayName={displayName}
              isNested={isNested}
              modOwnerName={modOwnerName}
              replyToName={replyToName}
            />
            {reviewStars !== null && (
              <span
                className="mb-2 inline-flex items-center gap-1 rounded-md border border-border bg-secondary px-2 py-1 text-xs font-semibold tabular-nums"
                aria-label={`تقييم المراجعة ${reviewStars} من 5`}
              >
                <Star className="h-3.5 w-3.5 fill-primary text-primary" aria-hidden />
                {reviewStars}/5
              </span>
            )}
            {/* نص التعليق */}
            {isEditing ? (
              <CommentEditBox
                editText={editText}
                setEditText={setEditText}
                editRef={editRef}
                saving={saving}
                onSave={handleEdit}
                onCancel={cancelEditing}
              />
            ) : (
              <div
                dir="auto"
                className={`${isNested ? 'text-sm' : 'mb-2 text-sm'} leading-relaxed font-normal text-foreground`}
              >
                <MarkdownRenderer content={comment.text} />
              </div>
            )}

            {/* أزرار التفاعل */}
            <div className="mt-2 flex items-center gap-1 border-t border-border/70 pt-2">
              <button
                type="button"
                onClick={() => onLike(comment.id)}
                aria-label="إعجاب بالتعليق"
                className={`flex cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  liked
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
                aria-pressed={liked}
              >
                <ThumbsUp className={`h-3.5 w-3.5 ${liked ? 'fill-current' : ''}`} />
                {formatNumber(comment.likes)}
              </button>
              {canReply && (
                <>
                  <span className="mx-0.5 h-3 w-px bg-border/50" />
                  <button
                    type="button"
                    onClick={() => onReply(comment.id)}
                    className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                  >
                    <Reply className="h-3.5 w-3.5" />
                    رد
                  </button>
                </>
              )}
              <div className="me-auto">
                <ReportButton targetType="comment" targetId={comment.id} />
              </div>
              {isOwner && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="grid h-7 w-7 min-h-[44px] min-w-[44px] place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      aria-label="خيارات"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-40">
                    <DropdownMenuItem onClick={() => startEditing(comment.text)}>
                      <Edit2 className="ml-2 h-4 w-4" />
                      تعديل
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={requestDelete}
                      className="text-destructive focus:text-destructive"
                    >
                      <Flag className="ml-2 h-4 w-4" />
                      حذف
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>

            {/* صندوق الرد — مع شريط تنسيق وإيموجي */}
            {replyingTo === comment.id && (
              <div className="mt-3 overflow-hidden rounded-md border border-border bg-card">
                <CommentToolbar textareaRef={replyRef} setValue={setReplyText} />
                <ReplyBox
                  displayName={displayName}
                  replyText={replyText}
                  setReplyText={setReplyText}
                  replyRef={replyRef}
                  currentUsername={currentUser?.username}
                  onSubmit={() => onSubmitReply(comment.id)}
                  onCancel={onCancelReply}
                />
              </div>
            )}
          </div>
        </div>
      </div>



      {/* تأكيد الحذف — حوار RTL بدل confirm() الأصلي */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف التعليق؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيتم حذف هذا التعليق وجميع الردود عليه نهائياً. لا يمكن التراجع عن هذا الإجراء.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              حذف
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
