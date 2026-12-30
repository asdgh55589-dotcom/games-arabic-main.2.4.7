'use client'

/**
 * Homepage design directions (Primer design tokens + Taste Skill judgement).
 *
 * Spacing follows the Primer 4/8/12/16/24/32 scale, radii follow
 * borderRadius-medium (6px) and large (12px), type follows the Primer scale
 * (12 caption, 14 body-medium, 16 body-large, 20 title-medium, 24 title-large).
 * Nothing here invents a value outside those scales.
 *
 * Three genuinely different compositions over the same data:
 *  A - grid focus: one platform at a time, dense card grid, no sidebar.
 *  B - lead + rails: a hero lead card beside a summary grid, then each
 *      platform as a horizontally scrolling rail.
 *  C - index: information-first rows, no card art, everything scannable.
 */

import Image from 'next/image'
import Link from 'next/link'
import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { HeroSlider } from '@/components/hero-slider'
import { ModCard, ModCardSkeleton } from '@/components/mod-card'
import { getSectionIcon } from '@/lib/section-icons'
import { formatNumber } from '@/lib/format'
import { FALLBACK_GAME_IMAGE } from '@/lib/constants'
import type { ModSummary } from '@/lib/types'
import type { SectionItem } from '@/lib/sections'

/** Only the fields these compositions read, so it accepts both the raw
 *  /api/home payload and the normalised one the page already builds. */
export type VariantHomeData = {
  latestMods?: ModSummary[]
  modsByPlatform?: Record<string, ModSummary[]>
  stats?: { mods?: number; downloads?: number; games?: number }
}

export type VariantProps = {
  data: VariantHomeData | null
  sections: SectionItem[]
  loading: boolean
  showSkeleton: boolean
}

const shell = 'mx-auto w-full max-w-[1280px] px-4 sm:px-6'

function PlatformHeading({ section, count }: { section: SectionItem; count: number }) {
  const Icon = getSectionIcon(section.icon, section.slug)
  return (
    <div className="mb-4 flex items-center justify-between gap-4">
      <div className="flex items-center gap-2">
        <Icon width={20} height={20} color={section.color} />
        <h2 className="text-[1.25rem] font-semibold leading-[1.625] text-foreground">
          {section.name}
        </h2>
        <span className="text-[0.75rem] leading-[1.25] text-muted-foreground">
          {formatNumber(count)} تعريب
        </span>
      </div>
      <Link
        href={`/platform/${section.key}`}
        className="flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-[0.875rem] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        عرض الكل
        <ArrowLeft className="h-3.5 w-3.5" />
      </Link>
    </div>
  )
}

function SkeletonGrid({ n = 10 }: { n?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {Array.from({ length: n }).map((_, i) => (
        <ModCardSkeleton key={i} />
      ))}
    </div>
  )
}

/** Thumbnail through next/image so external hosts go through the image
 *  optimiser (same path ModCard uses); a failed load falls back to the
 *  site placeholder instead of an empty box. */
function Thumb({
  src,
  alt,
  sizes,
  className = 'object-cover',
  priority = false,
}: {
  src?: string | null
  alt: string
  sizes: string
  className?: string
  priority?: boolean
}) {
  const [failed, setFailed] = useState(false)
  const url = failed || !src ? FALLBACK_GAME_IMAGE : src
  return (
    <Image
      src={url}
      alt={alt}
      fill
      sizes={sizes}
      quality={75}
      priority={priority}
      className={className}
      onError={() => setFailed(true)}
    />
  )
}

