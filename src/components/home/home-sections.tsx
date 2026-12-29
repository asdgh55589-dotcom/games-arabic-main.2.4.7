'use client'

import { ArrowLeft, Download, Layers, Users } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { ErrorBoundary } from '@/components/error-boundary'
import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import { BLUR_PLACEHOLDER } from '@/lib/image-placeholder'
import { getSectionIcon } from '@/lib/section-icons'
import type { ModSummary, SeriesSummary } from '@/lib/types'
import { HomeGameCard, HomeGameCardSkeleton } from './home-game-card'
import { getPlatformIdentity } from './platform-identity'
import type { HomeSectionItem, HomeTeamSummary } from './types'

/**
 * أقسام الصفحة الرئيسية: قسم كل منصة شريط كامل العرض بخلفية هوية المنصة
 * (عمل فني + تدرّج شفاف + شعار مائي)، والسلاسل فهرس تحريري بأرقام كبيرة،
 * والفرق بطاقات شعار — ثلاثة أشكال مختلفة لا نسخ من بطاقة اللعبة.
 */

export function HomeSectionHeading({
  title,
  subtitle,
  href,
  count,
}: {
  title: string
  subtitle: string
  href: string
  count?: number
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-t-2 border-foreground/70 pt-4">
      <div>
        <h2 className="text-2xl font-extrabold leading-[1.3] text-foreground lg:text-[28px]">
          {title}
          {typeof count === 'number' ? (
            <span className="ms-3 align-middle text-sm font-semibold tabular-nums text-muted-foreground">
              {formatNumber(count)}
            </span>
          ) : null}
        </h2>
        <p className="mt-1 text-sm font-semibold text-muted-foreground">{subtitle}</p>
      </div>
      <Button
        asChild
        variant="outline"
        size="sm"
        className="min-h-[44px] shrink-0 rounded-md border-border font-bold"
      >
        <Link href={href}>
          عرض الكل
          <ArrowLeft className="ms-1.5 h-4 w-4" aria-hidden="true" />
        </Link>
      </Button>
    </div>
  )
}

interface PlatformSectionProps {
  section: HomeSectionItem
  mods: ModSummary[]
  loading: boolean
  showSkeleton: boolean
  /** عدد البطاقات المعروضة (ديسكتوب 10 / موبايل 3) */
  limit: number
  variant: 'desktop' | 'mobile'
}

