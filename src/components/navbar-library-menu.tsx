'use client'

import { ArrowRight, ChevronLeft, Loader2, Package } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
 * No new routes, categories, or API surface are introduced here.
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
type Identity = { from: string; to: string }
const identityFor = (key: string, color?: string): Identity =>
  PLATFORM_IDENTITY[key] ?? { from: color ?? '#94a3b8', to: '#1f2937' }

const platformStyle = (id: Identity, selected: boolean): React.CSSProperties => ({
  backgroundImage: `linear-gradient(to left, color-mix(in srgb, ${id.from} ${selected ? 38 : 15}%, transparent), color-mix(in srgb, ${id.to} ${selected ? 42 : 18}%, transparent) 62%, color-mix(in srgb, ${id.to} 6%, transparent))`,
  boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${id.from} ${selected ? 46 : 24}%, transparent)${selected ? `, 0 8px 22px color-mix(in srgb, ${id.to} 28%, transparent)` : ''}`,
})
const tileStyle = (id: Identity, selected: boolean): React.CSSProperties => ({
  backgroundImage: `linear-gradient(145deg, color-mix(in srgb, ${id.from} ${selected ? 42 : 26}%, transparent), color-mix(in srgb, ${id.to} ${selected ? 52 : 34}%, transparent))`,
  boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${id.from} ${selected ? 52 : 32}%, transparent)`,
  color: `color-mix(in srgb, ${id.from} 62%, white)`,
})