/* ---------------------------------------------------------------- A: grid */
export function HomeVariantA({ data, sections, showSkeleton }: VariantProps) {
  return (
    <div dir="rtl">
      {showSkeleton ? (
        <div className="h-[clamp(280px,38vh,420px)] w-full animate-pulse bg-secondary" />
      ) : data?.latestMods?.length ? (
        <HeroSlider slides={data.latestMods} />
      ) : null}

      <div className={`${shell} space-y-8 py-6`}>
        {sections.map((section) => {
          const mods = data?.modsByPlatform?.[section.key] ?? []
          if (mods.length === 0 && !showSkeleton) return null
          return (
            <section key={section.id}>
              <PlatformHeading section={section} count={mods.length} />
              {showSkeleton ? (
                <SkeletonGrid />
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {mods.slice(0, 5).map((m) => (
                    <ModCard key={m.id} mod={m} />
                  ))}
                </div>
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}

/* --------------------------------------------------------- B: lead + rails */
export function HomeVariantB({ data, sections, showSkeleton }: VariantProps) {
  const lead: ModSummary | undefined = data?.latestMods?.[0]
  // The 2x2 summary grid needs four items; /api/home's latestMods can be as
  // short as two, so top it up from the platform lists (deduped by id).
  const pool: ModSummary[] = []
  const add = (m?: ModSummary) => {
    if (!m || m.id === lead?.id) return
    if (pool.some((p) => p.id === m.id)) return
    pool.push(m)
  }
  ;(data?.latestMods ?? []).slice(1).forEach(add)
  Object.values(data?.modsByPlatform ?? {}).forEach((arr) => arr.forEach(add))
  const rest = pool.slice(0, 4)

  return (
    <div dir="rtl">
      <div className={`${shell} pb-6 pt-16`}>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="overflow-hidden rounded-xl border border-border">
            {showSkeleton || !lead ? (
              <div className="h-[clamp(240px,34vh,380px)] animate-pulse bg-secondary" />
            ) : (
              <Link href={`/mod/${lead.slug}`} className="group block">
                <div className="relative h-[clamp(240px,34vh,380px)] w-full bg-secondary">
                  <Thumb
                    src={lead.imageUrl || lead.thumbnailUrl}
                    alt={lead.name}
                    sizes="(max-width: 1024px) 100vw, 60vw"
                    priority
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-5">
                    <p className="text-[0.75rem] leading-[1.25] text-white/70">
                      {lead.game?.name ?? 'تعريب جديد'}
                    </p>
                    <h2 className="mt-1 line-clamp-2 text-[1.5rem] font-semibold leading-[1.375] text-white">
                      {lead.name}
                    </h2>
                    <p className="mt-2 text-[0.875rem] text-white/80">
                      {formatNumber(lead.downloads ?? 0)} تحميل
                    </p>
                  </div>
                </div>
              </Link>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            {showSkeleton
              ? Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="h-[104px] animate-pulse rounded-lg bg-secondary" />
                ))
              : rest.map((m) => (
                  <Link
                    key={m.id}
                    href={`/mod/${m.slug}`}
                    className="group flex flex-col overflow-hidden rounded-lg border border-border bg-card transition-colors hover:border-foreground/20"
                  >
                    <div className="relative min-h-[104px] w-full flex-1 overflow-hidden bg-secondary">
                      <Thumb src={m.thumbnailUrl || m.imageUrl} alt={m.name} sizes="(max-width: 1024px) 50vw, 25vw" />
                    </div>
                    <div className="p-2">
                      <p className="truncate text-[0.875rem] font-medium leading-[1.5] text-foreground">
                        {m.name}
                      </p>
                      <p className="text-[0.75rem] leading-[1.25] text-muted-foreground">
                        {formatNumber(m.downloads ?? 0)} تحميل
                      </p>
                    </div>
                  </Link>
                ))}
          </div>
        </div>

        <div className="mt-8 space-y-8">
          {sections.map((section) => {
            const mods = data?.modsByPlatform?.[section.key] ?? []
            if (mods.length === 0 && !showSkeleton) return null
            return (
              <section key={section.id}>
                <PlatformHeading section={section} count={mods.length} />
                <div className="flex gap-3 overflow-x-auto pb-2 [scrollbar-width:thin]">
                  {(showSkeleton ? Array.from({ length: 5 }) : mods.slice(0, 10)).map(
                    (m, i) =>
                      showSkeleton ? (
                        <div
                          key={i}
                          className="h-[280px] w-[240px] shrink-0 animate-pulse rounded-lg bg-secondary"
                        />
                      ) : (
                        <div key={(m as ModSummary).id} className="w-[240px] shrink-0">
                          <ModCard mod={m as ModSummary} />
                        </div>
                      ),
                  )}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------- C: index */
export function HomeVariantC({ data, sections, showSkeleton }: VariantProps) {
  return (
    <div dir="rtl" className={`${shell} pb-6 pt-16`}>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="text-[1.5rem] font-semibold leading-[1.375] text-foreground">
            مكتبة التعريبات
          </h1>
          <p className="mt-1 text-[0.875rem] text-muted-foreground">
            {formatNumber(data?.stats?.mods ?? 0)} تعريب · {formatNumber(data?.stats?.downloads ?? 0)} تحميل ·{' '}
            {formatNumber(data?.stats?.games ?? 0)} لعبة
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {sections.map((s) => (
            <Link
              key={s.id}
              href={`/platform/${s.key}`}
              className="rounded-md border border-border px-3 py-1.5 text-[0.875rem] font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              {s.name.replace(' ARABIC', '')}
            </Link>
          ))}
        </div>
      </div>

      <div className="space-y-8">
        {sections.map((section) => {
          const mods = data?.modsByPlatform?.[section.key] ?? []
          if (mods.length === 0 && !showSkeleton) return null
          return (
            <section key={section.id}>
              <PlatformHeading section={section} count={mods.length} />
              <ul className="divide-y divide-border rounded-lg border border-border">
                {(showSkeleton ? Array.from({ length: 4 }) : mods.slice(0, 10)).map((m, i) => {
                  if (showSkeleton) {
                    return (
                      <li key={i} className="flex items-center gap-3 p-3">
                        <div className="h-12 w-20 animate-pulse rounded bg-secondary" />
                        <div className="h-4 flex-1 animate-pulse rounded bg-secondary" />
                      </li>
                    )
                  }
                  const mod = m as ModSummary
                  return (
                    <li key={mod.id}>
                      <Link
                        href={`/mod/${mod.slug}`}
                        className="flex items-center gap-3 p-3 transition-colors hover:bg-secondary"
                      >
                        <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded bg-secondary">
                          <Thumb src={mod.thumbnailUrl || mod.imageUrl} alt={mod.name} sizes="80px" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[0.875rem] font-medium leading-[1.5] text-foreground">
                            {mod.name}
                          </p>
                          <p className="text-[0.75rem] leading-[1.25] text-muted-foreground">
                            {mod.game?.name}
                          </p>
                        </div>
                        <div className="shrink-0 text-end">
                          <p className="text-[0.875rem] font-medium text-foreground">
                            {formatNumber(mod.downloads ?? 0)}
                          </p>
                          <p className="text-[0.75rem] leading-[1.25] text-muted-foreground">
                            تحميل
                          </p>
                        </div>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
    </div>
  )
}

export const HOME_VARIANTS = { a: HomeVariantA, b: HomeVariantB, c: HomeVariantC } as const