export function HomePlatformSection({
  section,
  mods,
  loading,
  showSkeleton,
  limit,
  variant,
}: PlatformSectionProps) {
  const identity = getPlatformIdentity(section.key)
  const Icon = getSectionIcon(section.icon)
  const isMobile = variant === 'mobile'
  const visible = mods.slice(0, limit)

  return (
    <section
      aria-label={`${section.name} — ${identity.labelAr}`}
      className="relative overflow-hidden border-t"
      style={{ borderColor: `color-mix(in srgb, ${identity.color} 45%, transparent)` }}
    >
      {/* خلفية هوية المنصة: عمل فني حقيقي + تدرّج شفاف بلون المنصة */}
      <div aria-hidden="true" className="absolute inset-0">
        <Image
          src={identity.artwork}
          alt=""
          fill
          loading="lazy"
          sizes="100vw"
          quality={50}
          className="object-cover opacity-45"
          style={{ objectPosition: identity.artworkPosition }}
        />
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(100deg, color-mix(in srgb, ${identity.gradientFrom} 62%, transparent) 0%, color-mix(in srgb, ${identity.gradientTo} 78%, transparent) 46%, color-mix(in srgb, var(--background) 88%, transparent) 100%)`,
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(to top, var(--background) 0%, transparent 22%, transparent 82%, color-mix(in srgb, var(--background) 72%, transparent) 100%)',
          }}
        />
        {/* شعار المنصة مائياً في جهة النهاية */}
        <div className="absolute -end-10 top-1/2 -translate-y-1/2 opacity-[0.09]">
          <Icon width={isMobile ? 200 : 340} height={isMobile ? 200 : 340} color="#fff" />
        </div>
      </div>

      <div
        className={`relative mx-auto max-w-[1440px] ${isMobile ? 'px-4 py-6' : 'px-6 py-10 lg:px-10'}`}
      >
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className="grid h-12 w-12 shrink-0 place-items-center rounded-md border backdrop-blur-sm"
              style={{
                backgroundColor: `color-mix(in srgb, ${identity.color} 22%, transparent)`,
                borderColor: `color-mix(in srgb, ${identity.color} 55%, transparent)`,
              }}
            >
              <Icon width={24} height={24} color={identity.color} />
            </span>
            <div>
              <h2
                dir="ltr"
                className={`text-start font-extrabold leading-[1.2] text-white ${
                  isMobile ? 'text-xl' : 'text-[28px]'
                }`}
              >
                {section.name}
              </h2>
              <p className="mt-0.5 text-sm font-semibold text-white/75">
                {identity.labelAr}
                {!loading && mods.length > 0 ? (
                  <span className="tabular-nums">
                    {' '}
                    · أحدث {formatNumber(visible.length)} تعريبات
                  </span>
                ) : null}
              </p>
            </div>
          </div>
          <Button
            asChild
            variant="outline"
            size="sm"
            className="min-h-[44px] shrink-0 rounded-md border-white/30 bg-black/30 font-bold text-white backdrop-blur-sm hover:bg-black/50 hover:text-white"
          >
            <Link href={`/platform/${section.key}`}>
              عرض الكل
              <ArrowLeft className="ms-1.5 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>

        {isMobile ? (
          <div className="grid grid-cols-2 gap-3">
            {showSkeleton ? (
              Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className={i === 0 ? 'col-span-2' : undefined}>
                  <HomeGameCardSkeleton wide={i === 0} />
                </div>
              ))
            ) : visible.length === 0 ? (
              <p className="col-span-full py-8 text-sm font-semibold text-white/80">
                لا توجد تعريبات في هذا القسم بعد
              </p>
            ) : (
              visible.map((m, i) => (
                <div key={m.id} className={i === 0 ? 'col-span-2' : undefined}>
                  <HomeGameCard mod={m} wide={i === 0} />
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
            {showSkeleton ? (
              Array.from({ length: 10 }).map((_, i) => <HomeGameCardSkeleton key={i} />)
            ) : visible.length === 0 ? (
              <p className="col-span-full py-8 text-sm font-semibold text-white/80">
                لا توجد تعريبات في هذا القسم بعد
              </p>
            ) : (
              visible.map((m) => <HomeGameCard key={m.id} mod={m} />)
            )}
          </div>
        )}
      </div>
    </section>
  )
}

/* ===== السلاسل — فهرس تحريري: رقم كبير + عمل فني + أعداد ===== */

export function HomeSeriesSection({
  series,
  loading,
  variant,
}: {
  series: SeriesSummary[]
  loading: boolean
  variant: 'desktop' | 'mobile'
}) {
  const isMobile = variant === 'mobile'
  const items = series.slice(0, isMobile ? 3 : 6)
  return (
    <section aria-label="سلاسل التعريبات">
      <HomeSectionHeading
        title="سلاسل التعريبات"
        subtitle="استكشف التعريبات حسب السلسلة"
        href="/series"
        count={loading ? undefined : items.length}
      />
      {loading ? (
        <div className={isMobile ? 'space-y-3' : 'grid grid-cols-12 gap-4'}>
          {Array.from({ length: isMobile ? 3 : 6 }).map((_, i) => (
            <div
              key={i}
              aria-hidden="true"
              className={`animate-pulse rounded-md bg-secondary ${
                isMobile
                  ? 'h-24'
                  : i === 0
                    ? 'col-span-7 h-56'
                    : i === 1
                      ? 'col-span-5 h-56'
                      : 'col-span-3 h-40'
              }`}
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="py-8 text-sm font-semibold text-muted-foreground">
          لا توجد سلاسل تعريبات بعد
        </p>
      ) : isMobile ? (
        <ol className="divide-y divide-border border-y border-border">
          {items.map((s, i) => (
            <li key={s.name}>
              <ErrorBoundary label="series card" fallback={null}>
                <Link
                  href={s.slug ? `/series/${s.slug}` : `/series/${encodeURIComponent(s.name)}`}
                  className="group flex min-h-[44px] items-center gap-3 py-3"
                >
                  <span
                    dir="ltr"
                    className="w-8 shrink-0 text-lg font-extrabold tabular-nums text-muted-foreground"
                  >
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="relative h-14 w-20 shrink-0 overflow-hidden rounded-md bg-muted">
                    {s.thumbnailUrl ? (
                      <Image
                        src={s.thumbnailUrl}
                        alt=""
                        fill
                        sizes="80px"
                        quality={50}
                        loading="lazy"
                        placeholder="blur"
                        blurDataURL={BLUR_PLACEHOLDER}
                        className="object-cover"
                      />
                    ) : (
                      <span className="grid h-full place-items-center text-muted-foreground">
                        <Layers className="h-5 w-5" aria-hidden="true" />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-foreground group-hover:text-primary">
                      {s.name}
                    </span>
                    <span className="mt-0.5 block text-xs font-semibold tabular-nums text-muted-foreground">
                      {formatNumber(s.count)} تعريب · {formatNumber(s.downloads)} تحميل
                    </span>
                  </span>
                  <ArrowLeft
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </ErrorBoundary>
            </li>
          ))}
        </ol>
      ) : (
        <ol className="grid grid-cols-12 gap-4">
          {items.map((s, i) => (
            <li
              key={s.name}
              className={
                i === 0 ? 'col-span-7' : i === 1 ? 'col-span-5' : 'col-span-6 xl:col-span-3'
              }
            >
              <ErrorBoundary label="series card" fallback={null}>
                <Link
                  href={s.slug ? `/series/${s.slug}` : `/series/${encodeURIComponent(s.name)}`}
                  className={`group relative flex flex-col justify-end overflow-hidden rounded-md border border-border bg-card p-4 ${
                    i < 2 ? 'h-56' : 'h-40'
                  }`}
                >
                  {s.thumbnailUrl ? (
                    <Image
                      src={s.thumbnailUrl}
                      alt=""
                      fill
                      sizes="(max-width: 1280px) 50vw, 720px"
                      quality={75}
                      loading="lazy"
                      placeholder="blur"
                      blurDataURL={BLUR_PLACEHOLDER}
                      className="object-cover opacity-60 transition duration-300 group-hover:scale-[1.03] group-hover:opacity-80"
                    />
                  ) : null}
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent"
                  />
                  <span
                    dir="ltr"
                    aria-hidden="true"
                    className="absolute end-4 top-3 text-3xl font-extrabold tabular-nums text-white/35"
                  >
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="relative">
                    <span
                      className={`block truncate font-extrabold text-white group-hover:text-primary ${
                        i === 0 ? 'text-2xl' : 'text-lg'
                      }`}
                    >
                      {s.name}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold tabular-nums text-white/80">
                      <span className="inline-flex items-center gap-1">
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatNumber(s.count)} تعريب
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        {formatNumber(s.downloads)} تحميل
                      </span>
                    </span>
                  </span>
                </Link>
              </ErrorBoundary>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/* ===== الفرق — بطاقات شعار بهوية الفريق، لا بطاقات ألعاب ===== */

export function HomeTeamsSection({
  teams,
  teamsLoading,
  teamsError,
  onRetry,
  variant,
}: {
  teams?: HomeTeamSummary[]
  teamsLoading?: boolean
  teamsError?: string | null
  onRetry?: () => void
  variant: 'desktop' | 'mobile'
}) {
  const isMobile = variant === 'mobile'
  const items = (teams || []).slice(0, isMobile ? 3 : 6)
  return (
    <section aria-label="فرق التعريب">
      <HomeSectionHeading
        title="فرق التعريب"
        subtitle="استكشف الفرق والأعمال التي قدّموها"
        href="/teams"
        count={teamsLoading ? undefined : items.length}
      />
      {teamsLoading && items.length === 0 ? (
        <div className={isMobile ? 'space-y-3' : 'grid grid-cols-2 gap-4 xl:grid-cols-3'}>
          {Array.from({ length: isMobile ? 3 : 6 }).map((_, i) => (
            <div
              key={i}
              aria-hidden="true"
              className={`animate-pulse rounded-md bg-secondary ${isMobile ? 'h-[76px]' : 'h-44'}`}
            />
          ))}
        </div>
      ) : items.length > 0 ? (
        isMobile ? (
          <ul className="divide-y divide-border border-y border-border">
            {items.map((t) => (
              <li key={t.id}>
                <ErrorBoundary label="team card" fallback={null}>
                  <Link
                    href={`/teams/${t.slug}`}
                    className="group flex min-h-[44px] items-center gap-3 py-3"
                  >
                    <TeamLogo team={t} size={48} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-foreground group-hover:text-primary">
                        {t.name}
                      </span>
                      <span className="mt-0.5 block text-xs font-semibold tabular-nums text-muted-foreground">
                        {formatNumber(t.modCount)} تعريب
                      </span>
                    </span>
                    <ArrowLeft
                      className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-0.5"
                      aria-hidden="true"
                    />
                  </Link>
                </ErrorBoundary>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="grid grid-cols-2 gap-4 xl:grid-cols-3">
            {items.map((t) => (
              <li key={t.id}>
                <ErrorBoundary label="team card" fallback={null}>
                  <Link
                    href={`/teams/${t.slug}`}
                    className="group block overflow-hidden rounded-md border border-border bg-card transition-colors hover:border-foreground/30"
                  >
                    <span className="relative block h-20 overflow-hidden bg-muted">
                      {t.bannerUrl ? (
                        <Image
                          src={t.bannerUrl}
                          alt=""
                          fill
                          sizes="(max-width: 1280px) 50vw, 440px"
                          quality={50}
                          loading="lazy"
                          placeholder="blur"
                          blurDataURL={BLUR_PLACEHOLDER}
                          className="object-cover opacity-80 transition duration-300 group-hover:scale-[1.03] group-hover:opacity-100"
                        />
                      ) : null}
                      <span
                        aria-hidden="true"
                        className="absolute inset-0 bg-gradient-to-t from-card to-transparent"
                      />
                    </span>
                    <span className="block px-4 pb-4">
                      <span className="relative z-10 -mt-8 mb-2 block">
                        <TeamLogo team={t} size={64} ring />
                      </span>
                      <span className="block truncate text-base font-extrabold text-foreground group-hover:text-primary">
                        {t.name}
                      </span>
                      <span className="mt-2 flex items-center justify-between border-t border-border pt-2.5 text-xs font-semibold text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <Users className="h-3.5 w-3.5" aria-hidden="true" />
                          {formatNumber(t.modCount)} تعريب
                        </span>
                        <span className="inline-flex items-center gap-1 font-bold text-foreground">
                          أعمال الفريق
                          <ArrowLeft
                            className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5"
                            aria-hidden="true"
                          />
                        </span>
                      </span>
                    </span>
                  </Link>
                </ErrorBoundary>
              </li>
            ))}
          </ul>
        )
      ) : teamsError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 py-8">
          <p className="text-sm font-semibold text-muted-foreground">تعذر تحميل فرق التعريب</p>
          {onRetry ? (
            <Button
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="min-h-[44px] rounded-md font-bold"
            >
              إعادة المحاولة
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="py-8 text-sm font-semibold text-muted-foreground">لا توجد فرق تعريب بعد</p>
      )}
    </section>
  )
}

function TeamLogo({
  team,
  size,
  ring = false,
}: {
  team: HomeTeamSummary
  size: number
  ring?: boolean
}) {
  if (team.logoUrl) {
    return (
      <Image
        src={team.logoUrl}
        alt={`شعار ${team.name}`}
        width={size}
        height={size}
        loading="lazy"
        unoptimized
        className={`shrink-0 rounded-full border border-border bg-card object-cover ${
          ring ? 'ring-4 ring-card' : ''
        }`}
        style={{ width: size, height: size }}
        onError={(e) => {
          ;(e.currentTarget as HTMLImageElement).style.display = 'none'
        }}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full border border-border bg-secondary font-extrabold text-foreground ${
        ring ? 'ring-4 ring-card' : ''
      }`}
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {team.name.trim().charAt(0) || '؟'}
    </span>
  )
}