const rowClass = (selected: boolean, level: 1 | 2 = 2) =>
  cn(
    'group relative flex w-full items-center gap-3 whitespace-nowrap rounded-xl px-3 text-start font-bold transition-[box-shadow,transform,filter] duration-150',
    level === 1 ? 'min-h-[56px] text-[15px] leading-5' : 'min-h-[52px] text-sm leading-5',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-popover',
    'motion-safe:active:scale-[0.99] hover:brightness-125',
    selected ? 'text-foreground' : 'text-foreground/80 hover:text-foreground',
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
      className="grid shrink-0 place-items-center rounded-[10px] transition-transform duration-150 motion-safe:group-hover:scale-105"
      style={{ ...tileStyle(identity, selected), width: size, height: size }}
    >
      <Icon width={size >= 38 ? 21 : 19} height={size >= 38 ? 21 : 19} />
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
          className="mt-2 min-h-[40px] rounded-lg px-2.5 font-bold text-ga-accent-text transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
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
                'flex min-h-[50px] items-center gap-3 rounded-[10px] px-2.5 py-2 transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                isCurrent ? 'bg-primary/15' : 'hover:bg-white/5',
              )}
            >
              {mod.thumbnailUrl ? (
                <Image
                  unoptimized
                  width={50}
                  height={34}
                  src={mod.thumbnailUrl}
                  alt=""
                  loading="lazy"
                  className="h-[34px] w-[50px] shrink-0 rounded-md object-cover"
                />
              ) : (
                <span className="grid h-[34px] w-[50px] shrink-0 place-items-center rounded-md bg-secondary">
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
    else if (e.key === 'ArrowLeft' && col !== '3') {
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
      className="grid max-h-[calc(100dvh-6.5rem)] w-[min(780px,calc(100vw-2rem))] grid-cols-[12rem_10.5rem_minmax(0,1fr)] overflow-hidden rounded-2xl border border-white/[0.12] bg-popover text-popover-foreground shadow-[0_24px_60px_rgba(0,0,0,0.5)]"
    >
      {/* L1 — families */}
      <div className="min-h-0 overflow-y-auto overscroll-contain border-e border-white/[0.07] p-2.5">
        <p className="px-2 pb-2 pt-1 text-xs font-bold text-muted-foreground">المنصة</p>
        <ul className="space-y-1.5">
          {LIBRARY_FAMILIES.map((f) => {
            const first = sections.find((s) => s.key === f.keys[0])
            const Icon = first ? getSectionIcon(first.icon) : Package
            const selected = selection.family === f.label
            const identity =
              selected && activeSection
                ? identityFor(activeSection.key, activeSection.color)
                : (FAMILY_IDENTITY[f.label] ?? identityFor(f.keys[0], first?.color))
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
                  style={platformStyle(identity, selected)}
                >
                  <PlatformTile Icon={Icon} identity={identity} selected={selected} />
                  <span className="flex-1">{f.label}</span>
                  <ChevronLeft
                    className="h-4 w-4 shrink-0 text-foreground/55 transition-transform duration-150 motion-safe:group-hover:-translate-x-0.5"
                    aria-hidden="true"
                  />
                </button>
              </li>
            )
          })}
        </ul>
        <div className="mt-2 border-t border-white/5 pt-2">
          <Link
            href="/series"
            onClick={onNavigate}
            aria-current={pathname.startsWith('/series') ? 'page' : undefined}
            className={cn(
              rowClass(pathname.startsWith('/series'), 2),
              'min-h-[44px] bg-white/[0.03]',
            )}
          >
            <Package className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            السلاسل
          </Link>
        </div>
      </div>

      {/* L2 — existing generations / categories of the selected family */}
      <div className="min-h-0 overflow-y-auto overscroll-contain border-e border-white/[0.07] p-2.5">
        <p className="px-2 pb-2 pt-1 text-xs font-bold text-muted-foreground">الجيل / القسم</p>
        <ul className="space-y-1.5">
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
                  style={platformStyle(identity, selected)}
                >
                  {isCurrent && currentBar(identity)}
                  <PlatformTile Icon={Icon} identity={identity} selected={selected} size={34} />
                  <span className="flex-1">
                    {PLATFORM_IDENTITY[key]?.label ?? section.shortLabel ?? section.name}
                  </span>
                  <ChevronLeft
                    className="h-4 w-4 shrink-0 text-foreground/55 transition-transform duration-150 motion-safe:group-hover:-translate-x-0.5"
                    aria-hidden="true"
                  />
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      {/* L3 — actual localizations in the selected category */}
      <div className="flex min-h-0 flex-col p-2.5">
        <div
          className="mb-2 flex items-center justify-between gap-2 rounded-xl px-3 py-2.5"
          style={platformStyle(identityFor(selection.key, activeSection?.color), true)}
        >
          <p className="truncate text-sm font-bold text-foreground">
            أبرز تعريبات{' '}
            <span dir="ltr">{PLATFORM_IDENTITY[selection.key]?.label ?? selection.key}</span>
          </p>
          <Link
            href={`/platform/${selection.key}`}
            onClick={onNavigate}
            aria-current={resolvedPlatform === selection.key ? 'page' : undefined}
            className="shrink-0 rounded-md px-1.5 py-1 text-xs font-bold text-ga-accent-text transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            عرض الكل
          </Link>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          <ModRows state={state} retry={retry} pathname={pathname} onNavigate={onNavigate} />
        </div>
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
      className="flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-bold text-ga-accent-text transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <ArrowRight className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  )

  if (level === 1) {
    return (
      <div ref={drillRef}>
        <ul className="space-y-2" aria-label="منصات مكتبة التعريبات">
          {LIBRARY_FAMILIES.map((f) => {
            const first = sections.find((s) => s.key === f.keys[0])
            const Icon = first ? getSectionIcon(first.icon) : Package
            const isCurrentFamily = !!resolvedPlatform && f.keys.includes(resolvedPlatform)
            const identity = isCurrentFamily
              ? identityFor(resolvedPlatform as string)
              : (FAMILY_IDENTITY[f.label] ?? identityFor(f.keys[0], first?.color))
            return (
              <li key={f.label}>
                <button
                  type="button"
                  onClick={() => {
                    setSelection({ family: f.label, key: f.keys[0] })
                    setLevel(2)
                  }}
                  className={cn(rowClass(isCurrentFamily, 1), 'min-h-[60px] text-base')}
                  style={platformStyle(identity, isCurrentFamily)}
                >
                  {isCurrentFamily && currentBar(identity)}
                  <PlatformTile
                    Icon={Icon}
                    identity={identity}
                    selected={isCurrentFamily}
                    size={40}
                  />
                  <span className="flex-1">{f.label}</span>
                  {isCurrentFamily && <span className="sr-only">المنصة الحالية</span>}
                  <ChevronLeft className="h-4 w-4 shrink-0 text-foreground/55" aria-hidden="true" />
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
          <span dir="ltr" className="text-sm font-bold text-foreground">
            {family.label}
          </span>
        </div>
        <ul className="mt-2 space-y-2" aria-label={`أقسام ${family.label}`}>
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
                  className={cn(rowClass(isCurrent, 2), 'min-h-[56px] text-[15px]')}
                  style={platformStyle(identity, isCurrent)}
                >
                  {isCurrent && currentBar(identity)}
                  <PlatformTile Icon={Icon} identity={identity} selected={isCurrent} size={38} />
                  <span className="flex-1">
                    {PLATFORM_IDENTITY[key]?.label ?? section.shortLabel ?? section.name}
                  </span>
                  <ChevronLeft className="h-4 w-4 shrink-0 text-foreground/55" aria-hidden="true" />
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
        style={platformStyle(identityFor(selection.key, activeSection?.color), true)}
        className="mt-3 flex min-h-[52px] items-center justify-center rounded-xl px-3 text-[15px] font-bold text-foreground transition-[filter] hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        عرض كل تعريبات{' '}
        <span dir="ltr" className="ms-1">
          {PLATFORM_IDENTITY[selection.key]?.label ?? selection.key}
        </span>
      </Link>
    </div>
  )
}
