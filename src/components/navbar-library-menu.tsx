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

const rowClass = (selected: boolean) =>
  cn(
    'flex min-h-[40px] w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-sm font-semibold transition-colors',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
    selected ? 'text-foreground' : 'text-muted-foreground hover:bg-white/5 hover:text-foreground',
  )

/** Batch 1.3: platform identity as a translucent crystalline accent —
 *  the section's own colour at low alpha, never a solid saturated block. */
const accentStyle = (color: string | undefined, selected: boolean) =>
  selected && color
    ? {
        backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 32%, transparent)`,
      }
    : undefined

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
                'flex min-h-[44px] items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                isCurrent ? 'bg-primary/15' : 'hover:bg-white/5',
              )}
            >
              {mod.thumbnailUrl ? (
                <Image
                  unoptimized
                  width={44}
                  height={30}
                  src={mod.thumbnailUrl}
                  alt=""
                  loading="lazy"
                  className="h-[30px] w-11 shrink-0 rounded-md object-cover"
                />
              ) : (
                <span className="grid h-[30px] w-11 shrink-0 place-items-center rounded-md bg-secondary">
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
      className="grid max-h-[calc(100dvh-6.5rem)] w-[min(640px,calc(100vw-2rem))] grid-cols-[9.5rem_8.5rem_minmax(0,1fr)] overflow-hidden rounded-2xl border border-white/10 bg-popover text-popover-foreground shadow-[0_24px_60px_rgba(0,0,0,0.5)]"
    >
      {/* L1 — families */}
      <div className="border-e border-white/5 p-2">
        <p className="px-2.5 pb-1.5 pt-1 text-xs font-bold text-muted-foreground">المنصة</p>
        <ul className="space-y-0.5">
          {LIBRARY_FAMILIES.map((f) => {
            const first = sections.find((s) => s.key === f.keys[0])
            const Icon = first ? getSectionIcon(first.icon) : Package
            const selected = selection.family === f.label
            return (
              <li key={f.label}>
                <button
                  type="button"
                  data-library-col="1"
                  aria-pressed={selected}
                  onMouseEnter={() => selectFamily(f.label)}
                  onFocus={() => selectFamily(f.label)}
                  onClick={() => selectFamily(f.label)}
                  className={rowClass(selected)}
                  style={accentStyle(first?.color, selected)}
                >
                  <Icon
                    width={16}
                    height={16}
                    className="shrink-0"
                    style={{ color: selected ? first?.color : undefined }}
                  />
                  <span dir="ltr" className="flex-1 text-start">
                    {f.label}
                  </span>
                  <ChevronLeft
                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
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
            className={cn(rowClass(pathname.startsWith('/series')), 'font-semibold')}
          >
            <Package className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            السلاسل
          </Link>
        </div>
      </div>

      {/* L2 — existing generations / categories of the selected family */}
      <div className="border-e border-white/5 p-2">
        <p className="px-2.5 pb-1.5 pt-1 text-xs font-bold text-muted-foreground">الجيل / القسم</p>
        <ul className="space-y-0.5">
          {family.keys.map((key) => {
            const section = sections.find((s) => s.key === key)
            if (!section) return null
            const Icon = getSectionIcon(section.icon)
            const selected = selection.key === key
            const isCurrent = resolvedPlatform === key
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
                  className={rowClass(selected)}
                  style={accentStyle(section.color, selected)}
                >
                  <Icon
                    width={16}
                    height={16}
                    className="shrink-0"
                    style={{ color: selected ? section.color : undefined }}
                  />
                  <span dir="ltr" className="flex-1 text-start">
                    {section.shortLabel ?? section.name}
                  </span>
                  <ChevronLeft
                    className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      {/* L3 — actual localizations in the selected category */}
      <div className="flex min-h-0 flex-col p-2">
        <div className="flex items-center justify-between gap-2 px-2.5 pb-1.5 pt-1">
          <p className="truncate text-xs font-bold text-muted-foreground">
            أبرز تعريبات <span dir="ltr">{activeSection?.shortLabel ?? selection.key}</span>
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
        <ul className="space-y-0.5" aria-label="منصات مكتبة التعريبات">
          {LIBRARY_FAMILIES.map((f) => {
            const first = sections.find((s) => s.key === f.keys[0])
            const Icon = first ? getSectionIcon(first.icon) : Package
            return (
              <li key={f.label}>
                <button
                  type="button"
                  onClick={() => {
                    setSelection({ family: f.label, key: f.keys[0] })
                    setLevel(2)
                  }}
                  className={cn(rowClass(false), 'min-h-[44px] text-foreground/90')}
                >
                  <Icon width={16} height={16} className="shrink-0 text-muted-foreground" />
                  <span dir="ltr" className="flex-1 text-start">
                    {f.label}
                  </span>
                  <ChevronLeft
                    className="h-4 w-4 shrink-0 text-muted-foreground"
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
          <span dir="ltr" className="text-sm font-bold text-foreground">
            {family.label}
          </span>
        </div>
        <ul className="mt-1 space-y-0.5" aria-label={`أقسام ${family.label}`}>
          {family.keys.map((key) => {
            const section = sections.find((s) => s.key === key)
            if (!section) return null
            const Icon = getSectionIcon(section.icon)
            const isCurrent = resolvedPlatform === key
            return (
              <li key={key}>
                <button
                  type="button"
                  aria-current={isCurrent ? 'page' : undefined}
                  onClick={() => {
                    setSelection((prev) => ({ ...prev, key }))
                    setLevel(3)
                  }}
                  className={cn(rowClass(isCurrent), 'min-h-[44px]')}
                >
                  <Icon
                    width={16}
                    height={16}
                    className={cn(
                      'shrink-0',
                      isCurrent ? 'text-ga-accent-text' : 'text-muted-foreground',
                    )}
                  />
                  <span dir="ltr" className="flex-1 text-start">
                    {section.shortLabel ?? section.name}
                  </span>
                  <ChevronLeft
                    className="h-4 w-4 shrink-0 text-muted-foreground"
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
          {activeSection?.shortLabel ?? selection.key}
        </span>
      </div>
      <div className="mt-1">
        <ModRows state={state} retry={retry} pathname={pathname} onNavigate={onNavigate} />
      </div>
      <Link
        href={`/platform/${selection.key}`}
        onClick={onNavigate}
        aria-current={resolvedPlatform === selection.key ? 'page' : undefined}
        className="mt-2 flex min-h-[44px] items-center justify-center rounded-lg bg-primary/15 px-3 text-sm font-bold text-foreground transition-colors hover:bg-primary/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        عرض كل تعريبات{' '}
        <span dir="ltr" className="ms-1">
          {activeSection?.shortLabel ?? selection.key}
        </span>
      </Link>
    </div>
  )
}
