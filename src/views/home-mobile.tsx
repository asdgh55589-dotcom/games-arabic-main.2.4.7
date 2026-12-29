'use client'

import { ErrorBoundary } from '@/components/error-boundary'
import { HeroSlider } from '@/components/hero-slider'
import styles from '@/components/home/home.module.css'
import {
  HomePlatformSection,
  HomeSeriesSection,
  HomeTeamsSection,
} from '@/components/home/home-sections'
import type { HomeSectionItem, HomeTeamSummary } from '@/components/home/types'
import { NewsFeatured } from '@/components/news-featured'
// Sidebar blocks removed for phone — kept in desktop home.tsx
import { NewsTicker } from '@/components/news-ticker'
import type { HomeData } from '@/lib/types'

interface HomeMobileProps {
  homeData?: Pick<
    HomeData,
    'latestMods' | 'trendingMods' | 'topEndorsed' | 'topSeries' | 'modsByPlatform'
  >
  teams?: HomeTeamSummary[]
  sections: HomeSectionItem[]
  loading: boolean
  teamsLoading?: boolean
  teamsError?: string | null
  sectionsLoading?: boolean
}

export function HomeMobile({
  homeData,
  teams,
  sections,
  loading,
  teamsLoading,
  teamsError,
  sectionsLoading,
}: HomeMobileProps) {
  return (
    <div className={`${styles.root} lg:hidden`} dir="rtl" aria-busy={sectionsLoading}>
      <h1 className="sr-only">Arabic Games — تعريبات الألعاب</h1>

      {/* 1. البطل — نفس مكوّن الديسكتوب بارتفاع مدمج */}
      {loading ? (
        <div aria-hidden="true" className={`${styles.hero} w-full animate-pulse bg-secondary`} />
      ) : homeData?.latestMods && homeData.latestMods.length > 0 ? (
        <ErrorBoundary label="hero slider" fallback={null}>
          <HeroSlider slides={homeData.latestMods} />
        </ErrorBoundary>
      ) : null}

      {/* 2. شريط الأخبار */}
      <ErrorBoundary label="news ticker" fallback={null}>
        <NewsTicker />
      </ErrorBoundary>

      {/* 3. آخر الأخبار — تركيب تحريري */}
      {!loading && (
        <div className="px-4 py-8">
          <ErrorBoundary label="featured news" fallback={null}>
            <NewsFeatured />
          </ErrorBoundary>
        </div>
      )}

      {/* 4. أقسام المنصات — شريط هوية كامل، بطاقة عريضة ثم بطاقتين */}
      {sections.map((section) => {
        const mods = homeData?.modsByPlatform?.[section.key] || []
        // إخفاء القسم الفارغ على الموبايل أيضاً
        if (mods.length === 0 && !loading) return null
        return (
          <ErrorBoundary key={section.id} label="platform section" fallback={null}>
            <HomePlatformSection
              section={section}
              mods={mods}
              loading={loading}
              showSkeleton={loading}
              limit={3}
              variant="mobile"
            />
          </ErrorBoundary>
        )
      })}

      {/* 5. سلاسل التعريبات — صفوف فهرس */}
      <div className="px-4 py-10">
        <ErrorBoundary label="series section" fallback={null}>
          <HomeSeriesSection
            series={homeData?.topSeries || []}
            loading={loading}
            variant="mobile"
          />
        </ErrorBoundary>
      </div>

      {/* 6. فرق التعريب — صفوف شعار */}
      <div className="px-4 pb-12">
        <ErrorBoundary label="teams section" fallback={null}>
          <HomeTeamsSection
            teams={teams}
            teamsLoading={teamsLoading}
            teamsError={teamsError}
            variant="mobile"
          />
        </ErrorBoundary>
      </div>

      {/* 7. Sidebar blocks — محذوفة للتليفون بس (تبقى في الديسكتوب) */}
    </div>
  )
}
