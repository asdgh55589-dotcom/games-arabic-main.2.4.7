'use client'

import { ChevronLeft, Star, ThumbsUp } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { type KeyboardEvent, useRef, useState } from 'react'
import { useAuth } from '@/contexts/auth-context'
import { useModRating } from '@/hooks/use-mod-rating'
import { useToast } from '@/hooks/use-toast'
import { ApiError } from '@/lib/api-client'
import { formatNumber } from '@/lib/format'

interface RateReviewBarProps {
  slug: string
  name: string
  rating: number
  ratingCount: number
  recommendPct?: number
  viewerRole?: string | null
  onReadReviews: () => void
  /** Renders the recommend pill; false hides it (per-view gate, real data only). */
  showRecommend?: boolean
}

const REVIEW_MAX_LENGTH = 2000

function formatAverage(rating: number): string {
  return Number.isInteger(rating) ? String(rating) : rating.toFixed(1)
}

function starCountLabel(stars: number): string {
  if (stars === 1) return 'نجمة واحدة'
  if (stars === 2) return 'نجمتين'
  return `${stars} نجوم`
}

function starLabel(stars: number): string {
  return `قيّم ${starCountLabel(stars)}`
}

/**
 * شريط التقييم والمراجعات تحت العنوان.
 * النجوم تعرض المتوسط الحقيقي للجميع، وتقييم المستخدم الحالي عند تسجيل الدخول.
 */
