'use client'

import {
  Bookmark,
  Bug,
  Calendar,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Download,
  Eye,
  FileArchive,
  FileText,
  Flag,
  FolderOpen,
  Gamepad2,
  Globe,
  HardDrive,
  Hash,
  Heart,
  Image as ImageIcon,
  Layers,
  Languages,
  MessageSquare,
  Play,
  Rocket,
  Shield,
  Smartphone,
  Tag,
  ThumbsUp,
  User,
  Users,
  Youtube,
  Zap,
} from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { MarkdownRenderer } from '@/components/markdown-renderer'
import { ChangelogDisplay } from '@/components/changelog-display'
import { ModCard, ModCardSkeleton } from '@/components/mod-card'
import { ModComments } from '@/components/mod-comments'
import { CommentSectionBeacon } from '@/components/comment-section-beacon'
import { ModDownloadSection } from '@/components/mod-download-section'
import { ModGallery } from '@/components/mod-gallery'
import { ModTranslationTeam } from '@/components/mod-translation-team'
import { ModVideos } from '@/components/mod-videos'
import { ReportDialog } from '@/components/report-dialog'
import { RateReviewBar } from '@/components/rate-review-bar'
import { useAuth } from '@/contexts/auth-context'
import { useBookmarks } from '@/contexts/bookmarks-context'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useFetch } from '@/hooks/use-fetch'
import { useToast } from '@/hooks/use-toast'
import { ApiError, apiFetch } from '@/lib/api-client'
import { FALLBACK_GAME_IMAGE } from '@/lib/constants'
import { PLATFORM_COLORS, PLATFORM_KEY_MAP } from '@/lib/constants/platforms'
import { formatArabicDate, formatNumber, parseGalleryUrls, parseTags } from '@/lib/format'
import {
  getDisplaySummary,
  getSeriesDisplay,
  getTeamDisplay,
  shouldShowScheduledBanner,
} from '@/lib/mod-detail-helpers'
import { getModTitles } from '@/lib/platform-titles'
import type { EndorseResponse, ModDetail, ModSummary } from '@/lib/types'

interface PaginatedModsResponse {
  data: ModSummary[]
  pagination: { page: number; limit: number; total: number; totalPages: number }
}

/** Icons per platform-title key — original colors. */
const MOBILE_TITLE_ICONS: Record<string, { Icon: typeof Gamepad2; color: string }> = {
  title: { Icon: Gamepad2, color: 'text-blue-500' },
  titleAr: { Icon: Languages, color: 'text-emerald-500' },
  method: { Icon: User, color: 'text-violet-500' },
  type: { Icon: Shield, color: 'text-purple-500' },
  content: { Icon: Globe, color: 'text-sky-500' },
  releaseDate: { Icon: Calendar, color: 'text-cyan-500' },
  size: { Icon: FileArchive, color: 'text-rose-500' },
  gameId: { Icon: Hash, color: 'text-amber-500' },
  cusa: { Icon: Hash, color: 'text-amber-500' },
  ppsa: { Icon: Hash, color: 'text-amber-500' },
  titleId: { Icon: Hash, color: 'text-amber-500' },
  mediaId: { Icon: HardDrive, color: 'text-slate-500' },
  format: { Icon: FolderOpen, color: 'text-orange-500' },
  firmware: { Icon: Cpu, color: 'text-indigo-500' },
  gameUpdate: { Icon: Tag, color: 'text-amber-500' },
  device: { Icon: Smartphone, color: 'text-teal-500' },
  compat: { Icon: CheckCircle, color: 'text-teal-500' },
  installType: { Icon: FileText, color: 'text-sky-500' },
  cpu: { Icon: Cpu, color: 'text-indigo-500' },
  gameVersion: { Icon: Tag, color: 'text-amber-500' },
  minAndroid: { Icon: Smartphone, color: 'text-green-500' },
}

interface NeighborLink {
  slug: string
  name: string
  headline?: string | null
}

