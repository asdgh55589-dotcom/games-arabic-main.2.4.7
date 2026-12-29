'use client'

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import { CreatorLeaderboardCard } from '@/components/creator-leaderboard-card'
import { ErrorBoundary } from '@/components/error-boundary'
import { HeroSlider } from '@/components/hero-slider'
import styles from '@/components/home/home.module.css'
import {
  HomePlatformSection,
  HomeSeriesSection,
  HomeTeamsSection,
} from '@/components/home/home-sections'
import type { HomeSectionItem, HomeTeamSummary } from '@/components/home/types'
import { HomeSidebar } from '@/components/home-sidebar'
import { NewsFeatured } from '@/components/news-featured'
import { NewsTicker } from '@/components/news-ticker'
import { SiteTeamCard } from '@/components/site-team-card'
import { Button } from '@/components/ui/button'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useFetch } from '@/hooks/use-fetch'
import { reportError } from '@/lib/error-reporting'
import { HOME_TEAMS_STALE_MS, normalizeHomeData } from '@/lib/home-data'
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

const FALLBACK_SECTIONS: HomeSectionItem[] = [
  {
    id: '1',
    slug: 'pc',
    name: 'PC ARABIC',
    nameEn: 'PC Arabic',
    key: 'PC',
    icon: 'PcIcon',
    color: '#66c0f4',
    order: 1,
  },
  {
    id: '2',
    slug: 'xbox-360',
    name: 'XBOX 360 ARABIC',
    nameEn: 'Xbox 360 Arabic',
    key: 'X360',
    icon: 'Xbox360Icon',
    color: '#107C10',
    order: 2,
  },
  {
    id: '3',
    slug: 'ns',
    name: 'NS ARABIC',
    nameEn: 'NS Arabic',
    key: 'NS',
    icon: 'NintendoSwitchIcon',
    color: '#E60012',
    order: 3,
  },
  {
    id: '4',
    slug: 'ps4',
    name: 'PS4 ARABIC',
    nameEn: 'PS4 Arabic',
    key: 'PS4',
    icon: 'PlayStationIcon',
    color: '#0070D1',
    order: 4,
  },
  {
    id: '5',
    slug: 'ps3',
    name: 'PS3 ARABIC',
    nameEn: 'PS3 Arabic',
    key: 'PS3',
    icon: 'PlayStationIcon',
    color: '#06b6d4',
    order: 5,
  },
  {
    id: '6',
    slug: 'ps2',
    name: 'PS2 ARABIC',
    nameEn: 'PS2 Arabic',
    key: 'PS2',
    icon: 'PlayStationIcon',
    color: '#6366f1',
    order: 6,
  },
  {
    id: '7',
    slug: 'ps1',
    name: 'PS1 ARABIC',
    nameEn: 'PS1 Arabic',
    key: 'PS1',
    icon: 'PlayStationIcon',
    color: '#94a3b8',
    order: 7,
  },
  {
    id: '8',
    slug: 'ps5',
    name: 'PS5 ARABIC',
    nameEn: 'PS5 Arabic',
    key: 'PS5',
    icon: 'PlayStationIcon',
    color: '#0E6FFF',
    order: 8,
  },
  {
    id: '9',
    slug: 'android',
    name: 'ANDROID ARABIC',
    nameEn: 'Android Arabic',
    key: 'ANDROID',
    icon: 'Smartphone',
    color: '#3DDC84',
    order: 9,
  },
]

