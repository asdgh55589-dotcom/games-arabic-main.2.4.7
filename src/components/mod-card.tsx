'use client'

import {
  Bookmark,
  CalendarDays,
  Clock,
  Download,
  Eye,
  Flag,
  Heart,
  Layers,
  Loader2,
  MoreVertical,
  UserRound,
  Users,
} from 'lucide-react'
import Image from 'next/image'
import { localAvatar, localCardArt } from '@/lib/local-card-art'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { memo, useEffect, useMemo, useState } from 'react'
import { BrokenCard } from '@/components/broken-card'
import { ReportDialog } from '@/components/report-dialog'
import { ErrorBoundary } from '@/components/error-boundary'
import { highlightMatch } from '@/components/search-highlight'
import { getModBadges, ModPerformanceBadge, ModTimeBadge } from '@/components/mod-badges'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useBookmarks } from '@/contexts/bookmarks-context'
import { useAuth } from '@/contexts/auth-context'
import { useToast } from '@/hooks/use-toast'
import { ApiError, apiFetch } from '@/lib/api-client'
import { FALLBACK_GAME_IMAGE } from '@/lib/constants'
import { formatNumber } from '@/lib/format'
import { getSeriesDisplay, getTeamDisplay } from '@/lib/mod-detail-helpers'
import { PLATFORM_COLORS, PLATFORM_KEY_MAP, getPlatformColor } from '@/lib/constants/platforms'
import type { ModSummary } from '@/lib/types'
import { PlatformMark } from '@/components/platform-icons'

interface ModCardProps {
  mod: ModSummary
  priority?: boolean
  variant?: 'full' | 'compact' | 'tall'
  query?: string
}

function formatArDate(value: string | Date): string {
  return new Date(value).toLocaleDateString('ar-EG-u-nu-latn', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/** أرقام غربية (0-9) للعرض — قرار المالك. */
function arDigits(value: number | string): string {
  return String(value)
}

/** نشاط حديث بصيغة قصيرة، وقديم بتاريخ مختصر + وقت 12 ساعة. */
function formatActivity(value: string | Date): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const diffMs = Date.now() - date.getTime()
  const minutes = Math.floor(diffMs / 60000)
  if (minutes < 1) return 'الآن'
  if (minutes < 60) return `قبل ${arDigits(minutes)} دقيقة`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `قبل ${arDigits(hours)} ساعة`
  if (hours < 48) {
    return `أمس ${date.toLocaleTimeString('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' })}`
  }
  const days = Math.floor(hours / 24)
  if (days < 7) return `قبل ${arDigits(days)} أيام`
  const day = date.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' })
  const time = date.toLocaleTimeString('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' })
  return `${day} • ${time}`
}

/** صفّ في جدول بيانات البطاقة: أيقونة + تسمية + قيمة، وبين كل صفّ خط رفيع. */
function DataRow({
  icon: Icon,
  label,
  value,
  href,
  onOpen,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  href?: string
  onOpen?: (href: string) => void
}) {
  const clickable = Boolean(href && onOpen)
  const valueClass =
    'ms-auto max-w-[60%] truncate text-end text-[11.5px] font-semibold leading-[1.5] tabular-nums text-white/[0.92]'
  return (
    <div className="flex items-center gap-2 py-[7px]">
      <Icon className="h-[13px] w-[13px] shrink-0 text-white/40" />
      <span className="shrink-0 text-[10px] font-medium leading-[1.5] text-white/45">{label}</span>
      {clickable ? (
        <span
          role="link"
          tabIndex={0}
          title={value}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onOpen!(href!)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              e.stopPropagation()
              onOpen!(href!)
            }
          }}
          className={`${valueClass} cursor-pointer underline-offset-2 transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400`}
        >
          {value}
        </span>
      ) : (
        <span className={valueClass} title={value}>
          {value}
        </span>
      )}
    </div>
  )
}

