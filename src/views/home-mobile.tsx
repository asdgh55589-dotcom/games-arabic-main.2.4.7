'use client'

import { ArrowLeft } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { ErrorBoundary } from '@/components/error-boundary'
import { HeroSlider } from '@/components/hero-slider'
import { ModCard, ModCardSkeleton } from '@/components/mod-card'
import { NewsFeatured } from '@/components/news-featured'
// Sidebar blocks removed for phone — kept in desktop home.tsx
import { NewsTicker } from '@/components/news-ticker'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import { BLUR_PLACEHOLDER } from '@/lib/image-placeholder'
import { getSectionIcon } from '@/lib/section-icons'
import type { SectionItem } from '@/lib/sections'
import type { HomeData } from '@/lib/types'

interface TeamSummary {
  id: string
  slug: string
  name: string
  logoUrl: string
  bannerUrl: string
  modCount: number
}

interface HomeMobileProps {
  homeData?: Pick<
    HomeData,
    'latestMods' | 'trendingMods' | 'topEndorsed' | 'topSeries' | 'modsByPlatform'
  >
  teams?: TeamSummary[]
  sections: SectionItem[]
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
    <div className="lg:hidden" dir="rtl" aria-busy={sectionsLoading}>
      <h1 className="sr-only">Arabic Games — تعريبات الألعاب</h1>

      {/* 1. HeroSlider (compact) */}
      {loading ? (
        <div aria-hidden="true" className="h-[300px] w-full animate-pulse bg-secondary" />
      ) : homeData?.latestMods && homeData.latestMods.length > 0 ? (
        <div className="[&_.h-\[clamp\(360px\,52vh\,580px\)\]]:h-[300px] [&_.h-\[clamp\(360px\,52vh\,580px\)\]]:min-h-[300px]">
          <ErrorBoundary label="hero slider" fallback={null}>
            <HeroSlider slides={homeData.latestMods} />
          </ErrorBoundary>
        </div>
      ) : null}

      {/* 2. NewsTicker */}
      <ErrorBoundary label="news ticker" fallback={null}>
        <NewsTicker />
      </ErrorBoundary>

      {/* 3. NewsFeatured */}
      {!loading && (
        <div className="px-4 py-6">
          <ErrorBoundary label="featured news" fallback={null}>
            <NewsFeatured />
          </ErrorBoundary>
        </div>
      )}

      {/* 4. Platform sections — الشكل العادي: 3 بطاقات، بطاقة واحدة في الصف */}
      <div className="space-y-10 px-4 py-2">
        {sections.map((section) => {
          const mods = homeData?.modsByPlatform?.[section.key] || []
          const isEmpty = mods.length === 0
          // إخفاء القسم الفارغ على الموبايل أيضاً
          if (isEmpty && !loading) return null
          const Icon = getSectionIcon(section.icon)
          return (
            <section key={section.id} aria-label={section.name}>
              <div className="mb-3 flex items-end justify-between gap-3 border-b border-border pb-2">
                <div>
                  <p className="ga-eyebrow flex items-center gap-2">
                    <span
                      className="ga-platform-dot"
                      style={{ background: section.color }}
                      aria-hidden="true"
                    />
                    أحدث التعريبات
                  </p>
                  <h2 className="mt-1 flex items-center gap-2 text-xl font-bold text-foreground">
                    <Icon width={18} height={18} className="text-muted-foreground" />
                    {section.name}
                  </h2>
                </div>
                <Button
                  asChild
                  variant="ghost"
                  size="sm"
                  className="platform-hover-btn min-h-[44px] shrink-0 border border-border px-3 text-sm font-semibold touch-manipulation"
                  style={{ '--platform-color': section.color } as React.CSSProperties}
                >
                  <Link href={`/platform/${section.key}`}>
                    عرض الكل <ArrowLeft className="ms-1 h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
              <div className="grid grid-cols-1 gap-3">
                {loading ? (
                  Array.from({ length: 3 }).map((_, i) => (
                    <ModCardSkeleton key={i} variant="compact" />
                  ))
                ) : isEmpty ? (
                  <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
                    لا توجد تعريبات في هذا القسم بعد
                  </p>
                ) : (
                  mods.slice(0, 3).map((m) => <ModCard key={m.id} mod={m} variant="compact" />)
                )}
              </div>
            </section>
          )
        })}
      </div>

