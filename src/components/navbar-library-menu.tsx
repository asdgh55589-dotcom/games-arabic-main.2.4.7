'use client'

import { ArrowRight, ChevronLeft, Layers, Loader2, Package, Star } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatNumber } from '@/lib/format'
import { getSectionIcon } from '@/lib/section-icons'
import type { SectionItem } from '@/lib/sections'
import type { ModSummary } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * Hierarchical library navigation (Design V2, Batch 1.2).
 *
 * Three levels, all backed by data/routes that already exist:
 *   L1 family    PC / PlayStation / Xbox / Nintendo / Android
 *   L2 category  existing section keys only (PS5…PS1, X360, NS, …)
 *   L3 mods      GET /api/mods?platform=<key> (same call the platform page
 *                makes), each row linking to the existing /mod/[slug] route,
 *                plus a view-all link to the existing /platform/[key] route.
 * Below the hierarchy, series entries from the existing GET /api/series
 * (real modCount/totalDownloads) link to /series/[slug], with عرض كل
 * السلاسل to /series. No new routes, categories, or API surface.
 */
export const LIBRARY_FAMILIES: { label: string; keys: string[] }[] = [
  { label: 'PC', keys: ['PC'] },
  { label: 'PlayStation', keys: ['PS5', 'PS4', 'PS3', 'PS2', 'PS1'] },
  { label: 'Xbox', keys: ['X360'] },
  { label: 'Nintendo', keys: ['NS'] },
  { label: 'Android', keys: ['ANDROID'] },
]

const MODS_PER_CATEGORY = 6

type ModsState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; mods: ModSummary[] }