/** صور الكارت للتقليب: الغلاف ثم صور المعرض (حتى 4). */
function galleryOf(mod: ModSummary): string[] {
  const raw = mod.galleryUrls as unknown
  let list: string[] = []
  if (Array.isArray(raw)) list = raw.filter((x): x is string => typeof x === 'string')
  else if (typeof raw === 'string') list = raw.split(',').map((x) => x.trim()).filter(Boolean)
  const cover =
    localCardArt(mod.thumbnailUrl) || mod.thumbnailUrl || mod.imageUrl || FALLBACK_GAME_IMAGE
  return [cover, ...list.filter((x) => x !== cover)].slice(0, 4)
}

function StatPill({
  icon: Icon,
  value,
  label,
}: {
  icon: React.ComponentType<{ className?: string }>
  value: string
  label: string
}) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-[3px] rounded-lg bg-white/[0.06] px-1 py-[5px] ring-1 ring-inset ring-white/[0.07]">
      <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold leading-none tabular-nums text-white/85">
        <Icon className="h-3.5 w-3.5 shrink-0 text-white/40" />
        {value}
      </span>
      <span className="text-[9.5px] font-medium leading-none text-white/45">{label}</span>
    </div>
  )
}

function ModCardInner({ mod, priority = false, variant = 'full', query }: ModCardProps) {
  const badges = useMemo(() => getModBadges(mod), [mod])
  const createdStr = useMemo(() => formatArDate(mod.createdAt), [mod.createdAt])
  const updatedStr = useMemo(() => formatArDate(mod.updatedAt), [mod.updatedAt])
  const showUpdated = useMemo(
    () => new Date(mod.updatedAt).getTime() !== new Date(mod.createdAt).getTime(),
    [mod.updatedAt, mod.createdAt],
  )
  const platformKey = mod.game?.platform ? PLATFORM_KEY_MAP[mod.game.platform.toUpperCase()] : null
  const platformColor = platformKey ? PLATFORM_COLORS[platformKey] : undefined
  const router = useRouter()
  const seriesDisplay = getSeriesDisplay(mod as never)
  const teamDisplay = getTeamDisplay(mod as never)
  const openHref = (href: string) => router.push(href)

  const { isBookmarked, toggleBookmark, registerModIds } = useBookmarks()
  const { toast } = useToast()
  const { user } = useAuth()
  const [bookmarkPending, setBookmarkPending] = useState(false)
  // على الموبايل مفيش hover: أول لمسة تفتح البيانات، والتانية تفتح صفحة التعريب
  const [expanded, setExpanded] = useState(false)
  // تقليب خلفيات الكارت عند الوقوف (زي rawg.io)
  const shots = useMemo(() => galleryOf(mod), [mod])
  const [hovering, setHovering] = useState(false)
  const [shot, setShot] = useState(0)
  // سحب الشرائط بالماوس: الوقوف على شريط يوقف التقليب التلقائي ويتبع المؤشر
  const [scrub, setScrub] = useState(false)

  useEffect(() => {
    if (scrub) return
    if (!hovering || shots.length < 2) {
      setShot(0)
      return
    }
    const id = setInterval(() => setShot((i) => (i + 1) % shots.length), 1800)
    return () => clearInterval(id)
  }, [hovering, shots.length, scrub])

  // نوع حساب الناشر — من role/specialRoles الحقيقية فقط (لا يوجد حقل تحقق في البيانات)
  const authorType = useMemo(() => {
    const author = mod.author
    if (!author) return null
    const special = (author.specialRoles || '')
      .toLowerCase()
      .split(',')
      .map((part) => part.trim())
    if (special.includes('team')) return 'فريق تعريب'
    if (author.role === 'publisher') return 'ناشر'
    if (author.role === 'creator') return 'مترجم'
    return null
  }, [mod.author])

  useEffect(() => {
    registerModIds([mod.id])
  }, [mod.id, registerModIds])

  const bookmarked = isBookmarked(mod.id)

  const handleBookmark = async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (bookmarkPending) return
    // Guest pre-check: immediate feedback instead of a silent 401.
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
          // Server says already bookmarked but local state disagrees — sync it.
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

  return (
    <Link
      href={`/mod/${mod.slug}`}
      className={`group relative block h-full outline-none focus:outline-none ${hovering ? 'z-30' : ''}`}
      onClick={(e) => {
        if (
          !expanded &&
          typeof window !== 'undefined' &&
          window.matchMedia('(hover: none)').matches
        ) {
          e.preventDefault()
          setExpanded(true)
        }
      }}
    >
      {/* حاجز مكان — يثبّت ارتفاع الكارت في الشبكة والكارت نفسه بيطلع فوقه عند الفتح */}
      <div aria-hidden className="invisible pointer-events-none select-none">
        <div
          className={
            variant === 'compact'
              ? 'aspect-[16/9] w-full'
              : variant === 'tall'
                ? 'aspect-[4/3] w-full'
                : 'aspect-video w-full'
          }
        />
        <div className="p-2.5 sm:p-3">
          <div className={variant === 'compact' ? 'h-[15px]' : 'h-[18px]'} />
        </div>
        <div className="h-[27px]" />
      </div>
      <article
        onMouseLeave={() => setHovering(false)}
        className={`absolute inset-x-0 top-0 flex flex-col overflow-hidden rounded-2xl bg-card shadow-[0_2px_12px_rgba(0,0,0,0.32)] transition-all duration-200 ease-out ${
          hovering || expanded ? 'z-20 -translate-y-1.5 shadow-[0_18px_44px_rgba(0,0,0,0.6)]' : ''
        }`}
        style={
          platformColor
            ? ({
                '--card-platform': platformColor,
              } as React.CSSProperties)
            : undefined
        }
      >
        {/* IMAGE — الصورة بتملأ حواف الكارت، من غير أي إطار */}
        <div
          onMouseEnter={() => setHovering(true)}
          className={`relative w-full overflow-hidden bg-muted ${
            variant === 'compact'
              ? 'aspect-[16/9]'
              : variant === 'tall'
                ? 'aspect-[4/3]'
                : 'aspect-video'
          }`}
        >
          <div
            className={`absolute inset-0 transition-transform duration-300 ${hovering ? 'scale-[1.04]' : ''}`}
          >
            {shots.map((src, i) => (
              <Image
                key={`${src}-${i}`}
                src={src}
                alt={i === 0 ? mod.name : ''}
                fill
                sizes="(max-width: 768px) 100vw, 33vw"
                quality={75}
                priority={priority && i === 0}
                className={`object-cover transition-opacity duration-500 ${i === shot ? 'opacity-100' : 'opacity-0'}`}
                onError={(e) => {
                  const img = e.currentTarget as HTMLImageElement & { dataset: DOMStringMap }
                  if (!img.dataset.fallback) {
                    img.dataset.fallback = '1'
                    img.src = FALLBACK_GAME_IMAGE
                    img.style.objectFit = 'cover'
                  } else {
                    img.style.display = 'none'
                  }
                }}
              />
            ))}
          </div>
          {/* مؤشرات التعريب — صف واحد أسفل يسار الصورة: المنصة ثم شارات الحالة (جديد/محدّث/مميز...) */}
          {/* Platform mark + state badges — bottom start (left in RTL) */}
          <div className="absolute bottom-2 end-2 z-20 flex max-w-[calc(100%-16px)] flex-row-reverse items-center gap-1.5">
            <span className="inline-flex items-center">
              <PlatformMark
                platform={mod.game?.platform}
                size={20}
                color={mod.game?.platform ? getPlatformColor(mod.game.platform) : undefined}
                className="shrink-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]"
              />
              <span className="sr-only">{mod.game?.platform || 'N/A'}</span>
            </span>
            <ModTimeBadge result={badges} />
            <ModPerformanceBadge result={badges} />
            {mod.scheduledAt && mod.workflowStatus !== 'PUBLISHED' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold leading-none text-amber-950 shadow-md">
                ⏰ مجدول
              </span>
            )}
          </div>
          {/* مؤشر التقليب — شرائط رفيعة أسفل الصورة في النص، زي ما كانت */}
          {shots.length > 1 && (
            <div
              onMouseLeave={() => setScrub(false)}
              className={`absolute bottom-2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/35 px-1.5 py-1 backdrop-blur-[2px] transition-opacity duration-200 ${
                badges.time || badges.performance ? 'left-[57%]' : 'left-1/2'
              } ${hovering ? 'opacity-100' : 'opacity-0'}`}
            >
              {shots.map((_, i) => (
                <span
                  key={i}
                  onMouseEnter={() => {
                    setScrub(true)
                    setShot(i)
                  }}
                  className={`h-[3px] w-[14px] rounded-full transition-colors duration-300 ${
                    i === shot ? 'bg-white/95' : 'bg-white/30'
                  }`}
                />
              ))}
            </div>
          )}
          {/* زرار الخيارات — أعلى اليمين */}
          <div className="absolute top-2 start-2 z-20 flex items-center gap-1">
            {variant !== 'compact' && (
              <span
                className={`transition-opacity focus-within:opacity-100 ${hovering ? 'opacity-100' : 'opacity-0'} sm:opacity-0 sm:focus-within:opacity-100 ${hovering ? 'sm:opacity-100' : ''}`}
              >
                <DropdownMenu dir="rtl">
                  <DropdownMenuTrigger asChild>
                    <button
                      className="relative grid h-6 w-6 place-items-center rounded-full bg-black/45 text-white/80 ring-1 ring-white/15 backdrop-blur-sm transition-colors after:absolute after:-inset-2.5 after:content-[''] hover:bg-black/65 hover:text-white"
                      aria-label="خيارات التعريب"
                      onClick={(e) => e.preventDefault()}
                    >
                      <MoreVertical className="h-3.5 w-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="start"
                    side="bottom"
                    sideOffset={8}
                    className="w-52 rounded-2xl border border-white/[0.08] bg-black/35 p-1.5 text-right shadow-[0_18px_44px_rgba(0,0,0,0.65)] backdrop-blur-xl"
                  >
                    <DropdownMenuItem
                      disabled={bookmarkPending}
                      onClick={handleBookmark}
                      className="cursor-pointer gap-2 rounded-xl px-2.5 py-2 text-[12px] font-medium text-white/85 focus:bg-white/10 focus:text-white"
                    >
                      {bookmarkPending ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-amber-300" />
                      ) : (
                        <Bookmark
                          className={`h-4 w-4 shrink-0 text-amber-300 ${bookmarked ? 'fill-current' : ''}`}
                        />
                      )}
                      {bookmarkPending
                        ? 'جاري الحفظ...'
                        : bookmarked
                          ? 'إزالة من المفضلة'
                          : 'حفظ في المفضلة'}
                    </DropdownMenuItem>
                    <ReportDialog targetType="mod" targetId={mod.id}>
                      <DropdownMenuItem
                        onSelect={(e) => e.preventDefault()}
                        className="cursor-pointer gap-2 rounded-xl px-2.5 py-2 text-[12px] font-medium text-white/85 focus:bg-white/10 focus:text-white"
                      >
                        <Flag className="h-4 w-4 shrink-0 text-rose-300" />
                        إبلاغ عن مشكلة
                      </DropdownMenuItem>
                    </ReportDialog>
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            )}
          </div>
        </div>

        {/* BODY — العنوان وملف الناشر دايماً ظاهرين */}
        <div className="flex w-full flex-col p-2.5 sm:p-3">
          <h3
            onMouseEnter={() => setHovering(true)}
            title={mod.name}
            className={`line-clamp-1 w-full cursor-pointer font-bold leading-[1.4] text-foreground transition-colors hover:text-primary ${
              variant === 'compact' ? 'text-[11px]' : 'text-[13px]'
            }`}
          >
            {query
              ? highlightMatch((mod as { headline?: string }).headline || mod.name, query)
              : (mod as { headline?: string }).headline || mod.name}
          </h3>


          {/* البيانات — بتفتح تحت الصورة جوّه الكارت المفتوح، والكارت بيطول لفوق فوق اللي جنبه */}
          <div
            className={`overflow-hidden transition-[max-height,opacity] duration-200 ease-out ${
              expanded || hovering ? 'max-h-[260px] opacity-100' : 'max-h-0 opacity-0'
            }`}
          >
            <div className="px-2.5 pb-2.5 pt-2 sm:px-3">
              <div className="flex flex-col divide-y divide-white/[0.07]">
                <DataRow icon={CalendarDays} label="النشر" value={createdStr} />
                {showUpdated && <DataRow icon={Clock} label="التحديث" value={updatedStr} />}
                {teamDisplay && (
                  <DataRow
                    icon={Users}
                    label="الفريق"
                    value={teamDisplay.name}
                    href={teamDisplay.href}
                    onOpen={openHref}
                  />
                )}
                {seriesDisplay && (
                  <DataRow
                    icon={Layers}
                    label="السلسلة"
                    value={seriesDisplay.name}
                    href={seriesDisplay.href}
                    onOpen={openHref}
                  />
                )}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-1.5">
                <StatPill icon={Download} value={formatNumber(mod.downloads)} label="تحميل" />
                <StatPill icon={Eye} value={formatNumber(mod.views)} label="مشاهدة" />
                <StatPill icon={Heart} value={formatNumber(mod.endorsements)} label="لايكات" />
              </div>
            </div>
          </div>
        </div>

          {/* ملف الناشر — شريط سفلي بعرض الكارت: الصورة، الاسم، الدور عند المرور */}
          {mod.author && (
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    role="link"
                    tabIndex={0}
                    aria-label={`ملف ${mod.author.displayName || mod.author.username}`}
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      router.push(`/profile/${encodeURIComponent(mod.author.username)}`)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        e.stopPropagation()
                        router.push(`/profile/${encodeURIComponent(mod.author.username)}`)
                      }
                    }}
                    className="group/chip flex w-full cursor-pointer items-center gap-[7px] border-t border-white/[0.06] bg-[linear-gradient(90deg,rgba(16,16,16,0.55),rgba(78,78,78,0.44)_34%,rgba(150,150,150,0.36)_68%,rgba(232,232,232,0.30))] px-2.5 py-[4px] transition-colors hover:bg-[linear-gradient(90deg,rgba(16,16,16,0.66),rgba(88,88,88,0.52)_34%,rgba(165,165,165,0.44)_68%,rgba(242,242,242,0.38))] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-400 sm:px-3"
                  >
                    {mod.author.avatarUrl ? (
                      <Image
                        unoptimized
                        width={22}
                        height={22}
                        src={localAvatar(mod.author.avatarUrl) || mod.author.avatarUrl}
                        alt=""
                        className="h-[18px] w-[18px] shrink-0 rounded-full object-cover ring-1 ring-white/10"
                        loading="lazy"
                        onError={(e) => {
                          ;(e.currentTarget as HTMLImageElement).style.display = 'none'
                        }}
                      />
                    ) : (
                      <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-white/[0.08] ring-1 ring-inset ring-white/10">
                        <UserRound className="h-2.5 w-2.5 text-white/55" />
                      </span>
                    )}
                    <span className="max-w-[150px] truncate text-[11px] font-semibold leading-none text-white/90">
                      {mod.author.displayName || mod.author.username}
                    </span>
                    {authorType && (
                      <span className="hidden items-center rounded-full border border-teal-400/35 bg-teal-400/10 px-[7px] py-[2px] text-[9.5px] font-semibold leading-[1.2] text-[#8ee8dd] group-hover/chip:inline-flex group-focus-within/chip:inline-flex">
                        {authorType}
                      </span>
                    )}
                  </span>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  align="start"
                  sideOffset={10}
                  className="w-[290px] rounded-[14px] border border-white/[0.16] bg-[#111926] p-3.5 text-start shadow-[0_8px_24px_rgba(0,0,0,0.32)] [&>svg]:hidden"
                >
                  <div className="flex items-start gap-2.5">
                    {mod.author.avatarUrl ? (
                      <Image
                        unoptimized
                        width={36}
                        height={36}
                        src={localAvatar(mod.author.avatarUrl) || mod.author.avatarUrl}
                        alt=""
                        className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-white/10"
                        onError={(e) => {
                          ;(e.currentTarget as HTMLImageElement).style.display = 'none'
                        }}
                      />
                    ) : (
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] ring-1 ring-inset ring-white/[0.08]">
                        <UserRound className="h-4 w-4 text-white/55" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-bold leading-tight text-white/95">
                          {mod.author.displayName || mod.author.username}
                        </span>
                        {authorType && (
                          <span className="inline-flex shrink-0 items-center rounded-full border border-teal-400/35 bg-teal-400/10 px-[7px] py-[2px] text-[9.5px] font-semibold leading-[1.2] text-[#8ee8dd]">
                            {authorType}
                          </span>
                        )}
                      </div>
                      {mod.author.bio && (
                        <p className="mt-1 line-clamp-2 text-[11px] font-normal leading-[1.6] text-white/55">
                          {mod.author.bio}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2 border-t border-white/[0.14] pt-2.5 text-[10.5px] font-normal text-white/60">
                    <span>
                      <span className="font-semibold tabular-nums text-white/85">
                        {formatNumber(mod.author.publishedCount ?? 0)}
                      </span>{' '}
                      تعريب
                    </span>
                    <span className="text-white/25">·</span>
                    <span>انضم {formatActivity(mod.author.joinedAt)}</span>
                  </div>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}


      </article>
    </Link>
  )
}