      {/* 5. Series grid — الشكل العادي: 3 بطاقات، واحدة في الصف */}
      <section className="px-4 pt-10" aria-label="سلاسل التعريبات">
        <div className="mb-3 flex items-end justify-between gap-3 border-b border-border pb-2">
          <div>
            <h2 className="text-xl font-bold">سلاسل التعريبات</h2>
            <p className="mt-1 text-sm text-muted-foreground">استكشف التعريبات حسب السلسلة</p>
          </div>
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="min-h-[44px] shrink-0 border border-border px-3 text-sm font-semibold touch-manipulation"
          >
            <Link href="/series">
              عرض الكل <ArrowLeft className="ms-1 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {loading
            ? Array.from({ length: 3 }).map((_, i) => (
                <div
                  key={i}
                  className="aspect-[4/3] animate-pulse rounded-lg border border-border bg-secondary"
                />
              ))
            : homeData?.topSeries?.slice(0, 3).map((s) => (
                <ErrorBoundary key={s.name} label="series card" fallback={null}>
                  <Link
                    href={s.slug ? `/series/${s.slug}` : `/series/${encodeURIComponent(s.name)}`}
                    className="group relative flex aspect-[4/3] flex-col justify-end overflow-hidden rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {s.thumbnailUrl ? (
                      <Image
                        src={s.thumbnailUrl}
                        alt=""
                        fill
                        sizes="100vw"
                        quality={75}
                        loading="lazy"
                        placeholder="blur"
                        blurDataURL={BLUR_PLACEHOLDER}
                        className="object-cover opacity-50"
                      />
                    ) : null}
                    <div className="absolute inset-0 bg-gradient-to-t from-card via-card/55 to-transparent" />
                    <div className="relative">
                      <h3 className="line-clamp-2 text-sm font-bold leading-[1.45] text-foreground">
                        {s.name}
                      </h3>
                      <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                        {formatNumber(s.count)} تعريب
                      </p>
                    </div>
                  </Link>
                </ErrorBoundary>
              ))}
        </div>
      </section>

      {/* 6. Teams grid — الشكل العادي: 3 بطاقات، واحدة في الصف */}
      <section className="px-4 pt-10 pb-6" aria-label="فرق التعريب">
        <div className="mb-3 flex items-end justify-between gap-3 border-b border-border pb-2">
          <div>
            <h2 className="text-xl font-bold">فرق التعريب</h2>
            <p className="mt-1 text-sm text-muted-foreground">استكشف الفرق والأعمال التي قدّموها</p>
          </div>
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="min-h-[44px] shrink-0 border border-border px-3 text-sm font-semibold touch-manipulation"
          >
            <Link href="/teams">
              عرض الكل <ArrowLeft className="ms-1 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {teamsLoading && !teams?.length ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="aspect-[4/3] animate-pulse rounded-lg border border-border bg-secondary"
              />
            ))
          ) : teams?.length ? (
            teams.slice(0, 3).map((t) => (
              <ErrorBoundary key={t.id} label="team card" fallback={null}>
                <Link
                  href={`/teams/${t.slug}`}
                  className="group relative flex aspect-[4/3] flex-col justify-end overflow-hidden rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {t.bannerUrl || t.logoUrl ? (
                    <Image
                      src={t.bannerUrl || t.logoUrl}
                      alt=""
                      fill
                      sizes="100vw"
                      quality={75}
                      loading="lazy"
                      placeholder="blur"
                      blurDataURL={BLUR_PLACEHOLDER}
                      className="object-cover opacity-50"
                    />
                  ) : null}
                  <div className="absolute inset-0 bg-gradient-to-t from-card via-card/55 to-transparent" />
                  <div className="relative">
                    <h3 className="line-clamp-2 text-sm font-bold leading-[1.45] text-foreground">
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
              className="col-span-full rounded-lg border border-border px-4 py-3 text-sm"
            >
              <p className="text-muted-foreground">تعذر تحميل فرق التعريب</p>
            </div>
          ) : (
            <p className="col-span-full rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
              لا توجد فرق تعريب بعد
            </p>
          )}
        </div>
      </section>

      {/* 7. Sidebar blocks — محذوفة للتليفون بس (تبقى في الديسكتوب) */}
    </div>
  )
}
