'use client'

import { ArrowLeft } from 'lucide-react'
import dynamic from 'next/dynamic'
import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { CreatorLeaderboardCard } from '@/components/creator-leaderboard-card'
import { ErrorBoundary } from '@/components/error-boundary'
import { HeroSlider } from '@/components/hero-slider'
import { HomeSidebar } from '@/components/home-sidebar'
import { ModCard, ModCardSkeleton } from '@/components/mod-card'
import { NewsFeatured } from '@/components/news-featured'
import { NewsTicker } from '@/components/news-ticker'
import { SiteTeamCard } from '@/components/site-team-card'
import { Button } from '@/components/ui/button'
import { ErrorBanner } from '@/components/ui/error-banner'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useFetch } from '@/hooks/use-fetch'
import { reportError } from '@/lib/error-reporting'
import { formatNumber } from '@/lib/format'
import { HOME_TEAMS_STALE_MS, normalizeHomeData } from '@/lib/home-data'
import { getSectionIcon } from '@/lib/section-icons'
import { FALLBACK_SECTIONS, type SectionItem } from '@/lib/sections'
import type { HomeData, ModSummary } from '@/lib/types'
import { HomeMobile } from './home-mobile'

// Section 4 item 24: ads pull sanitize-html (~150KB) and are below-fold +
// client-fetched — keep them out of the first-paint bundle.
const AdSection = dynamic(() => import('@/components/ad-section').then((m) => m.AdSection), {
  ssr: false,
})

// تعطيل مؤقت للشريط الجانبي (الإعلان + فريق الموقع + الصدارة + أحدث/رائجة/أعجباً) —
// المحتوى الرئيسي ياخد العرض كامل. للرجوع: بدّل القيمة لـ true
const SIDEBAR_ENABLED = false

interface TeamSummary {
  id: string
  slug: string
  name: string
  logoUrl: string
  bannerUrl: string
  modCount: number
}

