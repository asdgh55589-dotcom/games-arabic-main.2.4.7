'use client'

import {
  Bookmark,
  CalendarDays,
  Download,
  Eye,
  FileArchive,
  Flag,
  History,
  Info,
  Loader2,
  Package,
  Star,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { memo, useEffect, useMemo, useState } from 'react'
import { BrokenCard } from '@/components/broken-card'
import { ErrorBoundary } from '@/components/error-boundary'
import { getModBadges, ModPerformanceBadge, ModTimeBadge } from '@/components/mod-badges'
import { ReportDialog } from '@/components/report-dialog'
import { useAuth } from '@/contexts/auth-context'
import { useBookmarks } from '@/contexts/bookmarks-context'
import { useToast } from '@/hooks/use-toast'
import { ApiError, apiFetch } from '@/lib/api-client'
import { FALLBACK_GAME_IMAGE } from '@/lib/constants'
import { formatNumber } from '@/lib/format'
import { getSectionIcon } from '@/lib/section-icons'
import type { ModSummary } from '@/lib/types'
import styles from './home.module.css'
import { getPlatformIdentity } from './platform-identity'

/**
 * بطاقة لعبة الصفحة الرئيسية — الغلاف من الحافة للحافة وهو البطل، الاسم
 * واضح تحته، شارة منصة صغيرة على الغلاف، والمواصفات الإضافية (الفريق،
 * التواريخ، الحجم، الإصدار، السلسلة، الأرقام) تظهر فوق البطاقة كلها عند
 * المرور أو التركيز بالكيبورد أو زر «المواصفات» على اللمس. نفس أفعال
 * بطاقة التعريب العامة: مفضلة + إبلاغ + رابط الناشر.
 */

function formatArDate(value: string | Date): string {
  return new Date(value).toLocaleDateString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

interface HomeGameCardProps {
  mod: ModSummary
  priority?: boolean
  /** بطاقة عريضة (أول بطاقة على الموبايل) — غلاف أعرض ونفس المحتوى */
  wide?: boolean
}

function HomeGameCardInner({ mod, priority = false, wide = false }: HomeGameCardProps) {
  const badges = useMemo(() => getModBadges(mod), [mod])
  const identity = getPlatformIdentity(mod.game?.platform)
  const PlatformIcon = getSectionIcon(
    identity.key === 'PC'
      ? 'PcIcon'
      : identity.key === 'NS'
        ? 'NintendoSwitchIcon'
        : identity.key === 'X360'
          ? 'Xbox360Icon'
          : identity.key === 'ANDROID'
            ? 'Smartphone'
            : 'PlayStationIcon',
  )
  const createdStr = useMemo(() => formatArDate(mod.createdAt), [mod.createdAt])
  const updatedStr = useMemo(() => formatArDate(mod.updatedAt), [mod.updatedAt])
  const showUpdated = new Date(mod.updatedAt).getTime() !== new Date(mod.createdAt).getTime()
  const title = mod.headline || mod.name

  const router = useRouter()
  const { isBookmarked, toggleBookmark, registerModIds } = useBookmarks()
  const { toast } = useToast()
  const { user } = useAuth()
  const [bookmarkPending, setBookmarkPending] = useState(false)
  const [specsOpen, setSpecsOpen] = useState(false)

  useEffect(() => {
    registerModIds([mod.id])
  }, [mod.id, registerModIds])

  const bookmarked = isBookmarked(mod.id)

  const handleBookmark = async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (bookmarkPending) return
    if (!user) {
      toast({
        title: 'سجّل الدخول',
        description: 'يجب تسجيل الدخول لحفظ المفضلة',
        variant: 'destructive',
      })
      router.push('/login')
      return
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 10_000)
    setBookmarkPending(true)
    try {
      if (bookmarked) {
        await apiFetch(`/api/bookmarks?modId=${mod.id}`, {
          method: 'DELETE',
          signal: controller.signal,
        })
        toggleBookmark(mod.id)
        toast({ title: 'تمت الإزالة من المفضلة', description: mod.name })
      } else {
        await apiFetch('/api/bookmarks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ modId: mod.id }),
          signal: controller.signal,
        })
        toggleBookmark(mod.id)
        toast({ title: 'تم الحفظ في المفضلة', description: mod.name })
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          toast({
            title: 'سجّل الدخول',
            description: 'انتهت الجلسة — سجّل الدخول ثم حاول مجدداً',
            variant: 'destructive',
          })
          router.push('/login')
        } else if (err.status === 409) {
          if (!bookmarked) toggleBookmark(mod.id)
          toast({ title: 'موجود بالفعل في المفضلة', description: mod.name })
        } else if (err.status === 429) {
          toast({
            title: 'حاول مرة أخرى لاحقاً',
            description: 'تجاوزت حد المحاولات',
            variant: 'destructive',
          })
        } else {
          toast({ title: 'خطأ', description: err.message, variant: 'destructive' })
        }
      } else if (err instanceof Error && err.name === 'AbortError') {
        toast({
          title: 'خطأ في الاتصال',
          description: 'انتهت المهلة — تحقق من اتصالك',
          variant: 'destructive',
        })
      } else {
        toast({ title: 'خطأ', description: 'حدث خطأ أثناء الحفظ', variant: 'destructive' })
      }
    } finally {
      clearTimeout(timeout)
      setBookmarkPending(false)
    }
  }

  const specs: Array<{ icon: typeof Users; label: string; value: string }> = [
    ...(mod.translationTeam ? [{ icon: Users, label: 'الفريق', value: mod.translationTeam }] : []),
    { icon: CalendarDays, label: 'النشر', value: createdStr },
    ...(showUpdated ? [{ icon: History, label: 'التحديث', value: updatedStr }] : []),
    ...(mod.fileSize ? [{ icon: FileArchive, label: 'الحجم', value: mod.fileSize }] : []),
    ...(mod.version ? [{ icon: Package, label: 'الإصدار', value: mod.version }] : []),
    ...(mod.series ? [{ icon: Package, label: 'السلسلة', value: mod.series }] : []),
    ...(mod.ratingCount > 0
      ? [
          {
            icon: Star,
            label: 'التقييم',
            value: `${mod.rating.toFixed(1)} (${formatNumber(mod.ratingCount)})`,
          },
        ]
      : []),
  ]

  return (
    <article
      data-specs-open={specsOpen}
      className={`${styles.gameCard} group relative flex h-full flex-col overflow-hidden rounded-md border border-border bg-card/95`}
    >
      {/* الغلاف — من الحافة للحافة */}
      <div
        className={`relative w-full overflow-hidden bg-muted ${wide ? 'aspect-[16/9]' : 'aspect-[4/3]'}`}
      >
        <Image
          src={mod.thumbnailUrl || mod.imageUrl || FALLBACK_GAME_IMAGE}
          alt={mod.name}
          fill
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 288px"
          quality={75}
          priority={priority}
          loading={priority ? undefined : 'lazy'}
          className="object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          onError={(e) => {
            const img = e.currentTarget as HTMLImageElement & { dataset: DOMStringMap }
            if (!img.dataset.fallback) {
              img.dataset.fallback = '1'
              img.src = FALLBACK_GAME_IMAGE
            } else {
              img.style.display = 'none'
            }
          }}
        />
        {/* شارة المنصة الصغيرة + شارة الوقت — أعلى البداية */}
        <div className="absolute start-2 top-2 z-20 flex flex-col items-start gap-1">
          <span className="inline-flex items-center gap-1.5 rounded-md bg-black/65 px-2 py-1 text-xs font-bold leading-none text-white backdrop-blur-sm">
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: identity.color }}
            />
            <PlatformIcon width={13} height={13} color="#fff" />
            <span dir="ltr">{identity.labelEn}</span>
          </span>
          <ModTimeBadge result={badges} />
          {mod.scheduledAt && mod.workflowStatus !== 'PUBLISHED' ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-600 bg-amber-400 px-1.5 py-0.5 text-xs font-bold leading-none text-amber-950">
              مجدول
            </span>
          ) : null}
        </div>
        <div className="absolute end-2 top-2 z-20">
          <ModPerformanceBadge result={badges} />
        </div>
        {/* زر المواصفات — مسار اللمس والكيبورد لطبقة المواصفات */}
        <button
          type="button"
          aria-expanded={specsOpen}
          aria-label={specsOpen ? `إخفاء مواصفات ${title}` : `عرض مواصفات ${title}`}
          onClick={() => setSpecsOpen((v) => !v)}
          className="absolute bottom-1 end-1 z-30 grid h-11 w-11 place-items-center rounded-md text-white transition-colors hover:bg-black/45"
        >
          <span className="grid h-8 w-8 place-items-center rounded-md bg-black/60 backdrop-blur-sm">
            {specsOpen ? <X className="h-4 w-4" /> : <Info className="h-4 w-4" />}
          </span>
        </button>
      </div>

      {/* الجسم — الاسم واضح، الفريق والتاريخ منظّمان، الأرقام بخط فاصل */}
      <div className="flex flex-1 flex-col gap-2 p-3">
        <h3 className="line-clamp-2 min-h-[2.6em] text-sm font-bold leading-[1.3] text-foreground">
          <Link
            href={`/mod/${mod.slug}`}
            className="transition-colors after:absolute after:inset-0 group-hover:text-primary"
          >
            {title}
          </Link>
        </h3>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {mod.translationTeam ? (
            <span className="inline-flex max-w-full items-center gap-1 font-semibold text-foreground/85">
              <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{mod.translationTeam}</span>
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {createdStr}
          </span>
        </div>
        <div className="mt-auto grid grid-cols-3 border-t border-border pt-2 text-xs font-bold text-foreground/90">
          <span className="flex items-center justify-center gap-1" title="التحميلات">
            <Download className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span className="tabular-nums">{formatNumber(mod.downloads)}</span>
            <span className="sr-only">تحميل</span>
          </span>
          <span
            className="flex items-center justify-center gap-1 border-s border-border"
            title="المشاهدات"
          >
            <Eye className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span className="tabular-nums">{formatNumber(mod.views)}</span>
            <span className="sr-only">مشاهدة</span>
          </span>
          <span
            className="flex items-center justify-center gap-1 border-s border-border"
            title="الإعجابات"
          >
            <ThumbsUp className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span className="tabular-nums">{formatNumber(mod.endorsements)}</span>
            <span className="sr-only">إعجاب</span>
          </span>
        </div>
      </div>

      {/* طبقة المواصفات — فوق البطاقة كلها عند المرور/التركيز/اللمس */}
      <div
        className={`${styles.cardSpecs} absolute inset-0 z-40 flex flex-col bg-black/88 p-3 text-white backdrop-blur-[2px]`}
      >
        <p className="line-clamp-2 pe-10 text-sm font-bold leading-[1.35]">{title}</p>
        {mod.game?.name ? (
          <p dir="ltr" className="mt-1 text-start text-xs font-semibold text-white/70">
            {mod.game.name}
          </p>
        ) : null}
        <dl className="mt-3 space-y-1.5 overflow-y-auto text-xs">
          {specs.map((spec) => (
            <div key={spec.label} className="flex items-center gap-2">
              <spec.icon className="h-3.5 w-3.5 shrink-0 text-white/60" aria-hidden="true" />
              <dt className="w-14 shrink-0 text-white/65">{spec.label}</dt>
              <dd dir="auto" className="min-w-0 truncate text-start font-bold">
                {spec.value}
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-auto flex items-center gap-2 border-t border-white/15 pt-2.5">
          <Link
            href={`/mod/${mod.slug}`}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-md bg-primary px-3 text-xs font-bold text-primary-foreground transition-opacity hover:opacity-90"
          >
            عرض التعريب
          </Link>
          <button
            type="button"
            onClick={handleBookmark}
            disabled={bookmarkPending}
            aria-pressed={bookmarked}
            aria-label={bookmarked ? 'إزالة من المفضلة' : 'حفظ في المفضلة'}
            title={bookmarked ? 'إزالة من المفضلة' : 'حفظ في المفضلة'}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-white/25 text-white transition-colors hover:bg-white/10"
          >
            {bookmarkPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Bookmark className={`h-4 w-4 ${bookmarked ? 'fill-current' : ''}`} />
            )}
          </button>
          <ReportDialog targetType="mod" targetId={mod.id}>
            <button
              type="button"
              aria-label="إبلاغ عن مشكلة"
              title="إبلاغ عن مشكلة"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-md border border-white/25 text-white transition-colors hover:bg-white/10"
            >
              <Flag className="h-4 w-4" />
            </button>
          </ReportDialog>
        </div>
        {mod.author ? (
          <button
            type="button"
            onClick={() => router.push(`/profile/${encodeURIComponent(mod.author.username)}`)}
            className="mt-2 inline-flex min-h-[44px] items-center gap-2 self-start rounded-md px-1 text-xs font-semibold text-white/80 transition-colors hover:text-white"
          >
            {mod.author.avatarUrl ? (
              <Image
                unoptimized
                width={20}
                height={20}
                src={mod.author.avatarUrl}
                alt=""
                loading="lazy"
                className="h-5 w-5 rounded-full object-cover"
                onError={(e) => {
                  ;(e.currentTarget as HTMLImageElement).style.display = 'none'
                }}
              />
            ) : null}
            الناشر: {mod.author.username}
          </button>
        ) : null}
      </div>
    </article>
  )
}

const MemoHomeGameCardInner = memo(HomeGameCardInner)

export function HomeGameCard(props: HomeGameCardProps) {
  return (
    <ErrorBoundary label="home game card" fallback={<BrokenCard />}>
      <MemoHomeGameCardInner {...props} />
    </ErrorBoundary>
  )
}

export function HomeGameCardSkeleton({ wide = false }: { wide?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="flex h-full flex-col overflow-hidden rounded-md border border-border bg-card"
    >
      <div className={`w-full animate-pulse bg-muted ${wide ? 'aspect-[16/9]' : 'aspect-[4/3]'}`} />
      <div className="flex flex-col gap-2 p-3">
        <div className="h-4 w-3/4 animate-pulse rounded bg-muted" />
        <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
        <div className="mt-1 grid grid-cols-3 border-t border-border pt-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex justify-center">
              <div className="h-3 w-8 animate-pulse rounded bg-muted" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