export function RateReviewBar({
  slug,
  name,
  rating,
  ratingCount,
  recommendPct,
  onReadReviews,
  showRecommend = false,
}: RateReviewBarProps) {
  const { user } = useAuth()
  const { toast } = useToast()
  const router = useRouter()
  const ratingState = useModRating(slug, { rating, ratingCount })
  const [hovered, setHovered] = useState(0)
  const [focused, setFocused] = useState(0)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [reviewText, setReviewText] = useState('')
  const starRefs = useRef<Array<HTMLButtonElement | null>>([])

  const averageStars = Math.round(ratingState.rating)
  const shown = hovered || focused || ratingState.viewerRating || averageStars
  const showingViewerRating = hovered === 0 && focused === 0 && ratingState.viewerRating !== null
  const activeStar = ratingState.viewerRating ?? 1

  const showLoginPrompt = () => {
    toast({
      title: 'تسجيل الدخول مطلوب',
      description: 'يجب تسجيل الدخول لتقييم التعريب',
      variant: 'destructive',
    })
    router.push('/login')
  }

  const showSaveError = (err: unknown) => {
    if (err instanceof ApiError && err.status === 429) {
      toast({
        title: 'انتظر قليلًا',
        description: 'تجاوزت حد التقييمات المسموح به مؤقتًا. حاول مرة أخرى بعد دقيقة.',
        variant: 'destructive',
      })
      return
    }
    toast({
      title: 'تعذر حفظ التقييم',
      description: 'حدث خطأ أثناء حفظ تقييمك. حاول مرة أخرى.',
      variant: 'destructive',
    })
  }

  const handleRate = async (stars: number) => {
    setHovered(0)
    setFocused(0)
    if (!user) {
      showLoginPrompt()
      return
    }
    const hadRating = ratingState.viewerRating !== null
    try {
      await ratingState.saveRating(stars)
      toast({
        title: hadRating ? 'تم تحديث تقييمك' : 'تم حفظ تقييمك',
        description: `قيّمت «${name}» بـ ${stars} من 5`,
        duration: 2500,
      })
    } catch (err) {
      setHovered(0)
      setFocused(0)
      showSaveError(err)
    }
  }

  const handleReviewSubmit = async () => {
    if (!user) {
      showLoginPrompt()
      return
    }
    const stars = ratingState.viewerRating
    const text = reviewText.trim()
    if (!stars || !text) return
    try {
      await ratingState.saveRating(stars, text)
      setReviewText('')
      setReviewOpen(false)
      toast({
        title: 'تم حفظ مراجعتك',
        description: 'ظهرت مراجعتك مع تقييمك في قسم المراجعات.',
        duration: 2500,
      })
    } catch (err) {
      showSaveError(err)
    }
  }

  const moveFocus = (next: number) => {
    const clamped = Math.min(5, Math.max(1, next))
    setFocused(clamped)
    starRefs.current[clamped - 1]?.focus()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = focused || activeStar
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault()
      moveFocus(current + 1)
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveFocus(current - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      moveFocus(1)
    } else if (event.key === 'End') {
      event.preventDefault()
      moveFocus(5)
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-2 text-xs" dir="rtl" aria-label="التقييم والمراجعات">
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <span className="me-2 text-xs font-semibold text-muted-foreground">التقييم والمراجعات</span>
        <div
          role="radiogroup"
          aria-label="قيّم التعريب بالنجوم"
          className="flex items-center select-none"
          onMouseLeave={() => setHovered(0)}
          onKeyDown={handleKeyDown}
        >
          {[1, 2, 3, 4, 5].map((i) => (
            <button
              key={i}
              ref={(node) => {
                starRefs.current[i - 1] = node
              }}
              type="button"
              role="radio"
              tabIndex={i === activeStar ? 0 : -1}
              aria-checked={ratingState.viewerRating === i}
              aria-label={starLabel(i)}
              disabled={ratingState.saving}
              onMouseEnter={() => setHovered(i)}
              onFocus={(event) => {
                if (event.currentTarget.matches(':focus-visible')) setFocused(i)
              }}
              onBlur={() => setFocused(0)}
              onClick={() => void handleRate(i)}
              className="grid h-11 w-11 min-h-[44px] min-w-[44px] cursor-pointer place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-wait"
            >
              <Star
                className={`h-5 w-5 transition-colors duration-150 ${
                  i <= shown
                    ? showingViewerRating || hovered > 0 || focused > 0
                      ? 'fill-primary text-primary'
                      : 'fill-foreground text-foreground'
                    : 'text-muted-foreground'
                }`}
              />
            </button>
          ))}
        </div>
        <span className="hidden h-3 w-px bg-border sm:block" aria-hidden />
        <span className="inline-flex flex-nowrap items-center gap-0.5">
          <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-border bg-secondary px-2 py-1 text-xs font-semibold tabular-nums">
            {ratingState.ratingCount > 0
              ? `${formatAverage(ratingState.rating)}/5 (${formatNumber(ratingState.ratingCount)})`
              : 'لا توجد تقييمات بعد'}
          </span>
          {ratingState.viewerRating !== null && (
            <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-border bg-secondary px-2 py-1 text-xs font-semibold tabular-nums">
              تقييمك {ratingState.viewerRating} من 5
            </span>
          )}
          {showRecommend && (
            <>
              <span className="hidden h-3 w-px bg-border sm:block" aria-hidden />
              <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-400">
                <ThumbsUp className="h-3.5 w-3.5" />
                {recommendPct}% يوصي به
              </span>
              <span className="hidden h-3 w-px bg-border sm:block" aria-hidden />
            </>
          )}
          <button
            type="button"
            onClick={onReadReviews}
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-0.5 whitespace-nowrap px-1 text-xs font-semibold text-foreground underline-offset-4 transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            اقرأ المراجعات
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          {user && ratingState.viewerRating !== null && !ratingState.viewerReviewId && (
            <button
              type="button"
              onClick={() => setReviewOpen((open) => !open)}
              aria-expanded={reviewOpen}
              className="inline-flex min-h-[44px] cursor-pointer items-center whitespace-nowrap px-1 text-xs font-semibold text-foreground underline-offset-4 transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              أضف مراجعة
            </button>
          )}
          {user && ratingState.viewerReviewId && (
            <button
              type="button"
              onClick={onReadReviews}
              className="inline-flex min-h-[44px] cursor-pointer items-center whitespace-nowrap px-1 text-xs font-semibold text-foreground underline-offset-4 transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              عدّل مراجعتك
            </button>
          )}
        </span>
      </div>

      {reviewOpen && user && ratingState.viewerRating !== null && !ratingState.viewerReviewId && (
        <div className="flex w-full max-w-xl flex-col gap-2 rounded-md border border-border bg-secondary p-3">
          <label
            htmlFor={`rating-review-${slug}`}
            className="text-xs font-semibold text-foreground"
          >
            مراجعتك
          </label>
          <textarea
            id={`rating-review-${slug}`}
            value={reviewText}
            onChange={(event) => setReviewText(event.target.value.slice(0, REVIEW_MAX_LENGTH))}
            maxLength={REVIEW_MAX_LENGTH}
            rows={4}
            placeholder="اكتب مراجعتك عن التعريب..."
            className="min-h-24 w-full rounded-md border border-border bg-background px-3 py-2 text-xs leading-6 text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleReviewSubmit()}
              disabled={ratingState.saving || reviewText.trim().length === 0}
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-border bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-colors disabled:cursor-not-allowed disabled:opacity-60"
            >
              إرسال المراجعة
            </button>
            <button
              type="button"
              onClick={() => {
                setReviewOpen(false)
                setReviewText('')
              }}
              disabled={ratingState.saving}
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
            >
              إلغاء
            </button>
            <span
              dir="ltr"
              className="ms-auto text-xs font-normal tabular-nums text-muted-foreground"
            >
              {reviewText.length} / {REVIEW_MAX_LENGTH}
            </span>
          </div>
        </div>
      )}
    </div>
  )
}