export function HomePage() {
  useDocumentTitle(null)
  const {
    data,
    loading,
    error: homeError,
    showSkeleton,
    refetch: refetchHome,
  } = useFetch<{ data: HomeData }>('/api/home')
  const [sections, setSections] = useState<SectionItem[]>(FALLBACK_SECTIONS)
  const [sectionsLoading, setSectionsLoading] = useState(true)

  // Fix 1 (LEDA-14): coerce nullable/malformed payloads to safe defaults —
  // downstream `.length` / `.slice` / `.map` calls can never crash.
  const homeData = normalizeHomeData(data?.data)
  const sidebarRef = useRef<HTMLDivElement>(null)

  // R11 — نفس الأرقام كانت تُعرض مرتين: مرة داخل بطاقات أقسام المنصات
  // ومرة داخل الشريط الجانبي (latest / trending / topEndorsed). نحسب هنا
  // مجموعة المودات التي تُعرض فعلاً في الشبكات — بنفس منطق العرض
  // (`modsByPlatform[section.key].slice(0, 8)`) — ونستبعدها من الشريط.
  const gridModIds = (() => {
    const ids = new Set<string>()
    for (const section of sections) {
      const mods = homeData?.modsByPlatform?.[section.key] || []
      for (const m of mods.slice(0, 8)) ids.add(m.id)
    }
    return ids
  })()

  // عمود فارغ أسوأ من تكرار — فلو استبعدنا كل عناصر عمود نرجّع القائمة كاملة.
  const withoutGridDuplicates = (list: ModSummary[]) => {
    if (list.length === 0 || gridModIds.size === 0) return list
    const filtered = list.filter((m) => !gridModIds.has(m.id))
    return filtered.length > 0 ? filtered : list
  }

  // Fix 2 (LEDA-14): surface fetch failures instead of failing silently.
  useEffect(() => {
    if (homeError) {
      reportError(new Error(homeError), { route: 'home', action: 'load-home' })
    }
  }, [homeError])

  // Fix 4 (LEDA-14): the critical /api/home request goes first; teams and
  // sections wait until it settles so one slow query cannot starve the rest.
  const homeSettled = !loading

  // Sticky متأخر: يقيس طول الشريط الفعلي ويظبط نقطة الوقفة تلقائياً —
  // لو الشريط أطول من الشاشة يقف عند آخر قسم، ولو أقصر يقف تحت النافبار.
  useEffect(() => {
    const el = sidebarRef.current
    if (!el) return
    const update = () => {
      const top = Math.min(60, window.innerHeight - el.offsetHeight - 16)
      el.style.top = `${top}px`
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', update)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [])

  // Fix 5 (LEDA-14): teams are semi-static — serve a 5-min SWR cache entry
  // instantly and revalidate in the background (see use-fetch staleMs).
  const {
    data: teamsData,
    loading: teamsLoading,
    error: teamsError,
    refetch: refetchTeams,
  } = useFetch<{ data: TeamSummary[] }>(homeSettled ? '/api/teams' : null, [], {
    staleMs: HOME_TEAMS_STALE_MS,
  })
  const teams = Array.isArray(teamsData?.data) ? teamsData.data : undefined

  useEffect(() => {
    // Fix 3 (LEDA-14): sections fetch now tracks loading state with
    // cancellation, and waits for the critical home payload first (Fix 4).
    // FALLBACK_SECTIONS keep rendering meanwhile, so this only drives
    // aria-busy + the mobile loading state — never a layout flash.
    if (!homeSettled) return
    let cancelled = false
    setSectionsLoading(true)
    fetch('/api/sections')
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return
        if (json?.data && Array.isArray(json.data) && json.data.length > 0) {
          setSections(json.data)
        }
      })
      .catch((err: unknown) => {
        // fallback sections stay visible — log the failure
        reportError(err, { route: 'home', action: 'load-sections' })
      })
      .finally(() => {
        if (!cancelled) setSectionsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [homeSettled])

  return (
    <>
      <div className="hidden lg:block">
        <div dir="rtl" className="overflow-x-clip">
          <h1 className="sr-only">Arabic Games — تعريبات الألعاب</h1>
          {/* Fix 2 (LEDA-14): failures are announced with a retry action
              instead of rendering an endless/empty page silently. */}
          {homeError && !loading ? (
            <div className="ga-container pt-4">
              <ErrorBanner
                message={
                  homeData
                    ? 'تعذر تحديث المحتوى — قد تكون البيانات المعروضة قديمة'
                    : 'تعذر تحميل محتوى الصفحة — تحقق من الاتصال وحاول مجدداً'
                }
                onRetry={() => refetchHome()}
              />
            </div>
          ) : null}
          {/* ===== Hero Slider — شريط متحرك يعرض أحدث التعريبات ===== */}
          {showSkeleton ? (
            <div
              aria-hidden="true"
              className="h-[clamp(360px,52vh,580px)] w-full animate-pulse bg-secondary"
            />
          ) : homeData?.latestMods && homeData.latestMods.length > 0 ? (
            <ErrorBoundary label="hero slider" fallback={null}>
              <HeroSlider slides={homeData.latestMods} />
            </ErrorBoundary>
          ) : null}

          {/* ===== شريط الأخبار — تحت البنر مباشرة ===== */}
          <ErrorBoundary label="news ticker" fallback={null}>
            <NewsTicker />
          </ErrorBoundary>

          {/* ===== الصف الرئيسي: المحتوى + الشريط الجانبي ===== */}
          <div className="ga-container flex flex-col gap-8 py-8 lg:flex-row" dir="rtl">
            {/* ===== اليمين: الشريط الجانبي (sticky متأخر — نقطة الوقفة تُحسب تلقائياً) — معطل مؤقتاً ===== */}
            {SIDEBAR_ENABLED && (
              <div
                ref={sidebarRef}
                className="order-2 w-full space-y-4 lg:order-1 lg:w-[340px] lg:shrink-0 lg:sticky lg:top-[60px] lg:self-start"
              >
                <ErrorBoundary label="ad section" fallback={null}>
                  <AdSection />
                </ErrorBoundary>
                <ErrorBoundary label="site team card" fallback={null}>
                  <SiteTeamCard />
                </ErrorBoundary>
                <ErrorBoundary label="creator leaderboard" fallback={null}>
                  <CreatorLeaderboardCard />
                </ErrorBoundary>
                {showSkeleton ? (
                  <div className="space-y-4">
                    <div className="h-64 animate-pulse rounded-lg bg-secondary" />
                    <div className="h-64 animate-pulse rounded-lg bg-secondary" />
                    <div className="h-64 animate-pulse rounded-lg bg-secondary" />
                  </div>
                ) : (
                  <ErrorBoundary label="home sidebar" fallback={null}>
                    <HomeSidebar
                      latest={withoutGridDuplicates(homeData?.latestMods || [])}
                      trending={withoutGridDuplicates(homeData?.trendingMods || [])}
                      topEndorsed={withoutGridDuplicates(homeData?.topEndorsed || [])}
                    />
                  </ErrorBoundary>
                )}
              </div>
            )}

            {/* ===== المحتوى الرئيسي — في المنتصف ===== */}
            <div
              className="order-1 min-w-0 flex-1 space-y-12 lg:order-2"
              aria-busy={sectionsLoading}
            >
              {/* آخر الأخبار — قبل أقسام المنصات */}
              {!loading && (
                <ErrorBoundary label="featured news" fallback={null}>
                  <NewsFeatured />
                </ErrorBoundary>
              )}

              {/* أقسام المنصات — ديناميكي من قاعدة البيانات */}
              {(() => {
                let firstSectionRendered = false
                return sections.map((section) => {
                  const mods = homeData?.modsByPlatform?.[section.key] || []
                  const isEmpty = mods.length === 0
                  // إخفاء القسم الفارغ — لو ما فيش حاجة منشورة في القسم ما يظهرش
                  if (isEmpty && !loading) return null
                  const showDivider = firstSectionRendered
                  firstSectionRendered = true
                  const Icon = getSectionIcon(section.icon)
                  return (
                    <section key={section.id} aria-label={section.name}>
                      <div className="mb-4 flex items-end justify-between gap-4 border-b border-border pb-3">
                        <div>
                          <p className="ga-eyebrow flex items-center gap-2">
                            <span
                              className="ga-platform-dot"
                              style={{ background: section.color }}
                              aria-hidden="true"
                            />
                            أحدث التعريبات
                          </p>
                          <h2 className="mt-1 flex items-center gap-2 text-section font-bold text-foreground">
                            <Icon width={20} height={20} className="text-muted-foreground" />
                            {section.name}
                          </h2>
                        </div>
                        <Button
                          asChild
                          variant="ghost"
                          size="sm"
                          className="platform-hover-btn min-h-[44px] shrink-0 border border-border font-semibold"
                          style={{ '--platform-color': section.color } as React.CSSProperties}
                        >
                          <Link href={`/platform/${section.key}`}>
                            عرض الكل <ArrowLeft className="ms-1.5 h-4 w-4" aria-hidden="true" />
                          </Link>
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                        {showSkeleton ? (
                          Array.from({ length: 8 }).map((_, i) => <ModCardSkeleton key={i} />)
                        ) : isEmpty ? (
                          <p className="col-span-full rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                            لا توجد تعريبات في هذا القسم بعد
                          </p>
                        ) : (
                          mods.slice(0, 8).map((m) => <ModCard key={m.id} mod={m} />)
                        )}
                      </div>
                    </section>
                  )
                })
              })()}

              {/* سلاسل التعريبات */}
              <section aria-label="سلاسل التعريبات">
                <SectionHeader
                  eyebrow="تصفح حسب السلسلة"
                  title="سلاسل التعريبات"
                  subtitle="استكشف التعريبات حسب السلسلة"
                  href="/series"
                />
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  {loading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <div
                        key={i}
                        aria-hidden="true"
                        className="aspect-[16/7] animate-pulse rounded-lg border border-border bg-secondary"
                      />
                    ))
                  ) : homeData?.topSeries?.length ? (
                    homeData.topSeries.slice(0, 8).map((s) => (
                      <ErrorBoundary key={s.name} label="series card" fallback={null}>
                        <Link
                          href={
                            s.slug ? `/series/${s.slug}` : `/series/${encodeURIComponent(s.name)}`
                          }
                          className="group relative flex aspect-[16/7] flex-col justify-end overflow-hidden rounded-lg border border-border bg-card p-4 transition-colors duration-150 hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          {s.thumbnailUrl ? (
                            <Image
                              src={s.thumbnailUrl}
                              alt=""
                              fill
                              loading="lazy"
                              className="object-cover opacity-50 transition-opacity duration-200 group-hover:opacity-65"
                              unoptimized
                            />
                          ) : null}
                          <div className="absolute inset-0 bg-gradient-to-t from-card via-card/55 to-transparent" />
                          <div className="relative">
                            <h3 className="line-clamp-1 text-base font-bold text-foreground group-hover:text-ga-accent-text">
                              {s.name}
                            </h3>
                            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                              {formatNumber(s.count)} تعريب
                            </p>
                          </div>
                        </Link>
                      </ErrorBoundary>
                    ))
                  ) : (
                    <p className="col-span-full rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                      لا توجد سلاسل بعد
                    </p>
                  )}
                </div>
              </section>

              {/* فرق التعريب */}
              <section aria-label="فرق التعريب">
                <SectionHeader
                  eyebrow="من صنع التعريبات"
                  title="فرق التعريب"
                  subtitle="استكشف الفرق والأعمال التي قدّموها"
                  href="/teams"
                />
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  {teamsLoading && !teams?.length ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <div
                        key={i}
                        aria-hidden="true"
                        className="aspect-[16/7] animate-pulse rounded-lg border border-border bg-secondary"
                      />
                    ))
                  ) : teams?.length ? (
                    teams.slice(0, 8).map((t) => (
                      <ErrorBoundary key={t.id} label="team card" fallback={null}>
                        <Link
                          href={`/teams/${t.slug}`}
                          className="group relative flex aspect-[16/7] flex-col justify-end overflow-hidden rounded-lg border border-border bg-card p-4 transition-colors duration-150 hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          {t.bannerUrl || t.logoUrl ? (
                            <Image
                              src={t.bannerUrl || t.logoUrl}
                              alt=""
                              fill
                              loading="lazy"
                              className="object-cover opacity-50 transition-opacity duration-200 group-hover:opacity-65"
                              unoptimized
                            />
                          ) : null}
                          <div className="absolute inset-0 bg-gradient-to-t from-card via-card/55 to-transparent" />
                          <div className="relative">
                            <h3 className="line-clamp-1 text-base font-bold text-foreground group-hover:text-ga-accent-text">
                              {t.name}
                            </h3>
                            <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                              {formatNumber(t.modCount)} تعريب
                            </p>
                          </div>
                        </Link>
                      </ErrorBoundary>
                    ))
                  ) : teamsError ? (
                    <div
                      role="alert"
                      className="col-span-full flex flex-wrap items-center gap-3 rounded-lg border border-border px-4 py-3 text-sm"
                    >
                      <p className="flex-1 text-muted-foreground">تعذر تحميل فرق التعريب</p>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => refetchTeams()}
                        className="min-h-[44px] font-bold"
                      >
                        إعادة المحاولة
                      </Button>
                    </div>
                  ) : (
                    <p className="col-span-full rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                      لا توجد فرق تعريب بعد
                    </p>
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
      <HomeMobile
        homeData={homeData ?? undefined}
        teams={teams}
        sections={sections}
        loading={loading}
        teamsLoading={teamsLoading}
        teamsError={teamsError}
        sectionsLoading={sectionsLoading}
      />
    </>
  )
}

function SectionHeader({
  eyebrow,
  title,
  subtitle,
  href,
}: {
  eyebrow: string
  title: string
  subtitle: string
  href: string
}) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4 border-b border-border pb-3">
      <div>
        <p className="ga-eyebrow">{eyebrow}</p>
        <h2 className="mt-1 text-section font-bold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      <Button
        asChild
        variant="ghost"
        size="sm"
        className="min-h-[44px] shrink-0 border border-border font-semibold"
      >
        <Link href={href}>
          عرض الكل
          <ArrowLeft className="ms-1.5 h-4 w-4" aria-hidden="true" />
        </Link>
      </Button>
    </div>
  )
}
