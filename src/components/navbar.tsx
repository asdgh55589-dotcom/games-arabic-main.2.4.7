'use client'

import {
  Activity,
  Bell,
  BookOpen,
  Bookmark,
  ChevronDown,
  FileText,
  Layers,
  Library,
  LogIn,
  LogOut,
  Menu,
  MoreHorizontal,
  Newspaper,
  Package,
  Plus,
  Search,
  Settings,
  User,
  UserPlus,
  Users,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  LIBRARY_FAMILIES,
  LibraryMenuMobile,
  LibraryMenuPanel,
} from '@/components/navbar-library-menu'
import { NotificationBell } from '@/components/notification-bell'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useAuth } from '@/contexts/auth-context'
import { useSettings } from '@/contexts/settings-context'
import { dashboardPathForRole } from '@/lib/roles'
import { FALLBACK_SECTIONS } from '@/lib/sections'
import { cn } from '@/lib/utils'

interface NavbarProps {
  games?: { slug: string; name: string; thumbnailUrl: string; modCount: number; platform: string }[]
  currentView?: string
}

// Code-split search: the SearchBox chunk (suggestions UI + logic) loads only
// on first interaction (click or `/` shortcut), not with the initial navbar.
// The wrapper in the header owns the width, so the loader just fills it.
const LazySearchBox = dynamic(
  () => import('@/components/search-box').then((m) => ({ default: m.SearchBox })),
  {
    ssr: false,
    loading: () => (
      <div aria-hidden="true" className="h-9 w-full animate-pulse rounded-md bg-secondary/60" />
    ),
  },
)

