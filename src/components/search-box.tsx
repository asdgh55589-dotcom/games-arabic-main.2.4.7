'use client'

import { ChevronDown, Package, Search, User, Users, X } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { highlightMatch } from '@/components/search-highlight'
import { Input } from '@/components/ui/input'
import { useDebounced } from '@/hooks/use-debounced'
import { formatNumber } from '@/lib/format'
import type { SearchResponse } from '@/lib/types'
import { cn } from '@/lib/utils'
import { PlatformMark } from '@/components/platform-icons'
import { getPlatformColor } from '@/lib/constants/platforms'

interface DropdownTeam {
  id: string
  name: string
  modCount?: number
  isOfficial?: boolean
}

interface DropdownUser {
  id: string
  username: string
  displayName?: string | null
}

interface DropdownGame {
  id: string
  name: string
  slug?: string
  platform?: string
}

type SuggestionState = SearchResponse & {
  teams?: DropdownTeam[]
  users?: DropdownUser[]
  games: DropdownGame[]
}

function highlight(text: string, query: string) {
  return highlightMatch(text, query, 'rounded-sm bg-ga-accent/30')
}

const RECENT_KEY = 'recent_searches'

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    const arr = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(arr)
      ? arr.filter((x): x is string => typeof x === 'string').slice(0, 5)
      : []
  } catch {
    return []
  }
}

function pushRecent(query: string) {
  try {
    const next = [query, ...loadRecent().filter((x) => x !== query)].slice(0, 5)
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    // biome-ignore lint/suspicious/noEmptyBlockStatements: best-effort operation
  }
}

interface SearchBoxProps {
  /** Called after a navigation is triggered from search (e.g. close mobile menu). */
  onNavigate?: () => void
  /** Focus the input on mount (used when lazily revealed via keyboard). */
  autoFocus?: boolean
  /** 'overlay' = centered smart-search panel (Batch 1.3); results flow
   *  statically under the input instead of an absolute dropdown. */
  variant?: 'dropdown' | 'overlay'
  /** Overlay close (Escape / selection); dropdown mode ignores it. */
  onClose?: () => void
}