const MemoModCardInner = memo(ModCardInner)

// Per-card error isolation (one bad row can no longer white-screen the grid)
// + memo (grid toggles skip cards whose mod object is unchanged).
export function ModCard(props: ModCardProps) {
  return (
    <ErrorBoundary label="mod card" fallback={<BrokenCard />}>
      <MemoModCardInner {...props} />
    </ErrorBoundary>
  )
}

export function ModCardSkeleton({ variant = 'full' }: { variant?: 'full' | 'compact' } = {}) {
  const isCompact = variant === 'compact'
  return (
    <div className="h-full overflow-hidden rounded-2xl bg-card shadow-[0_2px_12px_rgba(0,0,0,0.32)]">
      <div
        className={`relative w-full overflow-hidden bg-muted ${isCompact ? 'aspect-[16/9]' : 'aspect-video'}`}
      >
        <div className="skeleton-sweep absolute inset-0" />
      </div>
      <div className="flex w-full flex-col gap-2 p-2.5 sm:p-3">
        <div className="space-y-1.5">
          <div className="h-3 w-4/5 rounded bg-muted animate-pulse" />
          <div className="h-3 w-3/5 rounded bg-muted animate-pulse" />
        </div>
        <div className="h-5 w-28 rounded-full bg-white/[0.06] animate-pulse" />
        <div className="-mx-2.5 flex items-center gap-2 border-y border-white/[0.06] bg-white/[0.03] px-2.5 py-1.5 sm:-mx-3 sm:px-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-2.5 w-14 rounded bg-muted animate-pulse" />
          ))}
        </div>
      </div>
    </div>
  )
}