export function HomePage() {
  useDocumentTitle(null)
  const {
    data,
    loading,
    error: homeError,
    showSkeleton,
    refetch: refetchHome,
  } = useFetch<{ data: HomeData }>('/api/home')
  const [sections, setSections] = useState<HomeSectionItem[]>(FALLBACK_SECTIONS)
  const [sectionsLoading, setSectionsLoading] = useState(true)

  // Fix 1 (LEDA-14): coerce nullable/malformed payloads to safe defaults —
  // downstream `.length` / `.slice` / `.map` calls can never crash.
  const homeData = normalizeHomeData(data?.data)
  const sidebarRef = useRef<HTMLDivElement>(null)

  // R11 — نفس الأرقام كانت تُعرض مرتين: مرة داخل بطاقات أقسام المنصات
  // ومرة داخل الشريط الجانبي (latest / trending / topEndorsed). نحسب هنا
  // مجموعة المودات التي تُعرض فعلاً في الشبكات — بنفس منطق العرض
  // (`modsByPlatform[section.key].slice(0, 10)`) — ونستبعدها من الشريط.
  const gridModIds = (() => {
    const ids = new Set<string>()
    for (const section of sections) {
      const mods = homeData?.modsByPlatform?.[section.key] || []
      for (const m of mods.slice(0, 10)) ids.add(m.id)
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
  } = useFetch<{ data: HomeTeamSummary[] }>(homeSettled ? '/api/teams' : null, [], {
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
        <div dir="rtl" className={`${styles.root} overflow-x-clip`}>
          <h1 className="sr-only">Arabic Games — تعريبات الألعاب</h1>
          {/* Fix 2 (LEDA-14): failures are announced with a retry action
              instead of rendering an endless/empty page silently. */}
          {homeError && !loading ? (
            <div
              role="alert"
              className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-center gap-3 px-6 pt-4 text-center lg:px-10"
            >
              <p className="text-sm font-bold text-destructive">
                {homeData
                  ? 'تعذر تحديث المحتوى — قد تكون البيانات المعروضة قديمة'
                  : 'تعذر تحميل محتوى الصفحة — تحقق من الاتصال وحاول مجدداً'}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => refetchHome()}
                className="min-h-[44px] rounded-md font-bold"
              >
                إعادة المحاولة
              </Button>
            </div>
          ) : null}

          {/* ===== البطل — أحدث التعريبات بعمل فني كبير (تحت الهيدر مباشرة) ===== */}
          {showSkeleton ? (
            <div
              aria-hidden="true"
              className={`${styles.hero} w-full animate-pulse bg-secondary`}
            />
          ) : homeData?.latestMods && homeData.latestMods.length > 0 ? (
            <ErrorBoundary label="hero slider" fallback={null}>
              <HeroSlider slides={homeData.latestMods} />
            </ErrorBoundary>
          ) : null}

          {/* ===== شريط الأخبار — تحت البطل مباشرة ===== */}
          <ErrorBoundary label="news ticker" fallback={null}>
            <NewsTicker />
          </ErrorBoundary>

          {/* ===== الصف الرئيسي: المحتوى + الشريط الجانبي ===== */}
          <div className="mx-auto flex max-w-[1840px] flex-col lg:flex-row" dir="rtl">
            {/* ===== اليمين: الشريط الجانبي (sticky متأخر) — معطل مؤقتاً ===== */}
            {SIDEBAR_ENABLED && (
              <div
                ref={sidebarRef}
                className="order-2 w-full space-y-4 px-6 py-8 lg:order-1 lg:w-[340px] lg:shrink-0 lg:sticky lg:top-[60px] lg:self-start lg:px-10"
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
                    <div className="h-64 animate-pulse rounded-md bg-secondary" />
                    <div className="h-64 animate-pulse rounded-md bg-secondary" />
                    <div className="h-64 animate-pulse rounded-md bg-secondary" />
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

            {/* ===== المحتوى الرئيسي ===== */}
            <div className="order-1 min-w-0 flex-1 lg:order-2" aria-busy={sectionsLoading}>
              {/* آخر الأخبار — تركيب تحريري قبل أقسام المنصات */}
              {!loading && (
                <div className="mx-auto max-w-[1440px] px-6 py-10 lg:px-10">
                  <ErrorBoundary label="featured news" fallback={null}>
                    <NewsFeatured />
                  </ErrorBoundary>
                </div>
              )}

              {/* أقسام المنصات — كل قسم شريط كامل بخلفية هوية منصته */}
              {sections.map((section) => {
                const mods = homeData?.modsByPlatform?.[section.key] || []
                // إخفاء القسم الفارغ — لو ما فيش حاجة منشورة في القسم ما يظهرش
                if (mods.length === 0 && !loading) return null
                return (
                  <ErrorBoundary key={section.id} label="platform section" fallback={null}>
                    <HomePlatformSection
                      section={section}
                      mods={mods}
                      loading={loading}
                      showSkeleton={showSkeleton}
                      limit={10}
                      variant="desktop"
                    />
                  </ErrorBoundary>
                )
              })}

              {/* سلاسل التعريبات + فرق التعريب */}
              <div className="mx-auto max-w-[1440px] space-y-14 px-6 py-12 lg:px-10">
                <ErrorBoundary label="series section" fallback={null}>
                  <HomeSeriesSection
                    series={homeData?.topSeries || []}
                    loading={loading}
                    variant="desktop"
                  />
                </ErrorBoundary>
                <ErrorBoundary label="teams section" fallback={null}>
                  <HomeTeamsSection
                    teams={teams}
                    teamsLoading={teamsLoading}
                    teamsError={teamsError}
                    onRetry={() => refetchTeams()}
                    variant="desktop"
                  />
                </ErrorBoundary>
              </div>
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
