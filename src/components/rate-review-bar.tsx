'use client'

import { ChevronLeft, Star, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '@/contexts/auth-context'
import { useFetch } from '@/hooks/use-fetch'
import { useToast } from '@/hooks/use-toast'
import { ApiError, apiFetch } from '@/lib/api-client'
import { COMMENTS_CONFIG } from '@/lib/comments-config'
import { formatNumber } from '@/lib/format'

interface RateReviewBarProps {
  slug: string
  name: string
  rating: number
  ratingCount: number
  authorId?: string | null
  workflowStatus?: string | null
  onReadReviews: () => void
}

interface RatingState {
  rating: number
  ratingCount: number
  viewerRating: number | null
  viewerReviewId: string | null
}

const STAR_LABELS = ['نجمة واحدة', 'نجمتان', 'ثلاث نجوم', 'أربع نجوم', 'خمس نجوم'] as const

/**
 * شريط التقييم والمراجعات — Swiss: accent واحد (primary)، حدود 1px، rounded-md.
 * النجوم الممتلئة تعكس بيانات حقيقية فقط (متوسط فعلي أو تقييم المشاهد)؛
 * لا شريط وهمي ولا recommend pill. التقييم يُحفظ عبر
 * GET/POST /api/mods/[slug]/rating والمراجعة اختيارية (2000 حرف).
 */
export function RateReviewBar({
  slug,
  name,
  rating,
  ratingCount,
  authorId,
  workflowStatus,
  onReadReviews,
}: RateReviewBarProps) {
  const { user } = useAuth()
  const { toast } = useToast()
  const router = useRouter()

  const { data } = useFetch<{ data: RatingState }>(
    `/api/mods/${slug}/rating`,
    [user?.id ?? null],
  )
  const [override, setOverride] = useState<RatingState | null>(null)
  const [hovered, setHovered] = useState(0)
  const [saving, setSaving] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [reviewText, setReviewText] = useState('')
  const starRefs = useRef<Array<HTMLButtonElement | null>>([])

  // A new slug/user starts from server state again, not a stale override.
  useEffect(() => {
    setOverride(null)
    setHovered(0)
    setEditorOpen(false)
    setReviewText('')
  }, [slug, user?.id])

  const state: RatingState = override ??
    data?.data ?? { rating, ratingCount, viewerRating: null, viewerReviewId: null }
  const isAuthor = !!user && !!authorId && user.id === authorId
  const isPublished = !workflowStatus || workflowStatus === 'PUBLISHED'
  const canRate = isPublished && !isAuthor && !saving

  // Fill comes only from real data: hover preview, the viewer's own rating,
  // or the rounded real average when at least one rating exists.
  const shown =
    hovered || state.viewerRating || (state.ratingCount > 0 ? Math.round(state.rating) : 0)

  const applyResult = (result: RatingState & { stars?: number }) => {
    setOverride({
      rating: result.rating,
      ratingCount: result.ratingCount,
      viewerRating: result.viewerRating ?? result.stars ?? state.viewerRating,
      viewerReviewId: result.viewerReviewId,
    })
  }

  const failToast = (err: unknown) => {
    if (err instanceof ApiError && err.status === 401) {
      toast({ title: 'سجّل الدخول', description: 'يجب تسجيل الدخول للتقييم', variant: 'destructive' })
      router.push('/login')
      return
    }
    toast({
      title: 'خطأ',
      description: err instanceof Error ? err.message : 'تعذّر حفظ التقييم',
      variant: 'destructive',
    })
  }

  const handleRate = async (stars: number) => {
    if (!isPublished || isAuthor || saving) return
    if (!user) {
      toast({
        title: 'سجّل الدخول',
        description: 'يجب تسجيل الدخول لتقييم التعريب',
        variant: 'destructive',
      })
      router.push('/login')
      return
    }
    const previous = state
    // Optimistic: stars only — no review text is sent, so an existing
    // review is kept untouched and never marked edited.
    setOverride({ ...state, viewerRating: stars })
    setSaving(true)
    try {
      const res = await apiFetch<{ data: RatingState & { stars: number } }>(
        `/api/mods/${slug}/rating`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stars }),
        },
      )
      applyResult(res.data)
      toast({
        title: 'شكراً لك على تقييمك',
        description: `قيّمت «${name}» بـ ${STAR_LABELS[stars - 1]}`,
        duration: 2500,
      })
    } catch (err) {
      setOverride(previous)
      setHovered(0)
      failToast(err)
    } finally {
      setSaving(false)
    }
  }

  const handleReviewSubmit = async () => {
    const stars = state.viewerRating
    const text = reviewText.trim()
    if (!stars || !text || saving) return
    setSaving(true)
    try {
      const res = await apiFetch<{ data: RatingState & { stars: number } }>(
        `/api/mods/${slug}/rating`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stars, review: text }),
        },
      )
      applyResult(res.data)
      setReviewText('')
      setEditorOpen(false)
      toast({ title: 'تم حفظ المراجعة', description: 'شكراً لمشاركتك رأيك', duration: 2500 })
    } catch (err) {
      failToast(err)
    } finally {
      setSaving(false)
    }
  }

  const handleReviewDelete = async () => {
    if (saving) return
    setSaving(true)
    try {
      await apiFetch(`/api/mods/${slug}/rating/review`, { method: 'DELETE' })
      // The star rating and its counters stay; only the written review goes.
      setOverride({ ...state, viewerReviewId: null })
      setEditorOpen(false)
      setReviewText('')
      toast({ title: 'تم حذف المراجعة', description: 'بقي تقييمك بالنجوم كما هو', duration: 2500 })
    } catch (err) {
      failToast(err)
    } finally {
      setSaving(false)
    }
  }

  const onStarKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    // RTL: ArrowLeft moves to the next star, ArrowRight to the previous.
    const next = event.key === 'ArrowLeft' ? index + 1 : index - 1
    const clamped = Math.min(4, Math.max(0, next))
    starRefs.current[clamped]?.focus()
  }

  return (
    <div className="mt-3" dir="rtl" aria-label="التقييم والمراجعات">
      <div className="flex flex-wrap items-center gap-1.5 text-xs sm:gap-2">
        <span className="me-2 text-xs font-semibold text-muted-foreground">
          التقييم والمراجعات
        </span>

        {isPublished ? (
          <>
            <div
              role="radiogroup"
              aria-label="قيّم التعريب بالنجوم"
              className="flex items-center select-none"
              onMouseLeave={() => setHovered(0)}
            >
              {[1, 2, 3, 4, 5].map((i) => (
                <button
                  key={i}
                  ref={(el) => {
                    starRefs.current[i - 1] = el
                  }}
                  type="button"
                  role="radio"
                  aria-checked={state.viewerRating === i}
                  aria-label={`قيّم بـ ${STAR_LABELS[i - 1]}`}
                  disabled={!canRate}
                  onMouseEnter={() => canRate && setHovered(i)}
                  onFocus={() => canRate && setHovered(i)}
                  onBlur={() => setHovered(0)}
                  onKeyDown={(event) => onStarKeyDown(event, i - 1)}
                  onClick={() => void handleRate(i)}
                  className="grid min-h-[44px] min-w-[44px] cursor-pointer place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60"
                  style={{ marginInlineStart: i === 1 ? undefined : '-12px' }}
                >
                  <Star
                    className={`h-5 w-5 transition-colors duration-150 ${
                      i <= shown ? 'fill-primary text-primary' : 'text-muted-foreground'
                    }`}
                  />
                </button>
              ))}
            </div>
            <span className="hidden h-3 w-px bg-border sm:block" aria-hidden />
          </>
        ) : null}

        <span className="inline-flex items-center rounded-md border border-border bg-secondary px-2 py-1 text-xs font-semibold tabular-nums">
          {state.ratingCount > 0
            ? `${state.rating}/5 (${formatNumber(state.ratingCount)})`
            : 'لا تقييم بعد'}
        </span>

        {isAuthor ? (
          <span className="text-xs font-normal text-muted-foreground">
            لا يمكنك تقييم تعريبك الخاص
          </span>
        ) : !isPublished ? (
          <span className="text-xs font-normal text-muted-foreground">
            التقييم متاح بعد النشر
          </span>
        ) : user ? (
          <button
            type="button"
            onClick={() => setEditorOpen((open) => !open)}
            aria-expanded={editorOpen}
            className="inline-flex min-h-[36px] cursor-pointer items-center rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
          >
            {state.viewerReviewId ? 'عدّل مراجعتك' : 'اكتب مراجعة'}
          </button>
        ) : null}

        <button
          type="button"
          onClick={onReadReviews}
          className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
        >
          اقرأ المراجعات
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      </div>

      {editorOpen && user && isPublished && !isAuthor ? (
        <div className="mt-2 max-w-xl rounded-md border border-border bg-card p-3">
          <label htmlFor={`rating-review-${slug}`} className="text-xs font-semibold">
            مراجعتك (اختيارية)
          </label>
          <textarea
            id={`rating-review-${slug}`}
            value={reviewText}
            onChange={(event) => setReviewText(event.target.value)}
            maxLength={COMMENTS_CONFIG.maxLength}
            rows={4}
            dir="auto"
            placeholder={
              state.viewerReviewId
                ? 'اكتب نصاً جديداً لاستبدال مراجعتك الحالية…'
                : 'شارك رأيك في هذا التعريب…'
            }
            className="mt-2 w-full resize-y rounded-md border border-border bg-secondary px-2.5 py-2 text-sm font-normal text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-xs font-normal tabular-nums text-muted-foreground">
              {reviewText.length}/{COMMENTS_CONFIG.maxLength}
            </span>
            {!state.viewerRating ? (
              <span className="text-xs font-normal text-muted-foreground">
                اختر عدد النجوم أولاً
              </span>
            ) : null}
            <span className="ms-auto flex items-center gap-2">
              {state.viewerReviewId ? (
                <button
                  type="button"
                  onClick={() => void handleReviewDelete()}
                  disabled={saving}
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs font-semibold text-destructive transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  حذف المراجعة
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleReviewSubmit()}
                disabled={saving || !state.viewerRating || reviewText.trim().length === 0}
                className="inline-flex min-h-[36px] cursor-pointer items-center rounded-md border border-primary bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
              >
                حفظ المراجعة
              </button>
            </span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