// Smart Search — extracted from Navbar and code-split via next/dynamic.
// Suggestion fetching is debounced (200ms), abortable, and fires only while typing.
export function SearchBox({
  onNavigate,
  autoFocus = false,
  variant = 'dropdown',
  onClose,
}: SearchBoxProps) {
  const overlay = variant === 'overlay'
  const router = useRouter()
  const [q, setQ] = useState('')
  const [suggestions, setSuggestions] = useState<SuggestionState>({ mods: [], games: [] })
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [recent, setRecent] = useState<string[]>([])
  const [trending, setTrending] = useState<string[]>([])
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1)
  const [searchStatus, setSearchStatus] = useState<'idle' | 'loading' | 'error' | 'ready'>('idle')
  // Query the visible suggestions actually belong to. When it differs from
  // the typed query they are stale: dimmed, non-interactive, and the footer
  // must not present their count as the new query's result count.
  const [resultsQuery, setResultsQuery] = useState('')

  const searchRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const trendingTried = useRef(false)

  const debouncedQ = useDebounced(q, 200)

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus()
  }, [autoFocus])

  useEffect(() => {
    if (!debouncedQ.trim()) {
      Promise.resolve().then(() => {
        setSuggestions({ mods: [], games: [] })
        setResultsQuery('')
        setActiveSuggestionIdx(-1)
        setSearchStatus('idle')
      })
      return
    }
    setSearchStatus('loading')
    // Trending suggestions (lazy, once per session)
    if (!trendingTried.current) {
      trendingTried.current = true
      fetch('/api/search/trending')
        .then((r) => (r.ok ? r.json() : null))
        .then((json: { data?: { queries?: string[] } } | null) => {
          if (json?.data?.queries) setTrending(json.data.queries)
        })
        .catch(() => {})
    }
    const controller = new AbortController()
    let cancelled = false
    fetch(`/api/search?q=${encodeURIComponent(debouncedQ)}&limit=5`, {
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) throw new Error(`search ${r.status}`)
        return r.json()
      })
      .then((json: { data: SearchResponse }) => {
        if (!cancelled) {
          setSuggestions(json.data)
          setResultsQuery(debouncedQ.trim())
          setShowSuggestions(true)
          setActiveSuggestionIdx(-1)
          setSearchStatus('ready')
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return
        console.error('[search-box] failed:', err)
        if (!cancelled) {
          setShowSuggestions(true)
          setSearchStatus('error')
        }
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [debouncedQ])

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowSuggestions(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const isTypingTarget =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable

      if (e.key === '/' && !isTypingTarget && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        inputRef.current?.focus()
      }
      if (e.key === 'Escape' && showSuggestions) {
        setShowSuggestions(false)
        inputRef.current?.blur()
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [showSuggestions])

  useEffect(() => {
    if (activeSuggestionIdx >= 0)
      document
        .getElementById(`search-option-${activeSuggestionIdx}`)
        ?.scrollIntoView?.({ block: 'nearest' })
  }, [activeSuggestionIdx])

  const hasSuggestions =
    suggestions.mods.length > 0 ||
    suggestions.games.length > 0 ||
    (suggestions.teams?.length ?? 0) > 0 ||
    (suggestions.users?.length ?? 0) > 0

  const resultsStale = q.trim() !== '' && (searchStatus !== 'ready' || resultsQuery !== q.trim())

  const totalSuggestions =
    suggestions.mods.length +
    suggestions.games.length +
    (suggestions.teams?.length ?? 0) +
    (suggestions.users?.length ?? 0)

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault()
    if (q.trim()) {
      const trimmed = q.trim()
      pushRecent(trimmed)
      // Search tracking — fire-and-forget
      fetch('/api/search/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: trimmed }),
      }).catch(() => {})
      router.push(`/search?q=${encodeURIComponent(trimmed)}`)
      setShowSuggestions(false)
      onNavigate?.()
      inputRef.current?.blur()
    }
  }

  // Flat result list for keyboard navigation across every section.
  const flatHrefs: string[] = [
    ...suggestions.mods.map((m) => `/mod/${m.slug}`),
    ...suggestions.games.map((g) =>
      g.slug ? `/games/${g.slug}` : `/search?q=${encodeURIComponent(g.name)}`,
    ),
    ...(suggestions.teams ?? []).map((t) =>
      (t as { slug?: string }).slug
        ? `/teams/${(t as { slug?: string }).slug}`
        : `/teams/${encodeURIComponent(t.name)}`,
    ),
    ...(suggestions.users ?? []).map((u) => `/profile/${encodeURIComponent(u.username)}`),
  ]

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && overlay) {
      e.preventDefault()
      onClose?.()
      return
    }
    if (!hasSuggestions || resultsStale) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setShowSuggestions(true)
      setActiveSuggestionIdx((i) => Math.min(i + 1, flatHrefs.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveSuggestionIdx((i) => Math.max(i - 1, -1))
    } else if (e.key === 'Enter' && activeSuggestionIdx >= 0) {
      e.preventDefault()
      const href = flatHrefs[activeSuggestionIdx]
      if (href) {
        pushRecent(q.trim())
        router.push(href)
        setShowSuggestions(false)
        setQ('')
        onNavigate?.()
        inputRef.current?.blur()
      }
    }
  }

  const clearSuggestions = useCallback(() => {
    setShowSuggestions(false)
    setQ('')
    setSuggestions({ mods: [], games: [] })
    setResultsQuery('')
    setSearchStatus('idle')
    onNavigate?.()
  }, [onNavigate])

  return (
    <div ref={searchRef} className="relative w-full min-w-0">
      <form onSubmit={onSearch} role="search">
        <div className="relative">
          <Search
            className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={inputRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setActiveSuggestionIdx(-1)
              if (e.target.value.trim()) {
                setShowSuggestions(true)
                setSearchStatus('loading')
              } else {
                setSuggestions({ mods: [], games: [] })
                setResultsQuery('')
                setSearchStatus('idle')
              }
            }}
            onFocus={() => {
              if (hasSuggestions) setShowSuggestions(true)
              else if (!q.trim()) {
                setRecent(loadRecent())
                setShowSuggestions(true)
              }
            }}
            onKeyDown={onKeyDown}
            placeholder="ابحث عن تعريب…"
            aria-label="ابحث عن تعريب"
            aria-expanded={showSuggestions && hasSuggestions}
            aria-autocomplete="list"
            aria-controls="search-suggestions"
            role="combobox"
            aria-activedescendant={
              showSuggestions && activeSuggestionIdx >= 0
                ? `search-option-${activeSuggestionIdx}`
                : undefined
            }
            className={cn(
              'border-white/10 bg-white/5 ps-10 pe-9 shadow-none transition-colors placeholder:text-muted-foreground hover:border-white/20 focus-visible:border-ga-accent/50 focus-visible:ring-2 focus-visible:ring-ga-accent/40',
              overlay ? 'h-12 rounded-lg text-base' : 'h-9 rounded-lg text-sm',
            )}
          />
          {q && (
            <button
              type="button"
              onClick={() => {
                setQ('')
                setSuggestions({ mods: [], games: [] })
                setResultsQuery('')
                setSearchStatus('idle')
                setRecent(loadRecent())
                setShowSuggestions(true)
                inputRef.current?.focus()
              }}
              aria-label="مسح البحث"
              className="absolute end-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ga-accent"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </form>

      {/* نتائج البحث الذكية — مفصولة بأقسام */}
      {showSuggestions && hasSuggestions && (
        <div
          id="search-suggestions"
          role="listbox"
          aria-busy={searchStatus === 'loading'}
          className={cn(
            'overflow-y-auto overscroll-contain rounded-xl border border-white/10 text-popover-foreground',
            overlay
              ? 'mt-3 max-h-[min(60dvh,32rem)] w-full bg-white/[0.03]'
              : 'absolute start-0 top-full z-50 mt-2 max-h-[calc(100dvh-7rem)] w-[min(26rem,calc(100vw-5rem))] bg-popover shadow-[0_24px_60px_rgba(0,0,0,0.5)]',
          )}
        >
          <div
            className={cn('transition-opacity', resultsStale && 'pointer-events-none opacity-50')}
          >
            {/* Stale presentation: previous results stay visible but dimmed
              under an explicit loading/error strip, never as fresh. */}
            {resultsStale && searchStatus === 'loading' && (
              <div
                role="status"
                className="border-b border-border bg-secondary/30 px-4 py-2.5 text-center text-xs font-bold text-foreground"
              >
                جارٍ البحث…
              </div>
            )}
            {resultsStale && searchStatus === 'error' && (
              <div
                role="alert"
                className="border-b border-border bg-secondary/30 px-4 py-2.5 text-center text-xs font-bold text-foreground"
              >
                تعذّر إتمام البحث، حاول مرة أخرى.
              </div>
            )}
            {/* قسم: التعريبات */}
            {suggestions.mods.length > 0 && (
              <div>
                <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-4 py-2.5 text-xs font-bold text-muted-foreground">
                  <Package className="h-3.5 w-3.5 text-muted-foreground" />
                  التعريبات ({suggestions.mods.length})
                </div>
                {suggestions.mods.map((m, modIdx) => (
                  <Link
                    key={m.id}
                    href={`/mod/${m.slug}`}
                    onClick={clearSuggestions}
                    onMouseEnter={() => setActiveSuggestionIdx(modIdx)}
                    role="option"
                    id={`search-option-${modIdx}`}
                    aria-selected={activeSuggestionIdx === modIdx}
                    className={cn(
                      'flex items-center gap-3 px-4 py-3 transition-colors',
                      activeSuggestionIdx === modIdx ? 'bg-accent' : 'hover:bg-accent/50',
                    )}
                  >
                    <Image
                      unoptimized
                      width={40}
                      height={40}
                      src={m.thumbnailUrl}
                      alt=""
                      className="h-10 w-14 rounded-md object-cover"
                      loading="lazy"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-bold text-foreground">
                        {highlight(m.name, resultsQuery)}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {m.game.name} · {formatNumber(m.downloads)} تحميل
                      </div>
                    </div>
                    <span className="inline-flex shrink-0 items-center">
                      <PlatformMark
                        platform={m.game.platform}
                        size={16}
                        color={getPlatformColor(m.game.platform)}
                        className="shrink-0"
                      />
                      <span className="sr-only">{m.game.platform}</span>
                    </span>
                  </Link>
                ))}
              </div>
            )}

            {/* قسم: الألعاب */}
            {suggestions.games.length > 0 && (
              <div>
                <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-4 py-2.5 text-xs font-bold text-muted-foreground">
                  🎮 الألعاب ({suggestions.games.length})
                </div>
                {suggestions.games.map((g, gi) => {
                  const idx = suggestions.mods.length + gi
                  return (
                    <Link
                      key={g.id}
                      href={g.slug ? `/games/${g.slug}` : `/search?q=${encodeURIComponent(g.name)}`}
                      onClick={clearSuggestions}
                      onMouseEnter={() => setActiveSuggestionIdx(idx)}
                      role="option"
                      id={`search-option-${idx}`}
                      aria-selected={activeSuggestionIdx === idx}
                      className={cn(
                        'flex items-center gap-3 px-4 py-2.5 transition-colors',
                        activeSuggestionIdx === idx ? 'bg-accent' : 'hover:bg-accent/50',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-foreground">
                          {highlight(g.name, resultsQuery)}
                        </div>
                        {g.platform && (
                          <div className="truncate text-xs text-muted-foreground">{g.platform}</div>
                        )}
                      </div>
                    </Link>
                  )
                })}
              </div>
            )}

            {/* قسم: الفرق */}
            {(suggestions.teams?.length ?? 0) > 0 && (
              <div>
                <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-4 py-2.5 text-xs font-bold text-muted-foreground">
                  <Users className="h-3.5 w-3.5 text-muted-foreground" />
                  الفرق ({suggestions.teams?.length})
                </div>
                {suggestions.teams?.map((t, ti) => {
                  const idx = suggestions.mods.length + suggestions.games.length + ti
                  return (
                    <Link
                      key={t.id}
                      href={
                        (t as { slug?: string }).slug
                          ? `/teams/${(t as { slug?: string }).slug}`
                          : `/teams/${encodeURIComponent(t.name)}`
                      }
                      onClick={clearSuggestions}
                      onMouseEnter={() => setActiveSuggestionIdx(idx)}
                      role="option"
                      id={`search-option-${idx}`}
                      aria-selected={activeSuggestionIdx === idx}
                      className={cn(
                        'flex items-center gap-3 px-4 py-2.5 transition-colors',
                        activeSuggestionIdx === idx ? 'bg-accent' : 'hover:bg-accent/50',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-foreground">
                          {highlight(t.name, resultsQuery)}
                        </div>
                        {typeof t.modCount === 'number' && (
                          <div className="truncate text-xs text-muted-foreground">
                            {t.modCount} تعريب
                          </div>
                        )}
                      </div>
                    </Link>
                  )
                })}
              </div>
            )}

            {/* قسم: المستخدمون */}
            {(suggestions.users?.length ?? 0) > 0 && (
              <div>
                <div className="flex items-center gap-2 border-b border-border bg-secondary/30 px-4 py-2.5 text-xs font-bold text-muted-foreground">
                  <User className="h-3.5 w-3.5 text-muted-foreground" />
                  المستخدمون ({suggestions.users?.length})
                </div>
                {suggestions.users?.map((u, ui) => {
                  const idx =
                    suggestions.mods.length +
                    suggestions.games.length +
                    (suggestions.teams?.length ?? 0) +
                    ui
                  return (
                    <Link
                      key={u.id}
                      href={`/profile/${encodeURIComponent(u.username)}`}
                      onClick={clearSuggestions}
                      onMouseEnter={() => setActiveSuggestionIdx(idx)}
                      role="option"
                      id={`search-option-${idx}`}
                      aria-selected={activeSuggestionIdx === idx}
                      className={cn(
                        'flex items-center gap-3 px-4 py-2.5 transition-colors',
                        activeSuggestionIdx === idx ? 'bg-accent' : 'hover:bg-accent/50',
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-foreground">
                          {highlight(u.displayName || u.username, resultsQuery)}
                        </div>
                        <div className="truncate text-xs text-muted-foreground" dir="ltr">
                          @{u.username}
                        </div>
                      </div>
                    </Link>
                  )
                })}
              </div>
            )}
          </div>
          {/* قسم: روابط سريعة */}
          <div className="border-t border-border bg-secondary/20 px-4 py-2">
            <Link
              href={`/search?q=${encodeURIComponent(q)}`}
              onClick={clearSuggestions}
              className="flex items-center justify-center gap-1.5 text-xs font-medium text-ga-accent-text hover:underline"
            >
              {resultsStale
                ? searchStatus === 'error'
                  ? `عرض كل النتائج لـ "${q}"`
                  : `جارٍ تحديث نتائج "${q}"…`
                : `عرض كل النتائج لـ "${q}" (${totalSuggestions})`}
              <ChevronDown className="h-3 w-3 -rotate-90" />
            </Link>
          </div>
        </div>
      )}

      {/* عمليات البحث الأخيرة — لما الحقل فاضي */}
      {showSuggestions && !hasSuggestions && !q.trim() && recent.length > 0 && (
        <div
          className={cn(
            'overflow-y-auto overscroll-contain rounded-xl border border-white/10 text-popover-foreground',
            overlay
              ? 'mt-3 max-h-[min(60dvh,32rem)] w-full bg-white/[0.03]'
              : 'absolute start-0 top-full z-50 mt-2 max-h-[calc(100dvh-7rem)] w-[min(26rem,calc(100vw-5rem))] bg-popover shadow-[0_24px_60px_rgba(0,0,0,0.5)]',
          )}
        >
          <div className="border-b border-border bg-secondary/30 px-4 py-2.5 text-xs font-bold text-muted-foreground">
            🕘 عمليات بحث أخيرة
          </div>
          {recent.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => {
                setQ(r)
                setShowSuggestions(false)
                onNavigate?.()
                router.push(`/search?q=${encodeURIComponent(r)}`)
              }}
              className="flex w-full items-center gap-2 px-4 py-2.5 text-right text-sm text-foreground transition-colors hover:bg-accent/50"
            >
              <Search className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="truncate">{r}</span>
            </button>
          ))}
        </div>
      )}

      {/* حالة التحميل / الخطأ */}
      {showSuggestions && q.trim() && searchStatus === 'loading' && !hasSuggestions && (
        <div
          role="status"
          className={cn(
            'rounded-xl border border-white/10 px-4 py-4 text-center text-sm text-muted-foreground',
            overlay
              ? 'mt-3 w-full bg-white/[0.03]'
              : 'absolute start-0 top-full z-50 mt-2 w-[min(26rem,calc(100vw-5rem))] bg-popover',
          )}
        >
          جارٍ البحث…
        </div>
      )}
      {showSuggestions && q.trim() && searchStatus === 'error' && !hasSuggestions && (
        <div
          role="alert"
          className={cn(
            'rounded-xl border border-white/10 px-4 py-4 text-center text-sm text-muted-foreground',
            overlay
              ? 'mt-3 w-full bg-white/[0.03]'
              : 'absolute start-0 top-full z-50 mt-2 w-[min(26rem,calc(100vw-5rem))] bg-popover',
          )}
        >
          تعذّر إتمام البحث، حاول مرة أخرى.
        </div>
      )}

      {/* اقتراحات لما لا توجد نتائج */}
      {showSuggestions && !hasSuggestions && q.trim() && searchStatus === 'ready' && (
        <div
          className={cn(
            'overflow-y-auto overscroll-contain rounded-xl border border-white/10 text-popover-foreground',
            overlay
              ? 'mt-3 max-h-[min(60dvh,32rem)] w-full bg-white/[0.03]'
              : 'absolute start-0 top-full z-50 mt-2 max-h-[calc(100dvh-7rem)] w-[min(26rem,calc(100vw-5rem))] bg-popover shadow-[0_24px_60px_rgba(0,0,0,0.5)]',
          )}
        >
          <div className="px-4 py-3 text-center text-sm text-muted-foreground">
            🔍 لا توجد نتائج لـ &quot;{q}&quot;
          </div>
          {trending.length > 0 && (
            <div className="border-t border-border px-4 py-3">
              <div className="mb-2 text-xs font-bold text-muted-foreground">جرّب:</div>
              <div className="flex flex-wrap gap-2">
                {trending.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setQ(t)
                      pushRecent(t)
                      router.push(`/search?q=${encodeURIComponent(t)}`)
                      setShowSuggestions(false)
                      onNavigate?.()
                    }}
                    className="rounded-full border border-border bg-secondary/50 px-3 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