function SearchBoxLoader({ onNavigate }: { onNavigate?: () => void }) {
  const [active, setActive] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const closeSearch = () => {
    setActive(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }
  // Modal behaviour: lock body scroll while the overlay is open.
  useEffect(() => {
    if (!active) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [active])

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const isTyping =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
      if (
        (e.key === '/' && !isTyping && !e.metaKey && !e.ctrlKey) ||
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')
      ) {
        e.preventDefault()
        setActive(true)
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="ابحث عن تعريب"
        aria-haspopup="dialog"
        aria-expanded={active}
        onClick={() => setActive(true)}
        className="ga-focus-inset flex h-9 w-full min-w-0 items-center gap-2 rounded-md border border-white/[0.11] bg-white/[0.04] px-2 text-sm text-foreground/80 transition-colors hover:border-white/[0.18] hover:bg-white/[0.07] hover:text-foreground"
      >
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="truncate">ابحث عن تعريب…</span>
        <kbd className="ms-auto hidden whitespace-nowrap rounded-sm [unicode-bidi:isolate] border border-white/10 bg-white/5 px-1.5 font-mono text-xs leading-5 text-foreground/70 2xl:inline">
          Ctrl K
        </kbd>
      </button>
      {active &&
        createPortal(
          // Smart search overlay (Batch 1.3): original Games Arabic take on
          // a centered command-search surface. Backdrop click / Escape
          // close and return focus to the header trigger; the panel is
          // near-full-width on mobile so the keyboard cannot hide results.
          <div
            role="dialog"
            aria-modal="true"
            aria-label="بحث التعريبات"
            dir="rtl"
            className="fixed inset-0 z-[70] flex items-start justify-center bg-black/55 px-3 pt-[8vh] backdrop-blur-sm motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150 sm:pt-[12vh]"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) closeSearch()
              else if (!(e.target as HTMLElement).closest('input, button, a[href]'))
                e.preventDefault()
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                closeSearch()
              }
              if (e.key === 'Tab') {
                // Focus trap: cycle within the dialog.
                const focusables =
                  e.currentTarget.querySelectorAll<HTMLElement>('input, button, a[href]')
                if (focusables.length === 0) return
                const first = focusables[0]
                const last = focusables[focusables.length - 1]
                if (e.shiftKey && document.activeElement === first) {
                  e.preventDefault()
                  last.focus()
                } else if (!e.shiftKey && document.activeElement === last) {
                  e.preventDefault()
                  first.focus()
                }
              }
            }}
          >
            <div className="w-full max-w-[640px] rounded-xl border border-white/12 bg-popover/95 p-3 shadow-[0_24px_64px_rgba(0,0,0,0.5)] backdrop-blur-xl motion-safe:animate-in motion-safe:zoom-in-95 motion-safe:slide-in-from-top-2 motion-safe:duration-200">
              <LazySearchBox
                variant="overlay"
                autoFocus
                onClose={closeSearch}
                onNavigate={() => {
                  setActive(false)
                  onNavigate?.()
                }}
              />
              <p className="px-2 pb-1 pt-2.5 text-xs text-muted-foreground">
                اكتب للبحث الفوري · الأسهم للتنقل · Enter للفتح · Esc للإغلاق
              </p>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

/**
 * Site header (Design V2, Batch 1.4 Swiss).
 *
 * RTL-first: the header is dir="rtl" and the DOM order matches the visual
 * order — primary nav starts at the right, then search, then account
 * actions, with the (Latin) logo at the opposite/left end. One restrained
 * accent (blue-violet `primary`, Batch 1.3) on a neutral dark translucent floating bar.
 */
export function Navbar({ currentView }: NavbarProps) {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const sections = FALLBACK_SECTIONS

  // Support both new routes (/platform/PC) and old SPA (?view=platform&platform=PC)
  const resolvedView =
    currentView ||
    (() => {
      if (pathname === '/') return 'home'
      const segment = pathname.split('/')[1]
      if (segment) return segment
      return searchParams.get('view') || 'home'
    })()
  const resolvedPlatform =
    searchParams.get('platform') ||
    (() => {
      const match = pathname.match(/^\/platform\/([^/]+)/)
      return match ? decodeURIComponent(match[1]) : null
    })()

  const [mobileOpen, setMobileOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [sectionsOpen, setSectionsOpen] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const libraryCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const libraryTriggerRef = useRef<HTMLButtonElement>(null)
  const libraryWrapRef = useRef<HTMLDivElement>(null)
  const libraryPanelRef = useRef<HTMLDivElement>(null)
  const [libraryPos, setLibraryPos] = useState<{ top: number; right: number } | null>(null)
  // Pointer state captured at pointerdown, BEFORE compatibility mouse
  // events: a touch/pen tap fires pointerdown -> mouseenter -> click, so
  // hover-open must not run for that tap and the click must decide from
  // whether the panel was already open when the tap started. A mouse click
  // after hover-open keeps the panel open instead of toggling it shut.
  const libraryPointerRef = useRef<{ type: string; wasOpen: boolean; at: number } | null>(null)
  const libraryHoverOpenedAtRef = useRef(0)

  const cancelLibraryClose = () => {
    if (libraryCloseTimer.current) clearTimeout(libraryCloseTimer.current)
  }
  const openLibrary = (viaHover = false) => {
    cancelLibraryClose()
    if (viaHover && !libraryOpen) libraryHoverOpenedAtRef.current = Date.now()
    setLibraryOpen(true)
  }
  const scheduleCloseLibrary = () => {
    cancelLibraryClose()
    // Grace period so diagonal mouse travel trigger -> panel (and brief
    // excursions) never reads as an accidental closure.
    libraryCloseTimer.current = setTimeout(() => setLibraryOpen(false), 280)
  }
  const closeLibrary = () => {
    cancelLibraryClose()
    setLibraryOpen(false)
  }

  useEffect(() => () => cancelLibraryClose(), [])
  // Route change closes the panel (covers back/forward and programmatic nav).
  useEffect(() => {
    setLibraryOpen(false)
  }, [pathname])
  // Outside pointer-down closes; inside interactions never do. The panel is
  // portalled to <body> (outside the header's backdrop-filter bar, which
  // made its solid surface ghost), so it counts as "inside" explicitly.
  // Escape closes from anywhere while open and returns focus to the trigger.
  useEffect(() => {
    if (!libraryOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!libraryWrapRef.current?.contains(target) && !libraryPanelRef.current?.contains(target))
        closeLibrary()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeLibrary()
        libraryTriggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [libraryOpen])
  // Fixed position for the portalled panel: below the trigger, aligned to
  // its inline-start (right in RTL) edge, clamped inside the viewport.
  useLayoutEffect(() => {
    if (!libraryOpen) {
      setLibraryPos(null)
      return
    }
    const update = () => {
      // Trigger only exists at lg+; never leave the panel floating below it.
      if (window.innerWidth < 1024) {
        closeLibrary()
        return
      }
      const rect = libraryTriggerRef.current?.getBoundingClientRect()
      if (!rect) return
      const panelWidth = Math.min(800, window.innerWidth - 32)
      const right = Math.max(
        8,
        Math.min(window.innerWidth - rect.right, window.innerWidth - panelWidth - 8),
      )
      setLibraryPos({ top: rect.bottom + 4, right }) // Primer overlay offset
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [libraryOpen])

  const { user: currentUser, logout } = useAuth()
  const { settings } = useSettings()
  const siteName = settings.site_name || 'GAMES ARABIC'
  const logoFirst = siteName.split(' ')[0] || 'GAMES'
  const logoRest = siteName.split(' ').slice(1).join(' ') || 'ARABIC'

  const primaryLinkClass = (active: boolean) =>
    cn(
      // Primer UnderlineNav, owner geometry: 36px controls in a 48px bar.
      // Active/pressed is unmistakable without relying on color alone:
      // filled surface + 2px accent underline + aria-current at the call
      // site; shrink-0 + nowrap so a label (الأخبار) is never compressed
      // by the search field — search shrinks first.
      'ga-focus-inset flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-sm font-semibold leading-none tracking-normal transition-colors active:bg-white/[0.14]',
      active
        ? 'bg-white/[0.09] font-bold text-foreground shadow-[inset_0_-2px_0_var(--ga-accent-text)]'
        : 'text-foreground/80 hover:bg-white/[0.06] hover:text-foreground',
    )

  const logo = (
    <Link
      href="/"
      dir="ltr"
      aria-label="Games Arabic home"
      aria-current={pathname === '/' ? 'page' : undefined}
      className="ga-focus-inset flex h-9 shrink-0 items-center gap-[0.3em] rounded-md px-1.5 text-base font-extrabold leading-none tracking-[-0.02em] xl:text-[19px]"
    >
      <span className="text-ga-accent-text">{logoFirst}</span>
      <span className="text-foreground">{logoRest}</span>
    </Link>
  )

  return (
    <header dir="rtl" className="sticky top-0 z-50 w-full px-0 pb-0 pt-2">
      <div className="ga-header-bar mx-auto flex h-12 w-[min(97.5%,1920px)] items-center gap-2 rounded-xl border border-white/[0.12] px-2">
        {/* 1 — Primary nav (inline start = right in RTL) */}
        <nav className="hidden shrink-0 items-center gap-2 lg:flex" aria-label="التنقل الرئيسي">
          <div
            ref={libraryWrapRef}
            className="relative"
            onMouseEnter={() => {
              // Suppress the compatibility mouseenter a touch/pen tap
              // fires after pointerdown; that tap's click decides instead.
              const pointer = libraryPointerRef.current
              if (pointer && pointer.type !== 'mouse' && Date.now() - pointer.at < 1000) return
              openLibrary(true)
            }}
            onMouseLeave={scheduleCloseLibrary}
            onFocus={cancelLibraryClose}
            onBlur={(e) => {
              const next = e.relatedTarget as Node | null
              if (!e.currentTarget.contains(next) && !libraryPanelRef.current?.contains(next))
                scheduleCloseLibrary()
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && document.activeElement === libraryTriggerRef.current) {
                e.preventDefault()
                openLibrary()
                requestAnimationFrame(() => {
                  const panel = libraryPanelRef.current
                  if (!panel) return
                  const currentFamily = LIBRARY_FAMILIES.find(
                    (f) => resolvedPlatform && f.keys.includes(resolvedPlatform),
                  )?.label
                  const target =
                    panel.querySelector<HTMLElement>('[data-library-col="1"][aria-pressed="true"]') ??
                    (currentFamily
                      ? panel.querySelector<HTMLElement>(
                          `[data-library-family="${currentFamily}"]`,
                        )
                      : null) ??
                    panel.querySelector<HTMLElement>('[data-library-col="1"]')
                  target?.focus()
                })
              }
            }}
          >
            <button
              ref={libraryTriggerRef}
              type="button"
              aria-expanded={libraryOpen}
              aria-controls="library-menu-panel"
              aria-haspopup="true"
              aria-current={resolvedView === 'platform' ? 'page' : undefined}
              onPointerDown={(e) => {
                libraryPointerRef.current = {
                  type: e.pointerType || 'mouse',
                  wasOpen: libraryOpen,
                  at: Date.now(),
                }
              }}
              onClick={() => {
                const pointer = libraryPointerRef.current
                if (!pointer || Date.now() - pointer.at > 1000) {
                  // Keyboard activation (no preceding pointerdown): toggle.
                  setLibraryOpen((v) => !v)
                } else if (pointer.type === 'mouse' || !pointer.wasOpen) {
                  // Mouse: hover already opened it; keep it open instead of
                  // toggling shut under the cursor. Touch/pen first tap:
                  // it was closed when the tap started, so open it.
                  openLibrary()
                } else if (
                  pointer.type === 'pen' &&
                  pointer.at - libraryHoverOpenedAtRef.current < 800
                ) {
                  // Pen hover just opened it; the tap confirms, not closes.
                  openLibrary()
                } else {
                  closeLibrary()
                }
              }}
              className={primaryLinkClass(resolvedView === 'platform' || libraryOpen)}
            >
              <Library aria-hidden="true" className="h-4 w-4 shrink-0 opacity-80" />
              مكتبة التعريبات
              <ChevronDown
                aria-hidden="true"
                className={cn('ms-1 h-3.5 w-3.5 transition-transform', libraryOpen && 'rotate-180')}
              />
            </button>
            {libraryOpen &&
              createPortal(
                // Portalled out of the header bar: nested inside its
                // backdrop-filter, the panel's solid surface ghosted over
                // page content. Fixed below the trigger (8px gap, bridged
                // by the hover grace period); hidden until positioned.
                <div
                  ref={libraryPanelRef}
                  dir="rtl"
                  className="fixed z-50"
                  style={
                    libraryPos
                      ? { top: libraryPos.top, right: libraryPos.right }
                      : { top: 0, right: 0, visibility: 'hidden' }
                  }
                  onMouseEnter={cancelLibraryClose}
                  onMouseLeave={scheduleCloseLibrary}
                  onFocus={cancelLibraryClose}
                  onBlur={(e) => {
                    const next = e.relatedTarget as Node | null
                    if (!e.currentTarget.contains(next) && !libraryWrapRef.current?.contains(next))
                      scheduleCloseLibrary()
                  }}
                >
                  <LibraryMenuPanel
                    sections={sections}
                    resolvedPlatform={resolvedPlatform}
                    pathname={pathname}
                    onNavigate={closeLibrary}
                  />
                </div>,
                document.body,
              )}
          </div>
          <Link
            href="/"
            aria-current={pathname === '/' ? 'page' : undefined}
            data-active={pathname === '/' || undefined}
            className={cn(primaryLinkClass(pathname === '/'), 'px-3.5')}
          >
            <Newspaper aria-hidden="true" className="h-4 w-4 shrink-0 opacity-80" />
            الأخبار
          </Link>
          <Link
            href="/docs"
            aria-current={resolvedView === 'docs' ? 'page' : undefined}
            className={cn(primaryLinkClass(resolvedView === 'docs'), 'hidden xl:flex')}
          >
            <BookOpen aria-hidden="true" className="h-4 w-4 shrink-0 opacity-80" />
            الشروحات والأدوات
          </Link>
          <Link
            href="/teams"
            aria-current={
              resolvedView === 'teams' || resolvedView === 'team-detail' ? 'page' : undefined
            }
            className={cn(
              primaryLinkClass(resolvedView === 'teams' || resolvedView === 'team-detail'),
              'hidden xl:flex',
            )}
          >
            <Users aria-hidden="true" className="h-4 w-4 shrink-0 opacity-80" />
            فرق التعريب
          </Link>
          <Link
            href="/series"
            aria-current={
              resolvedView === 'series' || resolvedView === 'series-detail' ? 'page' : undefined
            }
            className={cn(
              primaryLinkClass(resolvedView === 'series' || resolvedView === 'series-detail'),
              'hidden xl:flex',
            )}
          >
            <Layers aria-hidden="true" className="h-4 w-4 shrink-0 opacity-80" />
            سلاسل التعريبات
          </Link>
          <Link
            href="/request"
            aria-current={pathname === '/request' ? 'page' : undefined}
            className={cn(primaryLinkClass(pathname === '/request'), 'hidden xl:flex')}
          >
            <Plus aria-hidden="true" className="h-4 w-4 shrink-0 opacity-80" />
            طلب تعريب
          </Link>
          {/* Primer ActionBar overflow: secondary sections collapse into
              one anchored menu below xl so search keeps its width. */}
          <div className="xl:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="المزيد من الأقسام"
                  className={primaryLinkClass(
                    resolvedView === 'docs' ||
                      resolvedView === 'teams' ||
                      resolvedView === 'team-detail' ||
                      resolvedView === 'series' ||
                      resolvedView === 'series-detail' ||
                      pathname === '/request',
                  )}
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                  المزيد
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuItem asChild>
                  <Link href="/docs" aria-current={resolvedView === 'docs' ? 'page' : undefined}>
                    الشروحات والأدوات
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link
                    href="/teams"
                    aria-current={
                      resolvedView === 'teams' || resolvedView === 'team-detail'
                        ? 'page'
                        : undefined
                    }
                  >
                    فرق التعريب
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link
                    href="/series"
                    aria-current={
                      resolvedView === 'series' || resolvedView === 'series-detail'
                        ? 'page'
                        : undefined
                    }
                  >
                    سلاسل التعريبات
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/request" aria-current={pathname === '/request' ? 'page' : undefined}>
                    طلب تعريب
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </nav>

        {/* Mobile menu trigger (inline start = right, mirrors desktop nav) */}
        <div className="shrink-0 lg:hidden">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="ga-focus-inset ga-icon-hit h-9 w-9 shrink-0 rounded-md bg-transparent text-foreground shadow-none hover:bg-white/[0.08] focus-visible:ring-0"
                aria-label="القائمة"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">Open menu</span>
              </Button>
            </SheetTrigger>
            <SheetContent
              side="right"
              className="w-[320px] max-w-[88vw] overflow-y-auto overscroll-contain touch-pan-y border-white/10 bg-background p-0 sm:w-[360px]"
              dir="rtl"
            >
              <SheetHeader className="border-b border-white/10 px-4 py-3 ps-14">
                <SheetTitle className="text-start">
                  <Link
                    href="/"
                    dir="ltr"
                    className="inline-flex items-center gap-1 text-lg font-extrabold tracking-tight"
                    onClick={() => setMobileOpen(false)}
                  >
                    <span className="text-ga-accent-text">{logoFirst}</span>
                    <span className="text-foreground">{logoRest}</span>
                  </Link>
                </SheetTitle>
              </SheetHeader>
              <nav className="flex flex-col" aria-label="التنقل الرئيسي">
                {/* الحساب أولاً */}
                <div className="border-b border-white/10 bg-white/[0.03] p-3">
                  {currentUser ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        aria-expanded={profileOpen}
                        onClick={() => setProfileOpen(!profileOpen)}
                        className="flex min-h-[44px] w-full items-center gap-3 rounded-md border border-white/10 bg-white/5 px-3 py-2.5 text-start transition-colors hover:bg-white/10 ga-focus-inset"
                      >
                        <Avatar className="h-9 w-9 shrink-0">
                          <AvatarImage
                            src={currentUser.avatarUrl || undefined}
                            alt={currentUser.username}
                          />
                          <AvatarFallback className="text-xs">
                            {currentUser.username[0]?.toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1 text-start">
                          <div className="truncate text-sm font-bold text-foreground">
                            {currentUser.username}
                          </div>
                          <div className="text-xs text-muted-foreground">الحساب</div>
                        </div>
                        <ChevronDown
                          aria-hidden="true"
                          className={cn(
                            'h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                            profileOpen && 'rotate-180',
                          )}
                        />
                      </button>
                      {profileOpen && (
                        <div className="ms-2 space-y-1 border-s-2 border-ga-accent/25 ps-3">
                          <MobileLink
                            href={`/profile/${encodeURIComponent(currentUser.username)}?tab=about`}
                            onClick={() => setMobileOpen(false)}
                          >
                            <User className="h-4 w-4" aria-hidden="true" />
                            الملف الشخصي
                          </MobileLink>
                          {['owner', 'admin', 'moderator'].includes(currentUser.role) && (
                            <MobileLink
                              href={`/profile/${encodeURIComponent(currentUser.username)}?tab=mods`}
                              onClick={() => setMobileOpen(false)}
                            >
                              <FileText className="h-4 w-4" aria-hidden="true" />
                              تعريباتي
                            </MobileLink>
                          )}
                          {dashboardPathForRole(currentUser.role) && (
                            <MobileLink
                              href={dashboardPathForRole(currentUser.role) as string}
                              onClick={() => setMobileOpen(false)}
                            >
                              <Activity className="h-4 w-4" aria-hidden="true" />
                              {dashboardPathForRole(currentUser.role) === '/admin'
                                ? 'لوحة الإدارة'
                                : 'لوحة التحكم'}
                            </MobileLink>
                          )}
                          <MobileLink href="/notifications" onClick={() => setMobileOpen(false)}>
                            <Bell className="h-4 w-4" aria-hidden="true" />
                            إشعاراتي
                          </MobileLink>
                          <MobileLink href="/favorites" onClick={() => setMobileOpen(false)}>
                            <Bookmark className="h-4 w-4" aria-hidden="true" />
                            مفضلاتي
                          </MobileLink>
                          <MobileLink href="/settings" onClick={() => setMobileOpen(false)}>
                            <Settings className="h-4 w-4" aria-hidden="true" />
                            الإعدادات
                          </MobileLink>
                          <button
                            type="button"
                            onClick={async () => {
                              await logout()
                              setMobileOpen(false)
                              window.location.href = '/'
                            }}
                            className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold text-destructive transition-colors hover:bg-destructive/10 ga-focus-inset"
                          >
                            <LogOut className="h-4 w-4" aria-hidden="true" />
                            تسجيل الخروج
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex gap-2">
                      <Button
                        asChild
                        className="min-h-[44px] flex-1 rounded-md bg-ga-accent-strong font-bold text-primary-foreground shadow-none hover:bg-ga-accent"
                      >
                        <Link href="/login" onClick={() => setMobileOpen(false)}>
                          <LogIn className="me-1.5 h-4 w-4" aria-hidden="true" />
                          تسجيل الدخول
                        </Link>
                      </Button>
                      <Button
                        asChild
                        variant="outline"
                        className="min-h-[44px] flex-1 rounded-md border-white/15 bg-white/[0.04] font-bold text-foreground shadow-none hover:bg-white/[0.08]"
                      >
                        <Link href="/login" onClick={() => setMobileOpen(false)}>
                          إنشاء حساب
                        </Link>
                      </Button>
                    </div>
                  )}
                </div>

                {/* مكتبة التعريبات — تنقّل هرمي مع رجوع */}
                <div className="p-3">
                  <button
                    type="button"
                    aria-expanded={sectionsOpen}
                    aria-controls="mobile-library-menu"
                    aria-current={resolvedView === 'platform' ? 'page' : undefined}
                    onClick={() => setSectionsOpen(!sectionsOpen)}
                    className={cn(
                      'flex min-h-[44px] w-full items-center justify-between rounded-md border px-3 py-2.5 text-sm font-bold transition-colors ga-focus-inset',
                      resolvedView === 'platform'
                        ? 'border-ga-accent/30 bg-ga-accent/10 text-foreground'
                        : 'border-white/10 bg-white/5 text-foreground hover:bg-white/10',
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <Package className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      مكتبة التعريبات
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        'h-4 w-4 text-muted-foreground transition-transform',
                        sectionsOpen && 'rotate-180',
                      )}
                    />
                  </button>
                  {sectionsOpen && (
                    <div id="mobile-library-menu" className="mt-2">
                      <LibraryMenuMobile
                        sections={sections}
                        resolvedPlatform={resolvedPlatform}
                        pathname={pathname}
                        onNavigate={() => setMobileOpen(false)}
                      />
                    </div>
                  )}
                </div>

                <div className="mx-3 h-px bg-white/10" aria-hidden="true" />

                <div className="space-y-0.5 p-3">
                  <MobileLink
                    href="/"
                    onClick={() => setMobileOpen(false)}
                    isActive={pathname === '/'}
                  >
                    الأخبار
                  </MobileLink>
                  <MobileLink
                    href="/docs"
                    onClick={() => setMobileOpen(false)}
                    isActive={resolvedView === 'docs'}
                  >
                    <span className="xl:hidden">الشروحات</span>
                    <span className="hidden xl:inline">الشروحات والأدوات</span>
                  </MobileLink>
                  <MobileLink
                    href="/teams"
                    onClick={() => setMobileOpen(false)}
                    isActive={resolvedView === 'teams' || resolvedView === 'team-detail'}
                  >
                    <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    فرق التعريب
                  </MobileLink>
                  <MobileLink
                    href="/series"
                    onClick={() => setMobileOpen(false)}
                    isActive={resolvedView === 'series' || resolvedView === 'series-detail'}
                  >
                    <Package className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    سلاسل التعريبات
                  </MobileLink>
                  <MobileLink
                    href="/request"
                    onClick={() => setMobileOpen(false)}
                    isActive={pathname === '/request'}
                  >
                    طلب تعريب
                  </MobileLink>
                </div>

                <div className="mx-3 h-px bg-white/10" aria-hidden="true" />

                <div className="p-3">
                  <MobileLink href="/notifications" onClick={() => setMobileOpen(false)}>
                    <Bell className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    الإشعارات
                  </MobileLink>
                </div>
              </nav>
            </SheetContent>
          </Sheet>
        </div>

        {/* 2 — Search sits at the account end of the bar (owner correction:
            beside the create-account icon, not centered). The flexible
            spacer is the empty stretch after the primary nav; in RTL
            justify-end pushes the field to the inline-end (left), directly
            adjacent to bell / إنشاء حساب / تسجيل الدخول. Search is the
            element that shrinks at tight widths, never the nav labels. */}
        <div className="flex min-w-0 flex-1 justify-end">
          <div className="w-full min-w-0 max-w-[420px] lg:max-w-[240px] xl:max-w-[260px] 2xl:max-w-[320px]">
            <SearchBoxLoader onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>

        {/* 3 — Account actions, aligned with nav/search height */}
        <div className="flex shrink-0 items-center gap-2">
          <NotificationBell currentUser={currentUser} />
          <div className="hidden lg:block">
            {currentUser ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ga-focus-inset ga-icon-hit flex h-9 items-center gap-2 rounded-md bg-transparent px-2 text-sm font-semibold text-foreground shadow-none transition-colors hover:bg-white/[0.08] hover:text-foreground focus-visible:ring-0"
                  >
                    <Avatar className="h-5 w-5">
                      <AvatarImage
                        src={currentUser.avatarUrl || undefined}
                        alt={
                          (currentUser as unknown as { displayName?: string }).displayName ||
                          currentUser.username
                        }
                      />
                      <AvatarFallback className="bg-ga-accent-strong text-xs font-bold text-primary-foreground">
                        {((currentUser as unknown as { displayName?: string }).displayName ||
                          currentUser.username)[0]?.toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <span className="hidden max-w-[120px] truncate xl:inline">
                      {(currentUser as unknown as { displayName?: string }).displayName ||
                        currentUser.username}
                    </span>
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuItem asChild>
                    <Link
                      href={`/profile/${encodeURIComponent(currentUser.username)}?tab=about`}
                      className="flex items-center gap-2"
                    >
                      <User className="h-4 w-4" aria-hidden="true" />
                      الملف الشخصي
                    </Link>
                  </DropdownMenuItem>
                  {['owner', 'admin', 'moderator'].includes(currentUser.role) && (
                    <DropdownMenuItem asChild>
                      <Link
                        href={`/profile/${encodeURIComponent(currentUser.username)}?tab=mods`}
                        className="flex items-center gap-2"
                      >
                        <FileText className="h-4 w-4" aria-hidden="true" />
                        تعريباتي
                      </Link>
                    </DropdownMenuItem>
                  )}
                  {dashboardPathForRole(currentUser.role) && (
                    <DropdownMenuItem asChild>
                      <Link
                        href={dashboardPathForRole(currentUser.role) as string}
                        className="flex items-center gap-2 text-sm text-muted-foreground"
                      >
                        {dashboardPathForRole(currentUser.role) === '/admin'
                          ? 'لوحة الإدارة'
                          : 'لوحة التحكم'}
                      </Link>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem asChild>
                    <Link href="/favorites" className="flex items-center gap-2">
                      <Bookmark className="h-4 w-4" aria-hidden="true" />
                      مفضلاتي
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link href="/settings" className="flex items-center gap-2">
                      <Settings className="h-4 w-4" aria-hidden="true" />
                      إدارة الحساب والإعدادات
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="flex items-center gap-2 text-destructive focus:text-destructive"
                    onClick={async () => {
                      await logout()
                      window.location.href = '/'
                    }}
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    تسجيل الخروج
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <TooltipProvider delayDuration={300}>
                <div className="flex items-center gap-2">
                  {/* Primer IconButton: 36px owner geometry, 16px icon, ghost
                      6px radius, tooltip on hover/focus, 44px coarse hit
                      area via .ga-icon-hit; text labels in mobile sheet. */}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Link
                        href="/login"
                        aria-label="إنشاء حساب"
                        className="ga-focus-inset ga-icon-hit flex h-9 w-9 items-center justify-center rounded-md bg-transparent text-foreground shadow-none transition-colors hover:bg-white/[0.08]"
                      >
                        <UserPlus className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={4}>
                      إنشاء حساب
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Link
                        href="/login"
                        aria-label="تسجيل الدخول"
                        className="ga-focus-inset ga-icon-hit flex h-9 w-9 items-center justify-center rounded-md bg-transparent text-foreground shadow-none transition-colors hover:bg-white/[0.08]"
                      >
                        <LogIn className="h-4 w-4" aria-hidden="true" />
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={4}>
                      تسجيل الدخول
                    </TooltipContent>
                  </Tooltip>
                </div>
              </TooltipProvider>
            )}
          </div>
        </div>

        <span aria-hidden="true" className="h-5 w-px shrink-0 bg-white/[0.09]" />
        {/* 4 — Logo at the opposite (left) end */}
        {logo}
      </div>
    </header>
  )
}

function MobileLink({
  href,
  onClick,
  isActive,
  children,
}: {
  href: string
  onClick: () => void
  isActive?: boolean
  children: React.ReactNode
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'flex min-h-[44px] items-center gap-2 rounded-md px-3 py-2.5 text-sm font-semibold transition-colors ga-focus-inset',
        isActive
          ? 'border border-ga-accent/30 bg-ga-accent/15 text-foreground'
          : 'text-foreground/85 hover:bg-white/5 hover:text-foreground',
      )}
    >
      {children}
    </Link>
  )
}
