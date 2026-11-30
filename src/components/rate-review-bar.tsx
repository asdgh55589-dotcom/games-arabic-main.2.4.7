'use client'

import { ChevronLeft, Star, ThumbsUp } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useAuth } from '@/contexts/auth-context'
import { useToast } from '@/hooks/use-toast'
import { formatNumber } from '@/lib/format'

interface RateReviewBarProps {
  slug: string
  name: string
  rating: number
  ratingCount: number
  recommendPct?: number
  viewerRole?: string | null
  onReadReviews: () => void
  /** Renders the star strip; false hides it (per-view gate, real data only). */
  showStars?: boolean
  /** Renders the recommend pill; false hides it (per-view gate, real data only). */
  showRecommend?: boolean
}

/**
 * شريط RATE & REVIEW تحت العنوان — نجوم تفاعلية (hover للمعاينة + ضغط للاختيار).
 * الاختيار يُحفظ محلياً + toast؛ لا يوجد endpoint عام للتقييم بعد.
 */
// TODO(ratings-api): POST /api/mods/[slug]/rate { stars } — يُربط هنا بعد الاتفاق على الـ API.
export function RateReviewBar({
  slug,
  name,
  rating,
  ratingCount,
  recommendPct,
  onReadReviews,
  showStars = false,
  showRecommend = false,
}: RateReviewBarProps) {
  const { user } = useAuth()
  const { toast } = useToast()
  const router = useRouter()
  const [hovered, setHovered] = useState(0)
  const [userRating, setUserRating] = useState(0)
  const storageKey = `ga_rated_${slug}`

  useEffect(() => {
    try {
      const v = Number(localStorage.getItem(storageKey))
      if (v >= 1 && v <= 5) setUserRating(v)
    } catch {
      // best-effort: التقييم المحلي غير متاح
    }
  }, [storageKey])

  // Real average anchors the fill; hover / local pick preview on top of it.
  const shown = hovered || userRating || Math.round(rating)

  const handleRate = (stars: number) => {
    if (!user) {
      toast({
        title: 'سجّل الدخول',
        description: 'يجب تسجيل الدخول لتقييم التعريب',
        variant: 'destructive',
      })
      router.push('/login')
      return
    }
    setUserRating(stars)
    try {
      localStorage.setItem(storageKey, String(stars))
    } catch {
      // best-effort: يُحفظ في الذاكرة فقط
    }
    toast({
      title: 'شكراً لك على تقييمك بياناتنا',
      description: `قيّمت «${name}» بـ ${stars} من 5 — النجوم تقيّم بيانات الصفحة (العنوان والوصف هو محتوى لا تنسى تقييم التعريب ❣️)`,
      duration: 2500,
    })
  }

  return (
    <div
      className="mt-3 flex flex-wrap items-center gap-1.5 text-xs sm:gap-2"
      dir="rtl"
      aria-label="التقييم والمراجعات"
    >
      {/* العنوان — نص عادي بلون بارد */}
      <span className="me-2 text-xs font-semibold text-muted-foreground">التقييم والمراجعات</span>
      {/* Star strip - rendered only when real data exists (see call sites). */}
      {showStars && (
        <>
          {/* النجوم التفاعلية — متقاربة بدون صندوق، ترتفع عند الوقوف وتنزل عند المغادرة */}
          <div
            role="radiogroup"
            aria-label="قيّم التعريب بالنجوم"
            className="flex items-center select-none"
            onMouseLeave={() => setHovered(0)}
          >
            {[1, 2, 3, 4, 5].map((i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={userRating === i}
                aria-label={`قيّم ${i} ${i === 1 ? 'نجمة' : 'نجوم'}`}
                onMouseEnter={() => setHovered(i)}
                onFocus={() => setHovered(i)}
                onBlur={() => setHovered(0)}
                onClick={() => handleRate(i)}
                className="grid h-7 w-7 min-h-[44px] min-w-[44px] cursor-pointer place-items-center rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                style={{ marginInlineStart: '-12px' }}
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
      )}
      {/* قالب: الرقم — نفس تصميم الشارة القديمة */}
      <span className="inline-flex items-center rounded-md border border-border bg-secondary px-2 py-1 text-xs font-semibold tabular-nums">
        {ratingCount > 0 ? `${rating}/5 (${formatNumber(ratingCount)})` : 'لا تقييم بعد'}
      </span>
      {/* Recommend pill - rendered only when real data exists (see call sites). */}
      {showRecommend && (
        <>
          <span className="hidden h-3 w-px bg-border sm:block" aria-hidden />
          {/* قالب: التوصية — نفس ستايل الشارات */}
          <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-400">
            <ThumbsUp className="h-3.5 w-3.5" />
            {recommendPct}% يوصي به
          </span>
          <span className="hidden h-3 w-px bg-border sm:block" aria-hidden />
        </>
      )}
      {/* قالب: المراجعات */}
      <button
        type="button"
        onClick={onReadReviews}
        className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-md border border-border bg-secondary px-2.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
      >
        اقرأ المراجعات
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}
