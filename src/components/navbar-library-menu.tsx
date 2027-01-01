'use client'

import { ArrowRight, ChevronLeft, Layers, Loader2, Package, Star } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PlatformMark } from '@/components/platform-icons'
import { getPlatformColor } from '@/lib/constants/platforms'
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

/** Every section key the menu can show, so each row in the generation column
 *  carries the same counts line as the platform column (owner correction
 *  2026-12-29: no row may be missing it). */
const ALL_SECTION_KEYS = LIBRARY_FAMILIES.flatMap((f) => f.keys)

type SectionCounts = { total: number; downloads: number }

/** Session cache of per-platform totals, keyed by platform key. */
const countsCache = new Map<string, SectionCounts>()

/** Real per-platform totals: pagination.total localizations and the sum of
 *  their downloads. Cached per session; silent on failure so a row simply
 *  shows no counts rather than a wrong number. */
function useSectionCounts(keys: string[]) {
  const cacheKey = keys.join(',')
  const [counts, setCounts] = useState<Record<string, SectionCounts>>(() => {
    const seed: Record<string, SectionCounts> = {}
    for (const k of keys) {
      const cached = countsCache.get(k)
      if (cached) seed[k] = cached
    }
    return seed
  })

  useEffect(() => {
    const missing = keys.filter((k) => !countsCache.has(k))
    if (missing.length === 0) return
    let cancelled = false
    void (async () => {
      const next: Record<string, SectionCounts> = {}
      await Promise.all(
        missing.map(async (k) => {
          try {
            const params = new URLSearchParams({
              platform: k,
              sort: 'downloads',
              page: '1',
              limit: '50',
            })
            const res = await fetch(`/api/mods?${params.toString()}`)
            if (!res.ok) return
            const json = (await res.json()) as {
              data?: ModSummary[]
              pagination?: { total?: number }
            }
            const mods = Array.isArray(json.data) ? json.data : []
            const entry: SectionCounts = {
              total: json.pagination?.total ?? mods.length,
              downloads: mods.reduce((sum, m) => sum + (Number(m.downloads) || 0), 0),
            }
            countsCache.set(k, entry)
            next[k] = entry
          } catch {
            // no counts for this platform; the row just shows no meta line
          }
        }),
      )
      if (!cancelled && Object.keys(next).length > 0) {
        setCounts((prev) => ({ ...prev, ...next }))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [cacheKey])

  return counts
}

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

interface LibrarySelection {
  family: string | null
  key: string | null
}

/** Desktop cascade starts closed: only the platform column is visible until
 *  the pointer (or focus) lands on a platform, then on a generation. */
const COLLAPSED_SELECTION: LibrarySelection = { family: null, key: null }

/** The mobile drill-down always sits on a concrete family and key. */
interface MobileSelection {
  family: string
  key: string
}

function initialSelection(resolvedPlatform: string | null): MobileSelection {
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
  // Owner correction 2026-12-29: a generation row may never repeat its platform
  // row's artwork. These are the second images: one per family row that would
  // otherwise duplicate a generation row, plus a distinct PC and PS5 row.
  'PC-GEN': { src: '/platform-artwork/pc-gen.jpg', game: 'Cyberpunk 2077', position: '50% 45%' },
  'PS5-GEN': {
    src: '/platform-artwork/ps5-gen.jpg',
    game: 'Ratchet & Clank: Rift Apart',
    position: '50% 40%',
  },
  'XBOX-FAM': {
    src: '/platform-artwork/xbox-family.jpg',
    game: 'Forza Horizon 5',
    position: '50% 45%',
  },
  'NS-FAM': {
    src: '/platform-artwork/ns-family.jpg',
    game: 'Mario Kart 8 Deluxe',
    position: '50% 40%',
  },
  'ANDROID-FAM': {
    src: '/platform-artwork/android-family.jpg',
    game: 'PUBG Mobile',
    position: '50% 40%',
  },
}
const FAMILY_ARTWORK_KEY: Record<string, string> = {
  PC: 'PC',
  PlayStation: 'PS5',
  Xbox: 'XBOX-FAM',
  Nintendo: 'NS-FAM',
  Android: 'ANDROID-FAM',
}
/** Generation rows that need their own image because the family row already
 *  uses that key's artwork. */
const SECTION_ARTWORK_KEY: Record<string, string> = {
  PC: 'PC-GEN',
  PS5: 'PS5-GEN',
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
  level = 1,
  position,
}: {
  artworkKey: string
  identity: Identity
  selected: boolean
  level?: 1 | 2
  position?: string
}) {
  const art = PLATFORM_ARTWORK[artworkKey]
  if (!art) return null
  return (
    <>
      <Image
        fill
        sizes="(max-width: 768px) 100vw, 320px"
        quality={60}
        src={art.src}
        alt=""
        loading={selected ? 'eager' : 'lazy'}
        fetchPriority={selected ? 'high' : 'low'}
        style={{ objectPosition: position ?? art.position }}
        className={cn(
          'object-cover transition-opacity duration-200',
          selected ? 'opacity-100' : 'opacity-80 group-hover:opacity-95',
        )}
      />
      {/* Platform-tinted gradient over the artwork (identity colour wash,
          stronger at the far end so the art still reads as that platform). */}
      <span
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          backgroundImage: `linear-gradient(to left, transparent 42%, color-mix(in srgb, ${identity.from} ${level === 1 ? (selected ? 30 : 38) : selected ? 12 : 16}%, transparent))`,
        }}
      />
      {/* Dark reading scrim: opaque at the inline-start, clearing toward
          the far end where the artwork subject shows. */}
      <span
        aria-hidden="true"
        className="absolute inset-0"
        style={{
          backgroundImage:
            level === 1
              ? `linear-gradient(to left, rgb(5 8 14 / ${selected ? 0.78 : 0.84}), rgb(5 8 14 / ${selected ? 0.38 : 0.48}) 48%, rgb(5 8 14 / ${selected ? 0.04 : 0.12}))`
              : `linear-gradient(to left, rgb(5 8 14 / ${selected ? 0.72 : 0.76}), rgb(5 8 14 / ${selected ? 0.24 : 0.3}) 46%, rgb(5 8 14 / 0))`,
        }}
      />
    </>
  )
}

// No tile: the platform mark sits directly on the card artwork, drawn in the
// platform's own brand colour (PLATFORM_COLORS is the single source of truth),
// with no fill, border, ring, glow or blur of its own.
/** "N تعريب • M تحميل" for a platform row, or undefined when counts are unknown. */
function sectionMeta(counts: Record<string, SectionCounts>, key: string): string | undefined {
  const c = counts[key]
  if (!c) return undefined
  return `${formatNumber(c.total)} تعريب • ${formatNumber(c.downloads)} تحميل`
}

const markStyle: React.CSSProperties = {}

const rowClass = (selected: boolean, level: 1 | 2 = 2) =>
  cn(
    // Series-card shape: larger whole-button surface, icon tile + name +
    // secondary line, famous-game artwork background (PlatformArtwork), hairline
    // border, no shadow/glow.
    'group relative flex w-full items-center gap-3 overflow-hidden rounded-md border bg-card px-3 py-2 text-start font-bold transition-[border-color,background-color] duration-150',
    level === 1 ? 'min-h-[88px] rounded-2xl text-base' : 'min-h-[64px] rounded-lg text-sm',
    'ga-focus-inset',
    'motion-safe:active:scale-[0.99] hover:border-white/[0.22]',
    selected ? 'text-white' : 'text-white/90 hover:text-white',
  )

function PlatformTile({
  Icon,
  color = '#fff',
  size = 36,
}: {
  Icon: React.ComponentType<{
    width?: number
    height?: number
    className?: string
    color?: string
  }>
  identity: Identity
  selected: boolean
  color?: string
  size?: number
}) {
  return (
    <span
      aria-hidden="true"
      data-platform-tile=""
      className="relative grid shrink-0 place-items-center"
      style={{ ...markStyle, width: size, height: size }}
    >
      <Icon width={size >= 50 ? 26 : 22} height={size >= 50 ? 26 : 22} color={color} />
    </span>
  )
}

/** Series-card label block: platform name over a quiet secondary line. */
function PlatformLabel({ name, meta }: { name: string; meta?: string }) {
  // Primer type tokens: title-small (16/1.5/600) for the label, caption (12/1.25)
  // for the meta line. The game name is deliberately not shown; the artwork
  // behind the row carries that association on its own.
  return (
    <span className="relative min-w-0 flex-1 [text-shadow:0_1px_8px_rgb(0_0_0/0.75)]">
      <span className="block truncate text-[1rem] font-semibold leading-[1.5]">{name}</span>
      {meta && (
        <span
          dir="auto"
          className="mt-0.5 block truncate text-[0.75rem] font-normal leading-[1.25] text-white/70"
        >
          {meta}
        </span>
      )}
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
          className="mt-2 min-h-[40px] rounded-lg px-2.5 font-bold text-ga-accent-text transition-colors hover:bg-ga-accent/10 ga-focus-inset"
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
                isCurrent ? 'bg-ga-accent/15' : 'hover:bg-white/5',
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
              </span>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

/** One column's header strip: same height, same border and same type in all
 *  three columns so the cascade reads as one aligned panel. */
function ColumnHeader({
  label,
  meta,
  metaPlatform,
  action,
}: {
  label: string
  meta?: string
  /** Platform key whose brand mark sits with the meta caption (L2/L3 headers). */
  metaPlatform?: string
  action?: React.ReactNode
}) {
  return (
    <div className="lib-head sticky top-0 z-10 -mx-3.5 mb-3 flex h-9 items-center justify-between gap-2 border-b border-white/[0.09] bg-popover px-3.5 pb-2">
      <span className="flex items-baseline gap-2">
        <span className="text-[0.8125rem] font-semibold leading-[1.5] text-foreground/90">
          {label}
        </span>
        {meta && (
          <span
            dir="ltr"
            className="inline-flex items-center gap-1 text-[0.75rem] leading-[1.25] text-muted-foreground/80"
          >
            {metaPlatform && (
              <PlatformMark
                platform={metaPlatform}
                size={11}
                color={getPlatformColor(metaPlatform)}
                className="shrink-0"
              />
            )}
            {meta}
          </span>
        )}
      </span>
      {action}
    </div>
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
/** Three visual treatments of the same cascade, selected with ?menu=1|2|3
 *  so one deployment carries all of them. Behaviour is identical. */
export function LibraryMenuPanel({
  sections,
  resolvedPlatform,
  pathname,
  onNavigate,
}: LibraryMenuProps) {
  const [selection, setSelection] = useState<LibrarySelection>(COLLAPSED_SELECTION)
  const { state, retry } = useCategoryMods(selection.key, true)
  const counts = useSectionCounts(ALL_SECTION_KEYS)

  const family = useMemo(
    () => LIBRARY_FAMILIES.find((f) => f.label === selection.family) ?? null,
    [selection.family],
  )
  const activeSection = sections.find((s) => s.key === selection.key)
  const showGenerations = !!family
  const showMods = !!selection.key

  const selectFamily = (label: string) => {
    if (!LIBRARY_FAMILIES.some((f) => f.label === label)) return
    setSelection((prev) => (prev.family === label ? prev : { family: label, key: null }))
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
      const currentIdx = next.findIndex((el) => el.getAttribute('aria-current') === 'page')
      focusItem(next, selectedIdx >= 0 ? selectedIdx : currentIdx >= 0 ? currentIdx : 0)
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
      style={{
        backgroundColor: 'var(--popover)',
        width: !showGenerations ? '22rem' : !showMods ? '44rem' : 'min(1240px, calc(100vw - 2rem))',
        transition: 'width 180ms cubic-bezier(0.2, 0, 0, 1)',
      }}
      className={cn(
        'flex max-h-[calc(100dvh-6.5rem)] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-popover text-popover-foreground shadow-[0_24px_60px_rgba(0,0,0,0.5)]',
      )}
    >
      {/* Hierarchy: platform (L1) > generation (L2) > localizations (L3).
          The series strip lives in the top bar as its own nav item, so the menu
          does not repeat it and the columns take the full height. */}
      <div
        className="grid min-h-0 flex-1"
        style={{
          gridTemplateColumns: !showGenerations
            ? 'minmax(0,1fr)'
            : !showMods
              ? '22rem minmax(0,1fr)'
              : '22rem 20rem minmax(0,1fr)',
        }}
      >
        {/* L1 — families */}
        <div className="min-h-0 overflow-y-auto overscroll-contain p-3.5">
          <ColumnHeader label="المنصة" meta={String(LIBRARY_FAMILIES.length)} />
          <ul className="space-y-2.5">
            {LIBRARY_FAMILIES.map((f) => {
              const first = sections.find((s) => s.key === f.keys[0])
              const Icon = first ? getSectionIcon(first.icon, first.slug) : Package
              const selected = selection.family === f.label
              const identity =
                selected && activeSection
                  ? identityFor(activeSection.key, activeSection.color)
                  : (FAMILY_IDENTITY[f.label] ?? identityFor(f.keys[0], first?.color))
              const artKey = FAMILY_ARTWORK_KEY[f.label] ?? f.keys[0]
              return (
                <li key={f.label}>
                  <button
                    type="button"
                    data-library-col="1"
                    data-library-family={f.label}
                    aria-pressed={selected}
                    onMouseEnter={() => selectFamily(f.label)}
                    onFocus={() => selectFamily(f.label)}
                    onClick={() => selectFamily(f.label)}
                    className={rowClass(selected, 1)}
                    style={platformBorder(identity, selected)}
                  >
                    <PlatformArtwork
                      artworkKey={artKey}
                      identity={identity}
                      selected={selected}
                      level={1}
                      position="50% 16%"
                    />
                    <PlatformTile
                      Icon={Icon}
                      identity={identity}
                      selected={selected}
                      color={getPlatformColor(f.keys[0])}
                      size={36}
                    />
                    <PlatformLabel name={f.label} meta={sectionMeta(counts, f.keys[0])} />
                    <ChevronLeft
                      className="relative h-7 w-7 shrink-0 text-white/80 transition-transform duration-150 motion-safe:group-hover:-translate-x-1"
                      strokeWidth={2.5}
                      aria-hidden="true"
                    />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>

        {/* L2 — existing generations / categories of the selected family.
            Rendered only once a platform is hovered or focused. */}
        {showGenerations && family && (
          <div className="min-h-0 overflow-y-auto overscroll-contain border-s border-white/[0.09] p-3.5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 motion-safe:duration-150">
            <ColumnHeader label="الجيل / القسم" meta={family.label} metaPlatform={family.keys[0]} />
            <ul className="space-y-2.5">
              {family.keys.map((key) => {
                const section = sections.find((s) => s.key === key)
                if (!section) return null
                const Icon = getSectionIcon(section.icon, section.slug)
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
                      <PlatformArtwork
                        artworkKey={SECTION_ARTWORK_KEY[key] ?? key}
                        identity={identity}
                        selected={selected}
                        level={2}
                      />
                      {isCurrent && currentBar(identity)}
                      <PlatformTile
                        Icon={Icon}
                        identity={identity}
                        selected={selected}
                        color={getPlatformColor(key)}
                        size={32}
                      />
                      <PlatformLabel
                        name={PLATFORM_IDENTITY[key]?.label ?? section.shortLabel ?? section.name}
                        meta={sectionMeta(counts, key)}
                      />
                      <ChevronLeft
                        className="relative h-7 w-7 shrink-0 text-white/80 transition-transform duration-150 motion-safe:group-hover:-translate-x-1"
                        strokeWidth={2.5}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {/* L3 — actual localizations in the selected category.
            Rendered only once a generation is hovered or focused. */}
        {showMods && selection.key && (
          <div className="flex min-h-0 flex-col border-s border-white/[0.09] p-3.5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 motion-safe:duration-150">
            <ColumnHeader
              label="التعريبات"
              meta={PLATFORM_IDENTITY[selection.key]?.label ?? selection.key}
              metaPlatform={selection.key}
              action={
                <Link
                  href={`/platform/${selection.key}`}
                  onClick={onNavigate}
                  aria-current={resolvedPlatform === selection.key ? 'page' : undefined}
                  className="shrink-0 rounded-md border border-white/[0.12] px-2.5 py-1 text-[0.75rem] font-medium leading-[1.25] text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground ga-focus-inset"
                >
                  عرض الكل
                </Link>
              }
            />
            <div className="min-h-0 overflow-y-auto overscroll-contain">
              <ModRows state={state} retry={retry} pathname={pathname} onNavigate={onNavigate} />
            </div>
          </div>
        )}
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
  const [selection, setSelection] = useState<MobileSelection>(() =>
    initialSelection(resolvedPlatform),
  )
  const { state, retry } = useCategoryMods(selection.key, level === 3)
  const counts = useSectionCounts(ALL_SECTION_KEYS)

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
      className="flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-bold text-ga-accent-text transition-colors hover:bg-ga-accent/10 ga-focus-inset"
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
            const Icon = first ? getSectionIcon(first.icon, first.slug) : Package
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
                  className={cn(rowClass(isCurrentFamily, 1), 'min-h-[76px]')}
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
                    color={getPlatformColor(f.keys[0])}
                    size={36}
                  />
                  <PlatformLabel name={f.label} meta={sectionMeta(counts, f.keys[0])} />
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
      </div>
    )
  }

  if (level === 2) {
    return (
      <div ref={drillRef}>
        <div className="flex items-center gap-2">
          {backButton('كل المنصات', 1)}
          <span
            dir="ltr"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-foreground"
          >
            <PlatformMark
              platform={family.keys[0]}
              size={13}
              color={getPlatformColor(family.keys[0])}
              className="shrink-0"
            />
            {family.label}
          </span>
        </div>
        <ul className="mt-2.5 space-y-2.5" aria-label={`أقسام ${family.label}`}>
          {family.keys.map((key) => {
            const section = sections.find((s) => s.key === key)
            if (!section) return null
            const Icon = getSectionIcon(section.icon, section.slug)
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
                  className={cn(rowClass(isCurrent, 2), 'min-h-[72px]')}
                  style={platformBorder(identity, isCurrent)}
                >
                  <PlatformArtwork artworkKey={key} identity={identity} selected={isCurrent} />
                  {isCurrent && currentBar(identity)}
                  <PlatformTile
                    Icon={Icon}
                    identity={identity}
                    selected={isCurrent}
                    color={getPlatformColor(key)}
                    size={32}
                  />
                  <PlatformLabel
                    name={PLATFORM_IDENTITY[key]?.label ?? section.shortLabel ?? section.name}
                    meta={sectionMeta(counts, key)}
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
        <span
          dir="ltr"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-foreground"
        >
          <PlatformMark
            platform={selection.key}
            size={13}
            color={getPlatformColor(selection.key)}
            className="shrink-0"
          />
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
        className="group relative mt-3 flex min-h-[60px] items-center justify-center overflow-hidden rounded-2xl border bg-card px-3 text-base font-bold text-white transition-[border-color] hover:border-white/[0.3] ga-focus-inset"
      >
        <PlatformArtwork
          artworkKey={selection.key}
          identity={identityFor(selection.key, activeSection?.color)}
          selected
        />
        <span className="relative">عرض كل تعريبات</span>
        <span dir="ltr" className="relative ms-1 inline-flex items-center gap-1">
          <PlatformMark platform={selection.key} size={12} className="shrink-0" />
          {PLATFORM_IDENTITY[selection.key]?.label ?? selection.key}
        </span>
      </Link>
    </div>
  )
}