/** Fetch (and cache per category) the top localizations for one platform key. */
function useCategoryMods(key: string | null, enabled: boolean) {
  const cacheRef = useRef(new Map<string, ModSummary[]>())
  const [state, setState] = useState<ModsState>({ status: 'loading' })
  const [retryNonce, setRetryNonce] = useState(0)

  useEffect(() => {
    if (!enabled || !key) return
    const cached = cacheRef.current.get(key)
    if (cached) {
      setState({ status: 'ready', mods: cached })
      return
    }
    const controller = new AbortController()
    setState({ status: 'loading' })
    const params = new URLSearchParams({
      platform: key,
      sort: 'downloads',
      page: '1',
      limit: String(MODS_PER_CATEGORY),
    })
    fetch(`/api/mods?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`mods ${res.status}`)
        const json = (await res.json()) as { data?: ModSummary[] }
        const mods = Array.isArray(json.data) ? json.data : []
        cacheRef.current.set(key, mods)
        setState({ status: 'ready', mods })
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setState({ status: 'error' })
      })
    return () => controller.abort()
  }, [key, enabled, retryNonce])

  const retry = useCallback(() => setRetryNonce((n) => n + 1), [])
  return { state, retry }
}

/**
 * Series entries (owner correction): the library panel carries real series
 * cards — same shape/treatment as the existing /series cards
 * (src/views/series.tsx: banner behind at low opacity, icon, name,
 * «X تعريب · Y تحميل») — fed by the existing GET /api/series, whose
 * modCount/totalDownloads are the stored real counts. Nothing is invented:
 * a failed fetch shows an error + retry, never placeholder numbers.
 * Fetched lazily on first panel/sheet open and cached for the session.
 */
interface SeriesEntry {
  id: string
  slug: string
  name: string
  bannerUrl: string
  logoUrl: string
  isFeatured: boolean
  isOfficial: boolean
  modCount: number
  totalDownloads: number
}

type SeriesState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; series: SeriesEntry[] }

let seriesCache: SeriesEntry[] | null = null

function useSeriesEntries() {
  const [state, setState] = useState<SeriesState>(() =>
    seriesCache ? { status: 'ready', series: seriesCache } : { status: 'loading' },
  )
  const [retryNonce, setRetryNonce] = useState(0)

  useEffect(() => {
    if (seriesCache) {
      setState({ status: 'ready', series: seriesCache })
      return
    }
    const controller = new AbortController()
    setState({ status: 'loading' })
    fetch('/api/series', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`series ${res.status}`)
        const json = (await res.json()) as { data?: unknown }
        const rows = Array.isArray(json.data) ? json.data : []
        // Keep only rows with a real slug/name and numeric counts.
        const series = rows.filter(
          (r): r is SeriesEntry =>
            !!r &&
            typeof r === 'object' &&
            typeof (r as SeriesEntry).slug === 'string' &&
            typeof (r as SeriesEntry).name === 'string' &&
            Number.isFinite((r as SeriesEntry).modCount) &&
            Number.isFinite((r as SeriesEntry).totalDownloads),
        )
        seriesCache = series
        setState({ status: 'ready', series })
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setState({ status: 'error' })
      })
    return () => controller.abort()
  }, [retryNonce])

  const retry = useCallback(() => setRetryNonce((n) => n + 1), [])
  return { state, retry }
}

/** One series entry: the whole card is the link/button. Neutral surface —
 *  the series' own banner/logo sits behind at low opacity (slightly
 *  visible, stronger on hover), exactly like the /series cards. */
function SeriesEntryCard({
  entry,
  pathname,
  onNavigate,
  column,
}: {
  entry: SeriesEntry
  pathname: string
  onNavigate: () => void
  column?: boolean
}) {
  const href = `/series/${entry.slug}`
  const isCurrent = pathname === href
  const backdrop = entry.bannerUrl || entry.logoUrl
  const iconLogo = entry.bannerUrl && entry.logoUrl ? entry.logoUrl : null
  return (
    <Link
      href={href}
      data-library-col={column ? '4' : undefined}
      aria-current={isCurrent ? 'page' : undefined}
      onClick={onNavigate}
      className={cn(
        'group relative flex min-h-[80px] items-center gap-3 overflow-hidden rounded-2xl border bg-card px-3.5 py-3 transition-[border-color,transform] duration-150',
        'ga-focus-inset motion-safe:active:scale-[0.99]',
        isCurrent
          ? 'border-primary/50 shadow-[inset_0_0_0_1px_var(--primary)]'
          : 'border-white/[0.09] hover:border-white/[0.22]',
      )}
    >
      {backdrop && (
        <Image
          unoptimized
          fill
          sizes="320px"
          src={backdrop}
          alt=""
          loading="lazy"
          className="object-cover opacity-55 transition-opacity duration-150 group-hover:opacity-70"
        />
      )}
      {/* Reading scrim: strongest at the inline-start (right in RTL) where
          the icon + name + counts sit, so the backdrop stays perceptible
          at the far end without hurting contrast. */}
      <span
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-l from-card/95 via-card/65 to-card/20"
      />
      <span
        aria-hidden="true"
        className="relative grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[10px] border border-white/[0.12] bg-white/[0.06] text-muted-foreground"
      >
        {iconLogo ? (
          <Image
            unoptimized
            width={40}
            height={40}
            src={iconLogo}
            alt=""
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <Package className="h-5 w-5" aria-hidden="true" />
        )}
      </span>
      <span className="relative min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm font-bold leading-5 text-foreground">{entry.name}</span>
          {entry.isFeatured && (
            <Star
              className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400"
              aria-hidden="true"
            />
          )}
          {entry.isOfficial && (
            <span className="shrink-0 rounded bg-primary/20 px-1.5 py-0.5 text-xs font-bold leading-none text-ga-accent-text">
              رسمي
            </span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-xs leading-5 text-muted-foreground tabular-nums">
          {formatNumber(entry.modCount)} تعريب · {formatNumber(entry.totalDownloads)} تحميل
        </span>
      </span>
      <ChevronLeft
        className="relative h-4 w-4 shrink-0 text-foreground/55 transition-transform duration-150 motion-safe:group-hover:-translate-x-0.5"
        aria-hidden="true"
      />
    </Link>
  )
}

function SeriesSection({
  pathname,
  onNavigate,
  limit,
  columns,
}: {
  pathname: string
  onNavigate: () => void
  limit: number
  columns: 1 | 3
}) {
  const { state, retry } = useSeriesEntries()
  const gridClass = columns === 3 ? 'grid grid-cols-3 gap-2.5' : 'grid grid-cols-1 gap-2.5'
  return (
    <section aria-label="سلاسل التعريبات">
      <div className="mb-2 flex items-center justify-between gap-2 px-1">
        <p className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground">
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          سلاسل التعريبات
        </p>
        <Link
          href="/series"
          onClick={onNavigate}
          aria-current={pathname === '/series' ? 'page' : undefined}
          className="shrink-0 rounded-md px-1.5 py-1 text-xs font-bold text-ga-accent-text transition-colors hover:bg-primary/10 ga-focus-inset"
        >
          عرض كل السلاسل
        </Link>
      </div>
      {state.status === 'loading' ? (
        <div className={gridClass} role="status" aria-label="جارٍ تحميل السلاسل">
          {Array.from({ length: columns === 3 ? 6 : 3 }).map((_, i) => (
            <div key={i} aria-hidden="true" className="h-20 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : state.status === 'error' ? (
        <div className="px-1 py-2 text-sm text-muted-foreground" role="alert">
          <p>تعذّر تحميل السلاسل الآن.</p>
          <button
            type="button"
            onClick={retry}
            className="mt-1 min-h-[40px] rounded-lg px-2.5 font-bold text-ga-accent-text transition-colors hover:bg-primary/10 ga-focus-inset"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : state.series.length === 0 ? (
        <p className="px-1 py-2 text-sm text-muted-foreground">لا توجد سلاسل منشورة بعد.</p>
      ) : (
        <ul className={gridClass}>
          {state.series.slice(0, limit).map((entry) => (
            <li key={entry.id} className="min-w-0">
              <SeriesEntryCard
                entry={entry}
                pathname={pathname}
                onNavigate={onNavigate}
                column={columns === 3}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface LibrarySelection {
  family: string
  key: string
}

function initialSelection(resolvedPlatform: string | null): LibrarySelection {
  const family = LIBRARY_FAMILIES.find((f) => resolvedPlatform && f.keys.includes(resolvedPlatform))
  if (family && resolvedPlatform) return { family: family.label, key: resolvedPlatform }
  return { family: LIBRARY_FAMILIES[0].label, key: LIBRARY_FAMILIES[0].keys[0] }
}

/** Platform visual identities: two-stop translucent gradients, never solid
 *  saturated blocks. Each generation keeps its own recognisable treatment
 *  (PS1 slate, PS2 indigo/black, PS3 cyan/black, PS4 deep blue, PS5
 *  light blue/white-blue, Xbox green, Switch red, PC cyan, Android green). */
const PLATFORM_IDENTITY: Record<string, { from: string; to: string; label: string }> = {
  PC: { from: '#38bdf8', to: '#1e3a5f', label: 'PC' },
  PS5: { from: '#a8c8ff', to: '#0e6fff', label: 'PS5' },
  PS4: { from: '#2f9bff', to: '#003791', label: 'PS4' },
  PS3: { from: '#22d3ee', to: '#164e63', label: 'PS3' },
  PS2: { from: '#818cf8', to: '#111827', label: 'PS2' },
  PS1: { from: '#cbd5e1', to: '#475569', label: 'PS1' },
  X360: { from: '#4ade80', to: '#14532d', label: 'Xbox 360' },
  NS: { from: '#fb7185', to: '#7f1d1d', label: 'Switch' },
  ANDROID: { from: '#34d399', to: '#064e3b', label: 'Android' },
}
const FAMILY_IDENTITY: Record<string, { from: string; to: string }> = {
  PC: PLATFORM_IDENTITY.PC,
  PlayStation: { from: '#4f8ff7', to: '#0b2a5b' },
  Xbox: PLATFORM_IDENTITY.X360,
  Nintendo: PLATFORM_IDENTITY.NS,
  Android: PLATFORM_IDENTITY.ANDROID,
}
/** Famous-game artwork behind every platform/generation button (owner
 *  correction 2026-12-29: real game art, never colour/gradient alone).
 *  Runtime check that day: GET /api/mods?platform=<key>&sort=downloads on
 *  production returned rows only for PC (PS5/PS4/PS3/PS2/PS1/X360/NS/
 *  ANDROID were empty) and the design/v2 preview is behind Vercel
 *  Authentication, so top-download artwork cannot cover the menu. These
 *  bundled, visually verified key-art files (public/platform-artwork/,
 *  sources documented in docs/frontend/styling.md) are the background;
 *  the platform gradient survives only as a tint/scrim over the art. */
export const PLATFORM_ARTWORK: Record<string, { src: string; game: string; position: string }> = {
  PC: { src: '/platform-artwork/pc.jpg', game: 'The Witcher 3: Wild Hunt', position: '50% 32%' },
  PS5: { src: '/platform-artwork/ps5.jpg', game: 'God of War Ragnarök', position: '50% 38%' },
  PS4: { src: '/platform-artwork/ps4.jpg', game: 'Horizon Zero Dawn', position: '50% 42%' },
  PS3: { src: '/platform-artwork/ps3.jpg', game: 'The Last of Us', position: '50% 32%' },
  PS2: { src: '/platform-artwork/ps2.jpg', game: 'GTA: San Andreas', position: '50% 38%' },
  PS1: { src: '/platform-artwork/ps1.jpg', game: 'Final Fantasy VII', position: '50% 42%' },
  X360: { src: '/platform-artwork/x360.jpg', game: 'Halo 3', position: '50% 42%' },
  NS: { src: '/platform-artwork/ns.jpg', game: 'Zelda: Breath of the Wild', position: '50% 36%' },
  ANDROID: { src: '/platform-artwork/android.jpg', game: 'Genshin Impact', position: '50% 32%' },
}
const FAMILY_ARTWORK_KEY: Record<string, string> = {
  PC: 'PC',
  PlayStation: 'PS5',
  Xbox: 'X360',
  Nintendo: 'NS',
  Android: 'ANDROID',
}
type Identity = { from: string; to: string }
const identityFor = (key: string, color?: string): Identity =>
  PLATFORM_IDENTITY[key] ?? { from: color ?? '#94a3b8', to: '#1f2937' }

// Owner correction: the button background IS the famous game's artwork
// (PLATFORM_ARTWORK), with the platform identity kept as a tinted gradient
// overlay + a dark reading scrim strongest at the inline-start (right in
// RTL) where icon + name sit. No glow/shadow halo anywhere; selected only
// brightens the art, lightens the scrim and firms the hairline border.
const platformBorder = (id: Identity, selected: boolean): React.CSSProperties => ({
  borderColor: selected
    ? `color-mix(in srgb, ${id.from} 65%, transparent)`
    : 'rgb(255 255 255 / 0.14)',
})

function PlatformArtwork({
  artworkKey,
  identity,
  selected,
}: {
  artworkKey: string
  identity: Identity
  selected: boolean
}) {
  const art = PLATFORM_ARTWORK[artworkKey]
  if (!art) return null
  return (
    <>
      <Image
        fill
        sizes="(max-width: 768px) 100vw, 320px"
        src={art.src}
        alt=""
        loading="lazy"
        style={{ objectPosition: art.position }}
        className={cn(
          'object-cover transition-[opacity,transform] duration-200 motion-safe:group-hover:scale-[1.04]',
          selected ? 'opacity-100' : 'opacity-90 group-hover:opacity-100',
        )}
      />
      {/* Platform-tinted gradient over the artwork (identity colour wash,
          stronger at the far end so the art still reads as that platform). */}
      <span
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          backgroundImage: `linear-gradient(to left, transparent 42%, color-mix(in srgb, ${identity.from} ${selected ? 30 : 38}%, transparent))`,
        }}
      />
      {/* Dark reading scrim: opaque at the inline-start, clearing toward
          the far end where the artwork subject shows. */}
      <span
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          backgroundImage: `linear-gradient(to left, rgb(5 8 14 / ${selected ? 0.78 : 0.84}), rgb(5 8 14 / ${selected ? 0.38 : 0.48}) 48%, rgb(5 8 14 / ${selected ? 0.04 : 0.12}))`,
        }}
      />
    </>
  )
}

const tileStyle = (id: Identity, selected: boolean): React.CSSProperties => ({
  backgroundImage: `linear-gradient(145deg, color-mix(in srgb, ${id.from} ${selected ? 42 : 30}%, rgb(5 8 14 / 0.72)), color-mix(in srgb, ${id.to} ${selected ? 48 : 36}%, rgb(5 8 14 / 0.72)))`,
  border: `1px solid color-mix(in srgb, ${id.from} ${selected ? 60 : 40}%, transparent)`,
  color: `color-mix(in srgb, ${id.from} ${selected ? 55 : 40}%, white)`,
})

const rowClass = (selected: boolean, level: 1 | 2 = 2) =>
  cn(
    // Series-card shape: larger whole-button surface, icon tile + name +
    // secondary line, famous-game artwork background (PlatformArtwork), hairline
    // border, no shadow/glow.
    'group relative flex w-full items-center gap-3.5 overflow-hidden whitespace-nowrap rounded-2xl border bg-card px-4 py-4 text-start font-bold transition-[border-color,transform] duration-150',
    level === 1 ? 'min-h-[96px] text-lg leading-7' : 'min-h-[88px] text-base leading-6',
    'ga-focus-inset',
    'motion-safe:active:scale-[0.99] hover:border-white/[0.22]',
    selected ? 'text-white' : 'text-white/90 hover:text-white',
  )

function PlatformTile({
  Icon,
  identity,
  selected,
  size = 36,
}: {
  Icon: React.ComponentType<{ width?: number; height?: number; className?: string }>
  identity: Identity
  selected: boolean
  size?: number
}) {
  return (
    <span
      aria-hidden="true"
      className="relative grid shrink-0 place-items-center rounded-xl transition-transform duration-150 motion-safe:group-hover:scale-105"
      style={{ ...tileStyle(identity, selected), width: size, height: size }}
    >
      <Icon width={size >= 50 ? 26 : 22} height={size >= 50 ? 26 : 22} />
    </span>
  )
}

/** Series-card label block: platform name over a quiet secondary line. */
function PlatformLabel({ name, sub }: { name: string; sub: string }) {
  return (
    <span className="relative min-w-0 flex-1 [text-shadow:0_1px_8px_rgb(0_0_0/0.75)]">
      <span className="block truncate">{name}</span>
      <span
        dir="auto"
        className="mt-1 block truncate text-xs font-semibold leading-5 text-white/85"
      >
        {sub}
      </span>
    </span>
  )
}

const currentBar = (id: Identity) => (
  <span
    aria-hidden="true"
    className="absolute inset-y-2.5 start-0 w-[3px] rounded-full"
    style={{ background: id.from }}
  />
)

function ModRows({
  state,
  retry,
  pathname,
  onNavigate,
}: {
  state: ModsState
  retry: () => void
  pathname: string
  onNavigate: () => void
}) {
  if (state.status === 'loading') {
    return (
      <div
        className="flex items-center gap-2 px-2.5 py-6 text-sm text-muted-foreground"
        role="status"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        جارٍ تحميل التعريبات…
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div className="px-2.5 py-6 text-sm text-muted-foreground">
        <p>تعذّر تحميل التعريبات الآن.</p>
        <button
          type="button"
          onClick={retry}
          className="mt-2 min-h-[40px] rounded-lg px-2.5 font-bold text-ga-accent-text transition-colors hover:bg-primary/10 ga-focus-inset"
        >
          إعادة المحاولة
        </button>
      </div>
    )
  }
  if (state.mods.length === 0) {
    return (
      <p className="px-2.5 py-6 text-sm text-muted-foreground">لا توجد تعريبات منشورة هنا بعد.</p>
    )
  }
  return (
    <ul className="space-y-0.5">
      {state.mods.map((mod) => {
        const href = `/mod/${mod.slug}`
        const isCurrent = pathname === href
        return (
          <li key={mod.id}>
            <Link
              href={href}
              data-library-col="3"
              aria-current={isCurrent ? 'page' : undefined}
              onClick={onNavigate}
              className={cn(
                'flex min-h-[60px] items-center gap-3 rounded-xl px-3 py-2.5 transition-colors',
                'ga-focus-inset',
                isCurrent ? 'bg-primary/15' : 'hover:bg-white/5',
              )}
            >
              {mod.thumbnailUrl ? (
                <Image
                  unoptimized
                  width={64}
                  height={40}
                  src={mod.thumbnailUrl}
                  alt=""
                  loading="lazy"
                  className="h-[40px] w-[64px] shrink-0 rounded-lg object-cover"
                />
              ) : (
                <span className="grid h-[40px] w-[64px] shrink-0 place-items-center rounded-lg bg-secondary">
                  <Package className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-foreground">
                  {mod.name}
                </span>
                {mod.game?.name && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {mod.game.name}
                  </span>
                )}
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

interface LibraryMenuProps {
  sections: SectionItem[]
  resolvedPlatform: string | null
  pathname: string
  /** Called after any navigation out of the menu (close panel / sheet). */
  onNavigate: () => void
}

/**
 * Desktop panel: L1 | L2 | L3 side by side (RTL: L1 at the inline start,
 * i.e. the right). Hover, click, touch and keyboard all move the selection;
 * nothing here navigates until an L3 row or the view-all link is chosen.
 */
export function LibraryMenuPanel({
  sections,
  resolvedPlatform,
  pathname,
  onNavigate,
}: LibraryMenuProps) {
  const [selection, setSelection] = useState<LibrarySelection>(() =>
    initialSelection(resolvedPlatform),
  )
  const { state, retry } = useCategoryMods(selection.key, true)

  const family = useMemo(
    () => LIBRARY_FAMILIES.find((f) => f.label === selection.family) ?? LIBRARY_FAMILIES[0],
    [selection.family],
  )
  const activeSection = sections.find((s) => s.key === selection.key)

  const selectFamily = (label: string) => {
    const next = LIBRARY_FAMILIES.find((f) => f.label === label)
    if (!next) return
    setSelection((prev) => (prev.family === label ? prev : { family: label, key: next.keys[0] }))
  }
  const selectKey = (key: string) =>
    setSelection((prev) => (prev.key === key ? prev : { ...prev, key }))

  // Arrow keys: Up/Down within a column, Left = deeper (RTL forward),
  // Right = back a column, Home/End to the column ends.
  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    const col = target.closest<HTMLElement>('[data-library-col]')?.dataset.libraryCol
    if (!col) return
    const panel = e.currentTarget
    const columnItems = Array.from(
      panel.querySelectorAll<HTMLElement>(`[data-library-col="${col}"]`),
    )
    const index = columnItems.indexOf(
      target.closest<HTMLElement>('[data-library-col]') as HTMLElement,
    )
    const focusItem = (items: HTMLElement[], i: number) => {
      if (items.length === 0) return
      e.preventDefault()
      items[Math.max(0, Math.min(i, items.length - 1))]?.focus()
    }
    if (e.key === 'ArrowDown') focusItem(columnItems, index + 1)
    else if (e.key === 'ArrowUp') focusItem(columnItems, index - 1)
    else if (e.key === 'Home') focusItem(columnItems, 0)
    else if (e.key === 'End') focusItem(columnItems, columnItems.length - 1)
    else if (e.key === 'ArrowLeft' && col !== '4') {
      const next = Array.from(
        panel.querySelectorAll<HTMLElement>(`[data-library-col="${Number(col) + 1}"]`),
      )
      const selectedIdx = next.findIndex((el) => el.getAttribute('aria-pressed') === 'true')
      focusItem(next, selectedIdx >= 0 ? selectedIdx : 0)
    } else if (e.key === 'ArrowRight' && col !== '1') {
      const prev = Array.from(
        panel.querySelectorAll<HTMLElement>(`[data-library-col="${Number(col) - 1}"]`),
      )
      const selectedIdx = prev.findIndex((el) => el.getAttribute('aria-pressed') === 'true')
      focusItem(prev, selectedIdx >= 0 ? selectedIdx : 0)
    }
  }

  return (
    <div
      id="library-menu-panel"
      role="group"
      aria-label="مكتبة التعريبات حسب المنصة"
      onKeyDown={onPanelKeyDown}
      // Solid opaque surface, no backdrop-filter: nested blur inside the
      // header bar made this panel translucent over busy page content.
      style={{ backgroundColor: 'var(--popover)' }}
      className="flex max-h-[calc(100dvh-6.5rem)] w-[min(1120px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-popover text-popover-foreground shadow-[0_24px_60px_rgba(0,0,0,0.5)]"
    >
      {/* Hierarchy stays intact: platform (L1) > generation (L2) >
          localizations (L3). Series entries sit below the three columns
          as their own section, replacing the old single «السلاسل» footer
          link (its /series destination survives as عرض كل السلاسل). */}
      <div className="grid min-h-0 flex-1 grid-cols-[18.5rem_17.5rem_minmax(0,1fr)]">
        {/* L1 — families */}
        <div className="min-h-0 overflow-y-auto overscroll-contain border-e border-white/[0.07] p-3.5">
          <p className="px-2 pb-2.5 pt-1 text-[13px] font-bold text-muted-foreground">المنصة</p>
          <ul className="space-y-2.5">
            {LIBRARY_FAMILIES.map((f) => {
              const first = sections.find((s) => s.key === f.keys[0])
              const Icon = first ? getSectionIcon(first.icon) : Package
              const selected = selection.family === f.label
              const identity =
                selected && activeSection
                  ? identityFor(activeSection.key, activeSection.color)
                  : (FAMILY_IDENTITY[f.label] ?? identityFor(f.keys[0], first?.color))
              const artKey =
                selected && activeSection
                  ? activeSection.key
                  : (FAMILY_ARTWORK_KEY[f.label] ?? f.keys[0])
              return (
                <li key={f.label}>
                  <button
                    type="button"
                    data-library-col="1"
                    aria-pressed={selected}
                    onMouseEnter={() => selectFamily(f.label)}
                    onFocus={() => selectFamily(f.label)}
                    onClick={() => selectFamily(f.label)}
                    className={rowClass(selected, 1)}
                    style={platformBorder(identity, selected)}
                  >
                    <PlatformArtwork artworkKey={artKey} identity={identity} selected={selected} />
                    <PlatformTile Icon={Icon} identity={identity} selected={selected} size={52} />
                    <PlatformLabel name={f.label} sub={PLATFORM_ARTWORK[artKey]?.game ?? ''} />
                    <ChevronLeft
                      className="relative h-5 w-5 shrink-0 text-white/70 transition-transform duration-150 motion-safe:group-hover:-translate-x-0.5"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>

        {/* L2 — existing generations / categories of the selected family */}
        <div className="min-h-0 overflow-y-auto overscroll-contain border-e border-white/[0.07] p-3.5">
          <p className="px-2 pb-2.5 pt-1 text-[13px] font-bold text-muted-foreground">
            الجيل / القسم
          </p>
          <ul className="space-y-2.5">
            {family.keys.map((key) => {
              const section = sections.find((s) => s.key === key)
              if (!section) return null
              const Icon = getSectionIcon(section.icon)
              const selected = selection.key === key
              const isCurrent = resolvedPlatform === key
              const identity = identityFor(key, section.color)
              return (
                <li key={key}>
                  <button
                    type="button"
                    data-library-col="2"
                    aria-pressed={selected}
                    aria-current={isCurrent ? 'page' : undefined}
                    onMouseEnter={() => selectKey(key)}
                    onFocus={() => selectKey(key)}
                    onClick={() => selectKey(key)}
                    className={rowClass(selected, 2)}
                    style={platformBorder(identity, selected)}
                  >
                    <PlatformArtwork artworkKey={key} identity={identity} selected={selected} />
                    {isCurrent && currentBar(identity)}
                    <PlatformTile Icon={Icon} identity={identity} selected={selected} size={48} />
                    <PlatformLabel
                      name={PLATFORM_IDENTITY[key]?.label ?? section.shortLabel ?? section.name}
                      sub={PLATFORM_ARTWORK[key]?.game ?? ''}
                    />
                    <ChevronLeft
                      className="relative h-5 w-5 shrink-0 text-white/70 transition-transform duration-150 motion-safe:group-hover:-translate-x-0.5"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>

        {/* L3 — actual localizations in the selected category */}
        <div className="flex min-h-0 flex-col p-3.5">
          <div
            className="group relative mb-3 flex min-h-[76px] items-center justify-between gap-2 overflow-hidden rounded-2xl border bg-card px-4 py-3"
            style={platformBorder(identityFor(selection.key, activeSection?.color), true)}
          >
            <PlatformArtwork
              artworkKey={selection.key}
              identity={identityFor(selection.key, activeSection?.color)}
              selected
            />
            <p className="relative truncate text-base font-bold text-white">
              أبرز تعريبات{' '}
              <span dir="ltr">{PLATFORM_IDENTITY[selection.key]?.label ?? selection.key}</span>
            </p>
            <Link
              href={`/platform/${selection.key}`}
              onClick={onNavigate}
              aria-current={resolvedPlatform === selection.key ? 'page' : undefined}
              className="relative shrink-0 rounded-lg bg-black/45 px-2.5 py-1.5 text-[13px] font-bold text-white transition-colors hover:bg-black/65 ga-focus-inset"
            >
              عرض الكل
            </Link>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            <ModRows state={state} retry={retry} pathname={pathname} onNavigate={onNavigate} />
          </div>
        </div>
      </div>

      {/* Series localization entries (real counts from GET /api/series) */}
      <div className="shrink-0 border-t border-white/[0.07] p-3.5">
        <SeriesSection pathname={pathname} onNavigate={onNavigate} limit={6} columns={3} />
      </div>
    </div>
  )
}

/**
 * Mobile drill-down for the sheet: L1 list → L2 list → L3 list, each deeper
 * level with an explicit back button. Selection state is local to the sheet.
 */
export function LibraryMenuMobile({
  sections,
  resolvedPlatform,
  pathname,
  onNavigate,
}: LibraryMenuProps) {
  const [level, setLevel] = useState<1 | 2 | 3>(1)
  const [selection, setSelection] = useState<LibrarySelection>(() =>
    initialSelection(resolvedPlatform),
  )
  const { state, retry } = useCategoryMods(selection.key, level === 3)

  const family = LIBRARY_FAMILIES.find((f) => f.label === selection.family) ?? LIBRARY_FAMILIES[0]
  const activeSection = sections.find((s) => s.key === selection.key)

  // Drilling replaces the clicked button, which would drop focus to <body>;
  // move focus to the new level's first control (back button, or the first
  // family when returning to L1). Skip the initial mount.
  const drillRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(false)
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true
      return
    }
    drillRef.current?.querySelector<HTMLElement>('button, a')?.focus()
  }, [level])

  const backButton = (label: string, to: 1 | 2) => (
    <button
      type="button"
      onClick={() => setLevel(to)}
      className="flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-bold text-ga-accent-text transition-colors hover:bg-primary/10 ga-focus-inset"
    >
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  )

  if (level === 1) {
    return (
      <div ref={drillRef}>
        <ul className="space-y-2.5" aria-label="منصات مكتبة التعريبات">
          {LIBRARY_FAMILIES.map((f) => {
            const first = sections.find((s) => s.key === f.keys[0])
            const Icon = first ? getSectionIcon(first.icon) : Package
            const isCurrentFamily = !!resolvedPlatform && f.keys.includes(resolvedPlatform)
            const identity = isCurrentFamily
              ? identityFor(resolvedPlatform as string)
              : (FAMILY_IDENTITY[f.label] ?? identityFor(f.keys[0], first?.color))
            const artKey = isCurrentFamily
              ? (resolvedPlatform as string)
              : (FAMILY_ARTWORK_KEY[f.label] ?? f.keys[0])
            return (
              <li key={f.label}>
                <button
                  type="button"
                  onClick={() => {
                    setSelection({ family: f.label, key: f.keys[0] })
                    setLevel(2)
                  }}
                  className={cn(rowClass(isCurrentFamily, 1), 'min-h-[100px]')}
                  style={platformBorder(identity, isCurrentFamily)}
                >
                  <PlatformArtwork
                    artworkKey={artKey}
                    identity={identity}
                    selected={isCurrentFamily}
                  />
                  {isCurrentFamily && currentBar(identity)}
                  <PlatformTile
                    Icon={Icon}
                    identity={identity}
                    selected={isCurrentFamily}
                    size={56}
                  />
                  <PlatformLabel name={f.label} sub={PLATFORM_ARTWORK[artKey]?.game ?? ''} />
                  {isCurrentFamily && <span className="sr-only">المنصة الحالية</span>}
                  <ChevronLeft
                    className="relative h-5 w-5 shrink-0 text-white/70"
                    aria-hidden="true"
                  />
                </button>
              </li>
            )
          })}
        </ul>
        {/* Series entries are reachable from the first library level,
            below the platform families — the drill-down hierarchy itself
            (platform > generation > localizations) is unchanged. */}
        <div className="mt-3 border-t border-white/[0.07] pt-3">
          <SeriesSection pathname={pathname} onNavigate={onNavigate} limit={4} columns={1} />
        </div>
      </div>
    )
  }

  if (level === 2) {
    return (
      <div ref={drillRef}>
        <div className="flex items-center gap-2">
          {backButton('كل المنصات', 1)}
          <span dir="ltr" className="text-sm font-bold text-foreground">
            {family.label}
          </span>
        </div>
        <ul className="mt-2.5 space-y-2.5" aria-label={`أقسام ${family.label}`}>
          {family.keys.map((key) => {
            const section = sections.find((s) => s.key === key)
            if (!section) return null
            const Icon = getSectionIcon(section.icon)
            const isCurrent = resolvedPlatform === key
            const identity = identityFor(key, section.color)
            return (
              <li key={key}>
                <button
                  type="button"
                  aria-current={isCurrent ? 'page' : undefined}
                  onClick={() => {
                    setSelection((prev) => ({ ...prev, key }))
                    setLevel(3)
                  }}
                  className={cn(rowClass(isCurrent, 2), 'min-h-[92px]')}
                  style={platformBorder(identity, isCurrent)}
                >
                  <PlatformArtwork artworkKey={key} identity={identity} selected={isCurrent} />
                  {isCurrent && currentBar(identity)}
                  <PlatformTile Icon={Icon} identity={identity} selected={isCurrent} size={52} />
                  <PlatformLabel
                    name={PLATFORM_IDENTITY[key]?.label ?? section.shortLabel ?? section.name}
                    sub={PLATFORM_ARTWORK[key]?.game ?? ''}
                  />
                  <ChevronLeft
                    className="relative h-5 w-5 shrink-0 text-white/70"
                    aria-hidden="true"
                  />
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  return (
    <div ref={drillRef}>
      <div className="flex items-center gap-2">
        {backButton(family.label, 2)}
        <span dir="ltr" className="text-sm font-bold text-foreground">
          {PLATFORM_IDENTITY[selection.key]?.label ?? selection.key}
        </span>
      </div>
      <div className="mt-1">
        <ModRows state={state} retry={retry} pathname={pathname} onNavigate={onNavigate} />
      </div>
      <Link
        href={`/platform/${selection.key}`}
        onClick={onNavigate}
        aria-current={resolvedPlatform === selection.key ? 'page' : undefined}
        style={platformBorder(identityFor(selection.key, activeSection?.color), true)}
        className="group relative mt-3 flex min-h-[76px] items-center justify-center overflow-hidden rounded-2xl border bg-card px-3 text-base font-bold text-white transition-[border-color] hover:border-white/[0.3] ga-focus-inset"
      >
        <PlatformArtwork
          artworkKey={selection.key}
          identity={identityFor(selection.key, activeSection?.color)}
          selected
        />
        <span className="relative">عرض كل تعريبات</span>
        <span dir="ltr" className="relative ms-1">
          {PLATFORM_IDENTITY[selection.key]?.label ?? selection.key}
        </span>
      </Link>
    </div>
  )
}