export function ModDetailMobile({
  mod,
  relatedData: relatedDataProp,
  relatedLoading: relatedLoadingProp,
  neighborsData: neighborsDataProp,
}: {
  mod: ModDetail
  relatedData?: PaginatedModsResponse | null
  relatedLoading?: boolean
  neighborsData?: {
    data: { previous: NeighborLink | null; next: NeighborLink | null }
  } | null
}) {
  const router = useRouter()
  const { toast } = useToast()
  const gallery = parseGalleryUrls(mod.galleryUrls)
  const tags = parseTags(mod.tags)
  const displaySummary = getDisplaySummary(mod)
  const seriesDisplay = getSeriesDisplay(mod as any)
  const teamDisplay = getTeamDisplay(mod as any)
  const bannerImage = mod.imageUrl || gallery[0] || FALLBACK_GAME_IMAGE
  const platformKey = mod?.game?.platform ? PLATFORM_KEY_MAP[mod.game.platform.toUpperCase()] : null
  const platformColor = platformKey ? PLATFORM_COLORS[platformKey] : undefined
  const [userReaction, setUserReaction] = useState<string | null>(null)
  const [reactions, setReactions] = useState<{ fire: number; sparkle: number; thumbsup: number; thumbsdown: number }>({ fire: 0, sparkle: 0, thumbsup: 0, thumbsdown: 0 })
  const [hasReported, setHasReported] = useState(false)
  const { isBookmarked, toggleBookmark, registerModIds } = useBookmarks()
  const { user } = useAuth()
  const [bookmarkPending, setBookmarkPending] = useState(false)

  useEffect(() => {
    registerModIds([mod.id])
  }, [mod.id, registerModIds])

  const bookmarked = isBookmarked(mod.id)

  const handleBookmark = async () => {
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
        toast({ title: 'خطأ', description: 'تعذّر حفظ المفضلة', variant: 'destructive' })
      }
    } finally {
      clearTimeout(timeout)
      setBookmarkPending(false)
    }
  }

  const hasVideos = useMemo(
    () => (mod.videoGroups || []).some((g) => (g.videos || []).length > 0),
    [mod.videoGroups],
  )

  const scrollToVideos = () => {
    document
      .getElementById('section-videos')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const compatLabel = mod.gameUpdateVersion || mod.gameVersion || mod.systemFirmware || null
  const isOfficial = (mod.translationType || '').toLowerCase() === 'official'

  /** ===== معاينة تصميم فقط (Mock) — بدون API حقيقي، تُحذف أو تُربط بعد الاتفاق ===== */
  const DESIGN_PREVIEW = {
    enabled: false,
    recommendPct: 94,
  } as const
  // Shown only when real data exists.
  const recommendPct = mod.recommendPct
  const showRecommendPill = typeof recommendPct === 'number' && Number.isFinite(recommendPct)
  // Shown only when real data exists.
  const showRatingStars = (mod.ratingCount ?? 0) > 0 && (mod.rating ?? 0) > 0
  // Unified on useAuth() (SWR-cached, deduped) — no extra /api/auth/me request.
  const viewer = user ? { id: user.id, role: user.role } : null
  const showScheduled =
    shouldShowScheduledBanner(mod as any) &&
    !!viewer &&
    (viewer.id === mod.author?.id ||
      ['moderator', 'manager', 'admin', 'owner'].includes(viewer.role))

  const relatedUrl = useMemo(() => {
    if (!mod?.game?.slug) return null
    return `/api/games/${mod.game.slug}/mods?sort=downloads&limit=6`
  }, [mod?.game?.slug])
  // Dedupe guard: when embedded in ModDetailPage the parent already fetches the
  // same URL — reuse its result instead of firing a second request.
  // (Standalone usage still fetches: props are simply left undefined.)
  const hasRelatedProp = relatedDataProp !== undefined
  const { data: relatedDataFetched, loading: relatedLoadingFetched } =
    useFetch<PaginatedModsResponse>(hasRelatedProp ? null : relatedUrl, [
      hasRelatedProp ? null : relatedUrl,
    ])
  const relatedData = hasRelatedProp ? relatedDataProp : relatedDataFetched
  const relatedLoading = relatedLoadingProp ?? relatedLoadingFetched
  const filteredRelated = relatedData?.data?.filter((m) => m.id !== mod.id).slice(0, 4) || []

  // Neighbor navigation via the lightweight endpoint (2 rows, circular).
  const neighborsUrl = useMemo(() => {
    if (!mod?.slug) return null
    return `/api/mods/${mod.slug}/neighbors`
  }, [mod?.slug])
  const hasNeighborsProp = neighborsDataProp !== undefined
  const { data: neighborsDataFetched } = useFetch<{
    data: { previous: NeighborLink | null; next: NeighborLink | null }
  }>(hasNeighborsProp ? null : neighborsUrl, [hasNeighborsProp ? null : neighborsUrl])
  const neighborsData = hasNeighborsProp ? neighborsDataProp : neighborsDataFetched
  const prevMod = neighborsData?.data?.previous ?? null
  const nextMod = neighborsData?.data?.next ?? null

  useEffect(() => {
    if (!mod?.slug) return
    try {
      if (localStorage.getItem(`ga_reported_mod_${mod.id}`) === '1') setHasReported(true)
    } catch {
      // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort mod detail mobile operation
    }
    fetch(`/api/mods/${mod.slug}/endorse`)
      .then((r) => r.json())
      .then((j) => {
        if (j?.data) {
          setUserReaction(j.data.reaction ?? null)
          if (j.data.reactions) setReactions(j.data.reactions)
        }
      })
      .catch(() => {})
  }, [mod?.slug, mod?.id])

  useEffect(() => {
    if (mod?.reactions) {
      const allZero = reactions.fire === 0 && reactions.sparkle === 0 && reactions.thumbsup === 0 && reactions.thumbsdown === 0
      if (allZero) setReactions(mod.reactions)
    }
  }, [mod?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const onReact = async (reaction: string) => {
    if (!viewer) {
      toast({
        title: 'سجّل الدخول',
        description: 'يجب تسجيل الدخول للإعجاب',
        variant: 'destructive',
      })
      router.push('/login')
      return
    }
    try {
      const result = await apiFetch<EndorseResponse>(`/api/mods/${mod.slug}/endorse`, {
        method: 'POST',
        body: JSON.stringify({ reaction }),
      })
      setUserReaction(result.data.reaction)
      setReactions(result.data.reactions)
      if (result.data.reaction === null) {
        toast({ title: 'تم إلغاء التأييد', description: 'تمت إزالة إعجابك' })
      } else {
        toast({ title: 'تم التأييد', description: 'شكراً لدعمك لمؤلف هذا التعريب' })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'تعذر تحديث الإعجاب'
      toast({ title: 'خطأ', description: message, variant: 'destructive' })
    }
  }

  return (
    <div className="lg:hidden" dir="rtl">
      {/* ===== Wide image — حدود مكبرة + breadcrumb فوق الصورة + بوستر تحت المسار يمين ===== */}
      <div className="relative">
        <div className="overflow-hidden border-y border-border bg-card">
          <div
            className="relative aspect-[16/11] overflow-hidden bg-muted"
            style={{
              maskImage:
                'linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 5%, rgba(0,0,0,1) 95%, rgba(0,0,0,0) 100%), linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 9%, rgba(0,0,0,1) 91%, rgba(0,0,0,0) 100%)',
              WebkitMaskImage:
                'linear-gradient(to right, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 5%, rgba(0,0,0,1) 95%, rgba(0,0,0,0) 100%), linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 9%, rgba(0,0,0,1) 91%, rgba(0,0,0,0) 100%)',
              maskComposite: 'intersect',
              WebkitMaskComposite: 'source-in',
            }}
          >
            {bannerImage ? (
              <>
                <img
                  src={bannerImage}
                  alt={mod.name}
                  className="h-full w-full scale-[1.06] object-cover"
                  fetchPriority="high"
                  width={1200}
                  height={630}
                  onError={(e) => {
                    const target = e.currentTarget as HTMLImageElement & {
                      dataset: DOMStringMap
                    }
                    if (!target.dataset.fallback) {
                      target.dataset.fallback = '1'
                      target.src = FALLBACK_GAME_IMAGE
                    } else {
                      target.style.display = 'none'
                    }
                  }}
                />
                {/* ضباب أزرق 60% فوق البنر */}
                <div
                  className="absolute inset-0 bg-[#0B2A4A]/60 backdrop-blur-[1.5px]"
                  aria-hidden
                />
                {/* تدرج سفلي للقراءة */}
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(to bottom, rgba(4,18,34,0.10) 0%, rgba(4,18,34,0.05) 35%, transparent 55%, rgba(0,0,0,0.55) 100%)',
                  }}
                  aria-hidden
                />
              </>
            ) : (
              <div className="flex h-full w-full items-center justify-center text-muted-foreground/40">
                <ImageIcon className="h-8 w-8 min-h-[44px] min-w-[44px]" />
              </div>
            )}
          </div>
        </div>
        {/* Breadcrumb over image — single line, truncated, never wraps */}
        <nav
          className="absolute inset-x-2 top-2 z-20 flex flex-nowrap items-center gap-1 overflow-hidden text-[11px] sm:text-xs text-white/85"
          aria-label="مسار التنقل"
        >
          <button
            onClick={() => router.back()}
            className="inline-flex shrink-0 items-center justify-center h-7 w-7 min-h-[44px] min-w-[44px] sm:h-8 sm:w-8 rounded-md bg-[#0B2A4A]/90 backdrop-blur-sm border border-white/10 transition-all hover:bg-[#0B2A4A] hover:text-foreground hover:border-white/20 cursor-pointer"
            aria-label="العودة للصفحة السابقة"
          >
            <ChevronRight className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-1 px-2 py-1 rounded-md bg-[#0B2A4A]/90 backdrop-blur-sm border border-white/10 transition-all hover:bg-[#0B2A4A] hover:text-foreground hover:border-white/20"
          >
            <span className="text-[8px] sm:text-[10px] opacity-60">«</span>
            الرئيسية
          </Link>
          <span className="shrink-0 text-primary/60 text-[10px]">‹</span>
          <Link
            href={`/platform/${mod.game.platform}`}
            className="inline-flex shrink-0 items-center gap-1 px-2 py-1 rounded-md bg-[#0B2A4A]/90 backdrop-blur-sm border border-white/10 transition-all hover:bg-[#0B2A4A] hover:border-white/20 whitespace-nowrap"
            style={{ color: platformColor }}
          >
            ARABIC {mod.game.platform}
          </Link>
          <span className="shrink-0 text-primary/60 text-[10px]">‹</span>
          <span className="min-w-0 flex-1 truncate inline-flex items-center gap-1 px-2 py-1 rounded-md bg-primary border border-primary text-xs font-bold text-primary-foreground">
            {(mod as { headline?: string }).headline || mod.name}
          </span>
        </nav>
        {/* البوستر — تحت المسار مباشرة، أقصى اليمين (start في RTL) */}
        <div className="absolute start-3 top-[58px] z-10 w-[92px] sm:w-[108px]">
          <div className="relative aspect-[2/3] overflow-hidden border-[2px] border-border bg-secondary shadow-[2px_2px_0_0_var(--border)]">
            {(mod.thumbnailUrl || mod.imageUrl) ? (
              <img
                src={mod.thumbnailUrl || mod.imageUrl}
                alt={mod.name}
                className="h-full w-full object-cover"
                loading="lazy"
                onError={(e) => {
                  const target = e.currentTarget as HTMLImageElement & {
                    dataset: DOMStringMap
                  }
                  if (!target.dataset.fallback) {
                    target.dataset.fallback = '1'
                    target.src = FALLBACK_GAME_IMAGE
                  } else {
                    target.style.display = 'none'
                  }
                }}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1">
                <Gamepad2 className="h-6 w-6 text-muted-foreground/40" />
              </div>
            )}
            {mod.game?.platform && (
              <span
                className="absolute top-1 start-1 inline-flex items-center rounded-none border border-black/50 px-1 py-px text-[8px] font-black uppercase leading-none text-white"
                style={{ background: platformColor || 'var(--primary)' }}
              >
                {mod.game.platform}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* زر التريلر تحت البوستر */}
      {hasVideos && (
        <div className="mx-2 mt-2">
          <button
            onClick={scrollToVideos}
            className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-none border-[2px] border-border bg-card py-2.5 text-xs font-black text-foreground shadow-[1px_1px_0_0_var(--border)] transition-all hover:bg-accent"
            aria-label="التريلر لـ التعريب"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            التريلر لـ التعريب
          </button>
        </div>
      )}

      {/* ===== العنوان + الملخص + الشارات (3a/3d/3i/3j/3k) ===== */}
      <div className="mx-2 mt-2 rounded-none border-[2px] border-border bg-card px-3 py-3 shadow-[1px_1px_0_0_var(--border)]">
        <p className="text-[10px] font-black tracking-wide text-primary">
          {mod.game.platform} • {mod.name} • v{mod.version}
        </p>
        <h1 className="mt-0.5 text-lg font-black leading-snug text-foreground">
          {(mod as { headline?: string }).headline || mod.name}
        </h1>
        {/* شريط التقييم والمراجعات — نجوم تفاعلية */}
        <RateReviewBar
          slug={mod.slug}
          name={mod.name}
          rating={mod.rating ?? 0}
          ratingCount={mod.ratingCount ?? 0}
          recommendPct={recommendPct}
          showStars={showRatingStars}
          showRecommend={showRecommendPill}
          viewerRole={viewer?.role}
          onReadReviews={() =>
            document
              .getElementById('section-comments')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        />
        {displaySummary !== '' && (
          <p className="mt-1.5 text-[13px] font-medium leading-[1.8] text-foreground/90">
            {displaySummary}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="outline" className="text-[11px] font-black tabular-nums">
            v{mod.version}
          </Badge>
          {mod.category?.name && (
            <Badge variant="secondary" className="text-[11px] font-bold">
              {mod.category.name}
            </Badge>
          )}
          {isOfficial ? (
            <Link
              href={`/platform/${(mod as any).sectionRelation?.key || mod.game.platform}?official=official`}
              className="shrink-0"
            >
              <Badge
                variant="outline"
                className="border-emerald-500/30 bg-emerald-500/10 text-[11px] font-black hover:underline cursor-pointer"
              >
                تعريب رسمي
              </Badge>
            </Link>
          ) : (
            <Link
              href={`/platform/${(mod as any).sectionRelation?.key || mod.game.platform}?official=unofficial`}
              className="shrink-0"
            >
              <Badge
                variant="outline"
                className="border-muted-foreground/30 bg-muted/40 text-[11px] font-black hover:underline cursor-pointer"
              >
                تعريب غير رسمي
              </Badge>
            </Link>
          )}
          {(mod as any).sectionRelation?.name && (
            <Link href={`/platform/${(mod as any).sectionRelation.key}`} className="shrink-0">
              <Badge variant="secondary" className="text-[11px] font-bold hover:underline">
                {(mod as any).sectionRelation.name}
              </Badge>
            </Link>
          )}
        </div>
        {tags.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {tags.map((t) => (
              <Badge key={t} variant="outline" className="text-[11px] font-bold">
                #{t}
              </Badge>
            ))}
          </div>
        )}
        {compatLabel && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2">
            <span className="inline-flex h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
            <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
              يتطلب نسخة اللعبة: {compatLabel}
            </span>
          </div>
        )}
        {showScheduled && (
          <div className="mt-2 inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-700 dark:text-amber-400">
            <span aria-hidden>⏰</span>
            <span>مجدول للنشر في: {formatArabicDate((mod as any).scheduledAt)}</span>
          </div>
        )}
        {(mod as any).isOriginalWork === false && (
          <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2">
            <span className="inline-flex h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
            <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">
              منشور من مصدر خارجي
            </span>
            {(mod as any).originalAuthor && (
              <span className="text-[11px] text-muted-foreground">
                • {(mod as any).originalAuthor}
              </span>
            )}
            {(mod as any).originalSource && (
              <span className="max-w-full truncate text-[11px] text-muted-foreground">
                — {(mod as any).originalSource}
              </span>
            )}
          </div>
        )}
      </div>

      {/* ===== صندوق المعلومات — عناوين حسب المنصة بنفس تصميم حقول المرجع ===== */}
      <div className="mx-2 mt-6 rounded-none border-[2px] border-border bg-card p-2 shadow-[1px_1px_0_0_var(--border)]">
        <div className="flex flex-wrap gap-x-1.5 gap-y-4">
          {getModTitles(mod, formatArabicDate).map((item) => {
            const meta = MOBILE_TITLE_ICONS[item.key] || MOBILE_TITLE_ICONS.title
            const { Icon } = meta
            return (
              <div
                key={item.key}
                className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-gray-100 px-2.5 py-1.5 text-[11px] dark:bg-gray-800"
                title={`${item.label}: ${item.value}`}
              >
                <Icon className={`h-3 w-3 shrink-0 ${meta.color}`} />
                <span className="shrink-0 font-normal text-muted-foreground">{item.label}</span>
                <span className="shrink-0 text-muted-foreground/50">/</span>
                <span className="min-w-0 truncate font-bold text-foreground">{item.value}</span>
              </div>
            )
          })}
        </div>
      </div>

      {/* ===== Stats grid 3×2 — النشر / مشاهدات / تحميلات / لايكات / الفريق / سلسلة ===== */}
      <div className="mx-4 mt-1 grid grid-cols-2 gap-1.5 sm:gap-1.5">
        <div className="flex items-center gap-1.5 overflow-hidden rounded-none border-[2px] border-border bg-card px-2 py-1.5 shadow-[2px_2px_0_0_var(--border)]">
          <span className="grid h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-none border border-border bg-cyan-500/10 text-cyan-500 shadow-[1px_1px_0_0_var(--border)]">
            <Calendar className="h-3 w-3" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[9px] font-black tracking-widest text-foreground/60">النشر</div>
            <div className="truncate text-[11px] font-black leading-none text-foreground">
              {formatArabicDate(mod.releaseDate)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-hidden rounded-none border-[2px] border-border bg-card px-2 py-1.5 shadow-[2px_2px_0_0_var(--border)]">
          <span className="grid h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-none border border-border bg-emerald-500/10 text-emerald-500 shadow-[1px_1px_0_0_var(--border)]">
            <Eye className="h-3 w-3" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[9px] font-black tracking-widest text-foreground/60">مشاهدات</div>
            <div className="text-[11px] font-black tabular-nums leading-none text-foreground">
              {formatNumber(mod.views ?? 0)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-hidden rounded-none border-[2px] border-border bg-card px-2 py-1.5 shadow-[2px_2px_0_0_var(--border)]">
          <span className="grid h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-none border border-border bg-sky-500/10 text-sky-500 shadow-[1px_1px_0_0_var(--border)]">
            <Download className="h-3 w-3" />
          </span>
          <div className="min-w-0 flex-1">
            <div
              className="truncate text-[9px] font-black tracking-widest text-foreground/60"
              title="كل الملفات"
            >
              إجمالي التحميلات
            </div>
            <div className="text-[11px] font-black tabular-nums leading-none text-foreground">
              {formatNumber(mod.downloads ?? 0)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-hidden rounded-none border-[2px] border-border bg-card px-2 py-1.5 shadow-[2px_2px_0_0_var(--border)]">
          <span className="grid h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-none border border-border bg-primary/10 text-primary shadow-[1px_1px_0_0_var(--border)]">
            <ThumbsUp className="h-3 w-3" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[9px] font-black tracking-widest text-foreground/60">لايكات</div>
            <div className="text-[11px] font-black tabular-nums leading-none text-foreground">
              {formatNumber(mod.endorsements ?? 0)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-hidden rounded-none border-[2px] border-border bg-card px-2 py-1.5 shadow-[2px_2px_0_0_var(--border)]">
          <span className="grid h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-none border border-border bg-indigo-500/10 text-indigo-500 shadow-[1px_1px_0_0_var(--border)]">
            <Users className="h-3 w-3" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[9px] font-black tracking-widest text-foreground/60">الفريق</div>
            <div className="truncate text-[11px] font-black leading-none text-foreground">
              {teamDisplay ? (
                <Link href={teamDisplay.href} className="hover:underline">
                  {teamDisplay.name}
                </Link>
              ) : (
                '—'
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-hidden rounded-none border-[2px] border-border bg-card px-2 py-1.5 shadow-[2px_2px_0_0_var(--border)]">
          <span className="grid h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-none border border-border bg-orange-500/10 text-orange-500 shadow-[1px_1px_0_0_var(--border)]">
            <Layers className="h-3 w-3" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[9px] font-black tracking-widest text-foreground/60">سلسلة</div>
            <div className="truncate text-[11px] font-black leading-none text-foreground">
              {seriesDisplay ? (
                <Link href={seriesDisplay.href} className="hover:underline">
                  {seriesDisplay.name}
                </Link>
              ) : (
                '—'
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ===== أزرار قصاد بعض: لايكات / حفظ / إبلاغ — مصغر ===== */}
      <div className="mx-4 mt-3 flex flex-wrap gap-0 sm:gap-0">
        {(['fire', 'sparkle', 'thumbsup', 'thumbsdown'] as const).map((r) => {
          const emoji = r === 'fire' ? '🔥' : r === 'sparkle' ? '✨' : r === 'thumbsup' ? '👍' : '👎'
          const label = r === 'fire' ? 'ممتاز' : r === 'sparkle' ? 'جيد جداً' : r === 'thumbsup' ? 'يصلح' : 'لا يُنصح'
          const count = reactions[r]
          const active = userReaction === r
          return (
            <Button
              key={r}
              onClick={() => onReact(r)}
              className={`flex items-center justify-center gap-1.5 rounded-none border-[2px] py-2.5 text-xs font-black shadow-[2px_2px_0_0_var(--border)] transition-all ${
                active
                  ? 'bg-primary text-white border-primary'
                  : 'bg-card text-foreground border-border hover:bg-accent'
              }`}
            >
              <span className="text-base leading-none">{emoji}</span>
              <span className="tabular-nums">{formatNumber(count)}</span>
              <span className="sr-only">{label}</span>
            </Button>
          )
        })}
        {mod?.trailerUrl && (
          <Button
            onClick={() => window.open(mod.trailerUrl!, '_blank', 'noopener,noreferrer')}
            className="flex items-center justify-center gap-1.5 rounded-none border-[2px] py-2.5 text-xs font-black shadow-[2px_2px_0_0_var(--border)] transition-all bg-card text-foreground border-border hover:bg-accent"
          >
            <Play className="h-3.5 w-3.5" />
            تريلر
          </Button>
        )}
        {mod?.supportUrl && (
          <Button
            onClick={() => window.open(mod.supportUrl!, '_blank', 'noopener,noreferrer')}
            className="flex items-center justify-center gap-1.5 rounded-none border-[2px] py-2.5 text-xs font-black shadow-[2px_2px_0_0_var(--border)] transition-all bg-rose-600 text-white border-rose-600"
          >
            <Heart className="h-3.5 w-3.5 fill-current" />
            دعم الفريق
          </Button>
        )}
        <Button
          onClick={handleBookmark}
          disabled={bookmarkPending}
          className={`flex items-center justify-center gap-1.5 rounded-none border-[2px] py-2.5 text-xs font-black shadow-[2px_2px_0_0_var(--border)] transition-all disabled:opacity-60 ${
            bookmarked
              ? 'bg-amber-500 text-white border-amber-500'
              : 'bg-card text-foreground border-border hover:bg-accent'
          }`}
          aria-label={bookmarked ? 'إزالة من المفضلة' : 'حفظ في المفضلة'}
        >
          <Bookmark className={`h-3.5 w-3.5 ${bookmarked ? 'fill-current' : ''}`} />
          {bookmarked ? 'محفوظ' : 'حفظ'}
        </Button>
        {hasReported ? (
          <Button
            disabled
            className="flex items-center justify-center gap-1.5 rounded-none border-[2px] border-green-600/30 bg-green-600/10 py-2.5 text-xs font-black text-green-600 shadow-[2px_2px_0_0_var(--border)] opacity-100 touch-manipulation"
          >
            <Flag className="h-3.5 w-3.5" />
            تم البلاغ
          </Button>
        ) : (
          <ReportDialog
            targetType="mod"
            targetId={mod.id}
            onSuccess={() => {
              setHasReported(true)
              try {
                localStorage.setItem(`ga_reported_mod_${mod.id}`, '1')
              } catch {
                // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort mod detail mobile operation
              }
            }}
          >
            <Button
              variant="outline"
              className="flex w-full items-center justify-center gap-1.5 rounded-none border-[2px] border-border bg-card py-2.5 text-xs font-black shadow-[2px_2px_0_0_var(--border)] hover:bg-accent touch-manipulation"
            >
              <Flag className="h-3.5 w-3.5" />
              إبلاغ
            </Button>
          </ReportDialog>
        )}
      </div>

      {/* ===== OPEN stacked sections — نفس تبويبات الكمبيوتر بنفس الترتيب — مدمجة وقابلة للطي ===== */}
      <div id="mobile-details" className="mt-2 space-y-2.5 px-2 pb-6">
        {/* الوصف */}
        <CollapsibleCard
          id="desc"
          title="الوصف"
          icon={<FileText className="h-3.5 w-3.5" />}
          iconBg="bg-emerald-500/10 text-emerald-500"
          defaultOpen
        >
          {mod.description ? (
            <MarkdownRenderer content={mod.description} />
          ) : (
            <p className="text-xs text-muted-foreground">لا يوجد وصف متاح.</p>
          )}
        </CollapsibleCard>

        {/* سجل التغييرات */}
        <CollapsibleCard
          id="changelog"
          title="سجل التغييرات"
          icon={<Clock className="h-3.5 w-3.5" />}
          iconBg="bg-amber-500/10 text-amber-500"
        >
          <div className="mb-3 flex items-center gap-2 rounded-lg border border-border/60 bg-card/40 px-3 py-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-primary/10 text-primary">
              <Tag className="h-3.5 w-3.5" />
            </span>
            <span className="text-[11px] font-bold text-foreground/80">الإصدار الحالي</span>
            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-black tabular-nums text-primary">
              v{mod.version}
            </span>
          </div>
          {(mod as any).changelogs && (mod as any).changelogs.length > 0 ? (
            <ChangelogDisplay changelogs={(mod as any).changelogs} />
          ) : mod.changelog ? (
            <MarkdownRenderer content={mod.changelog} />
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/40 px-2 py-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-emerald-500/10 text-emerald-500">
                  <Rocket className="h-3.5 w-3.5" />
                </span>
                <span className="text-[11px] font-bold leading-snug text-foreground">
                  الإصدار الأول العام
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/40 px-2 py-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-sky-500/10 text-sky-500">
                  <Shield className="h-3.5 w-3.5" />
                </span>
                <span className="text-[11px] font-bold leading-snug text-foreground">
                  إصلاحات توافق مع التعديلات الشائعة
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/40 px-2 py-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-amber-500/10 text-amber-500">
                  <Zap className="h-3.5 w-3.5" />
                </span>
                <span className="text-[11px] font-bold leading-snug text-foreground">
                  تحسينات في الأداء للأجهزة الضعيفة
                </span>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/40 px-2 py-2">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-rose-500/10 text-rose-500">
                  <Bug className="h-3.5 w-3.5" />
                </span>
                <span className="text-[11px] font-bold leading-snug text-foreground">
                  إصلاح أخطاء أبلغ عنها المجتمع
                </span>
              </div>
            </div>
          )}
        </CollapsibleCard>

        {/* طريقة التركيب */}
        <CollapsibleCard
          id="install"
          title="طريقة التركيب"
          icon={<Shield className="h-3.5 w-3.5" />}
          iconBg="bg-purple-500/10 text-purple-500"
        >
          {(mod as any).installGuide && (mod as any).installGuide.trim() !== '' ? (
            <MarkdownRenderer content={(mod as any).installGuide} />
          ) : (
            <div className="space-y-2 text-xs leading-relaxed">
              <p className="font-bold">
                1. حمّل ملف التعريب بصيغة .{mod.fileFormat} بحجم {mod.fileSize}
              </p>
              <p>2. استخدم WinRAR / 7-Zip لاستخراج الملفات في مجلد مؤقت.</p>
              <p>3. انسخ الملفات إلى مجلد اللعبة الرئيسي.</p>
              <p>4. فعّل العربية من إعدادات اللغة وأعد تشغيل اللعبة.</p>
            </div>
          )}
        </CollapsibleCard>

        {/* فريق التعريب */}
        <CollapsibleCard
          id="team"
          title="فريق التعريب"
          icon={<Users className="h-3.5 w-3.5" />}
          iconBg="bg-indigo-500/10 text-indigo-500"
        >
          <ModTranslationTeam
            teamMembers={mod.teamMembers || []}
            contactLinks={mod.contactLinks || []}
          />
          {/* زر دعم الفريق — معاينة تصميم فقط (Mock) */}
          {DESIGN_PREVIEW.enabled && (
            <button
              onClick={() =>
                toast({
                  title: 'معاينة تصميم فقط',
                  description: 'زر الدعم سيُفعّل بعد الاتفاق على التصميم',
                })
              }
              className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-none border-[2px] border-amber-500 bg-amber-500/10 py-2.5 text-xs font-black text-amber-700 shadow-[2px_2px_0_0_var(--border)] transition-all hover:bg-amber-500/20 dark:text-amber-400 cursor-pointer"
              aria-label="ادعم فريق التعريب (معاينة تصميم)"
            >
              <Heart className="h-3.5 w-3.5 fill-current" />
              ادعم الفريق
            </button>
          )}
        </CollapsibleCard>

        {/* معرض الصور */}
        <CollapsibleCard
          id="images"
          title={`معرض الصور (${gallery.length})`}
          icon={<ImageIcon className="h-3.5 w-3.5" />}
          iconBg="bg-primary/10 text-primary"
          defaultOpen
        >
          <ModGallery images={gallery.length > 0 ? gallery : [mod.imageUrl]} modName={mod.name} />
        </CollapsibleCard>

        {/* فيديوهات */}
        <CollapsibleCard
          id="videos"
          title="فيديوهات"
          icon={<Youtube className="h-3.5 w-3.5" />}
          iconBg="bg-red-500/10 text-red-500"
        >
          <ModVideos videoGroups={mod.videoGroups || []} />
        </CollapsibleCard>

        {/* التحميل */}
        <CollapsibleCard
          id="files"
          title="التحميل"
          icon={<Download className="h-3.5 w-3.5" />}
          iconBg="bg-sky-500/10 text-sky-500"
          defaultOpen
        >
          <ModDownloadSection
            files={mod.files || []}
            modSlug={mod.slug}
            siteLinks={mod.siteLinks || []}
            extrasLabel={mod.extrasLabel ?? null}
          />
        </CollapsibleCard>

        {/* تبويبات مخصصة */}
        {mod.customTabs?.map((ct) => (
          <CollapsibleCard
            key={ct.id}
            id={`custom-${ct.slug}`}
            title={ct.name}
            icon={<Layers className="h-3.5 w-3.5" />}
            iconBg="bg-teal-500/10 text-teal-500"
          >
            <MarkdownRenderer content={ct.content} />
          </CollapsibleCard>
        ))}

        {/* التعليقات — مصغرة */}
        <CollapsibleCard
          id="comments"
          title={`التعليقات (${formatNumber(mod.comments ?? 0)})`}
          icon={<MessageSquare className="h-3.5 w-3.5" />}
          iconBg="bg-orange-500/10 text-orange-500"
          defaultOpen
        >
          <ModComments modSlug={mod.slug} modOwnerName={mod.author?.username} />
          <CommentSectionBeacon slug={mod.slug} />
        </CollapsibleCard>

        {/* تنقل التعريبات — السابق / التالي */}
        {(prevMod || nextMod) && (
          <div className="grid grid-cols-2 gap-1.5">
            {prevMod ? (
              <Link
                href={`/mod/${prevMod.slug}`}
                className="flex items-center gap-1.5 rounded-none border border-border bg-card px-2 py-1.5 shadow-[1.5px_1.5px_0_0_var(--border)] transition-all active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0_0_var(--border)]"
              >
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 text-right">
                  <div className="text-[8px] font-black tracking-widest text-muted-foreground leading-none">
                    السابق
                  </div>
                  <div className="truncate text-[11px] font-black leading-tight text-foreground">
                    {prevMod.headline || prevMod.name}
                  </div>
                </div>
              </Link>
            ) : (
              <div />
            )}
            {nextMod ? (
              <Link
                href={`/mod/${nextMod.slug}`}
                className="flex items-center justify-end gap-1.5 rounded-none border border-border bg-card px-2 py-1.5 shadow-[1.5px_1.5px_0_0_var(--border)] transition-all active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0_0_var(--border)]"
              >
                <div className="min-w-0 text-left">
                  <div className="text-[8px] font-black tracking-widest text-muted-foreground leading-none">
                    التالي
                  </div>
                  <div className="truncate text-[11px] font-black leading-tight text-foreground">
                    {nextMod.headline || nextMod.name}
                  </div>
                </div>
                <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </Link>
            ) : (
              <div />
            )}
          </div>
        )}

        {/* Related mods grid 2 cols */}
        {(relatedLoading || filteredRelated.length > 0) && (
          <section>
            <h2 className="mb-2 text-sm font-bold text-foreground">قد يعجبك أيضاً</h2>
            {relatedLoading ? (
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                {Array.from({ length: 4 }).map((_, i) => (
                  <ModCardSkeleton key={i} />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:gap-3">
                {filteredRelated.map((m) => (
                  <ModCard key={m.id} mod={m} />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}

function CollapsibleCard({
  id,
  title,
  icon,
  iconBg,
  children,
  defaultOpen = false,
}: {
  id: string
  title: string
  icon: React.ReactNode
  iconBg: string
  children: React.ReactNode
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Card id={`section-${id}`} className="overflow-hidden border-border bg-card p-0 scroll-mt-20">
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-right transition-colors hover:bg-muted/20 cursor-pointer"
      >
        <span
          className={`grid h-7 w-7 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-md ${iconBg}`}
        >
          {icon}
        </span>
        <span className="flex-1 text-sm font-bold text-foreground text-right">{title}</span>
        <span
          className={`grid h-7 w-7 min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-md border border-border bg-card transition-transform ${open ? 'rotate-180' : ''}`}
        >
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        </span>
      </button>
      {open && <div className="border-t border-border/60 p-3 min-h-[150px]">{children}</div>}
    </Card>
  )
}
