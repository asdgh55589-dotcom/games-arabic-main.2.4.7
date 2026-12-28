'use client'

import {
  Activity,
  Bell,
  Bookmark,
  ChevronDown,
  FileText,
  Flame,
  LogIn,
  LogOut,
  Menu,
  Package,
  Search,
  Settings,
  TrendingUp,
  Trophy,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react'
import dynamic from 'next/dynamic'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { NotificationBell } from '@/components/notification-bell'
import {
  NintendoSwitchIcon,
  PcIcon,
  PlayStationIcon,
  Xbox360Icon,
} from '@/components/platform-icons'
import { highlightMatch } from '@/components/search-highlight'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useAuth } from '@/contexts/auth-context'
import { useSettings } from '@/contexts/settings-context'
import { useDebounced } from '@/hooks/use-debounced'
import { formatNumber } from '@/lib/format'
import { dashboardPathForRole } from '@/lib/roles'
import { getSectionIcon } from '@/lib/section-icons'
import { FALLBACK_SECTIONS } from '@/lib/sections'
import type { SearchResponse } from '@/lib/types'
import { cn } from '@/lib/utils'

interface NavbarProps {
  games?: { slug: string; name: string; thumbnailUrl: string; modCount: number; platform: string }[]
  currentView?: string
}

interface DropdownTeam {
  id: string
  name: string
  modCount?: number
  isOfficial?: boolean
}

// Code-split search: the SearchBox chunk (suggestions UI + logic) loads only
// on first interaction (click or `/` shortcut), not with the initial navbar.
const LazySearchBox = dynamic(
  () => import('@/components/search-box').then((m) => ({ default: m.SearchBox })),
  {
    ssr: false,
    loading: () => (
      <div
        aria-hidden="true"
        className="h-8 min-w-0 max-w-[140px] flex-1 animate-pulse rounded-md bg-secondary/50 sm:min-w-[160px] sm:max-w-[200px] lg:min-w-[120px] xl:min-w-[180px]"
      />
    ),
  },
)

function SearchBoxLoader({ onNavigate }: { onNavigate?: () => void }) {
  const [active, setActive] = useState(false)

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      const isTyping =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
      if (e.key === '/' && !isTyping && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        setActive(true)
      }
    }
    document.addEventListener('keydown', handler)
    return () => document.removeEventListener('keydown', handler)
  }, [])

  if (!active) {
    return (
      <button
        type="button"
        aria-label="ابحث عن تعريب"
        onClick={() => setActive(true)}
        className="flex h-8 min-w-0 max-w-[140px] flex-1 items-center gap-2 rounded-md border border-border bg-secondary/50 px-3 text-xs text-muted-foreground transition-all sm:min-w-[160px] sm:max-w-[200px] lg:min-w-[120px] xl:min-w-[180px]"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="truncate">ابحث عن تعريب…</span>
      </button>
    )
  }
  return <LazySearchBox onNavigate={onNavigate} autoFocus />
}

export function Navbar({ games, currentView }: NavbarProps) {
  const router = useRouter()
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
  const libraryPanelRef = useRef<HTMLDivElement>(null)
  const openLibrary = () => {
    if (libraryCloseTimer.current) clearTimeout(libraryCloseTimer.current)
    setLibraryOpen(true)
  }
  const scheduleCloseLibrary = () => {
    if (libraryCloseTimer.current) clearTimeout(libraryCloseTimer.current)
    libraryCloseTimer.current = setTimeout(() => setLibraryOpen(false), 180)
  }
  const platformGroups: { label: string; keys: string[] }[] = [
    { label: 'PC', keys: ['PC'] },
    { label: 'PlayStation', keys: ['PS5', 'PS4', 'PS3', 'PS2', 'PS1'] },
    { label: 'Xbox', keys: ['X360'] },
    { label: 'Nintendo', keys: ['NS'] },
    { label: 'Android', keys: ['ANDROID'] },
  ]
  const primaryLinkClass = (active: boolean) =>
    `flex min-h-[44px] items-center whitespace-nowrap rounded-full px-3 py-2 text-[13px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
      active
        ? 'bg-white/10 text-foreground'
        : 'text-muted-foreground hover:bg-white/10 hover:text-foreground'
    }`

  useEffect(
    () => () => {
      if (libraryCloseTimer.current) clearTimeout(libraryCloseTimer.current)
    },
    [],
  )

  const { user: currentUser, logout } = useAuth()
  const { settings } = useSettings()
  const siteName = settings.site_name || 'GAMES ARABIC'

  // الشريط العلوي — موسّع، اللوجو على اليسار
  return (
    <header className="sticky top-3 z-50 w-full px-3 pt-3 sm:px-4" dir="ltr">
      <div className="mx-auto flex min-h-14 max-w-[1600px] items-center gap-2 rounded-2xl border border-white/10 bg-background/70 px-3 shadow-[0_12px_40px_rgba(0,0,0,0.35)] backdrop-blur-xl sm:px-4">
        {/* Left group: Logo + Desktop nav — يبقى على اليسار مع بعض */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Logo — English, على اليسار */}
          <Link
            href="/"
            className="flex shrink-0 items-center gap-1"
            aria-label="Games Arabic home"
          >
            <span className="text-base sm:text-xl font-extrabold tracking-tight">
              <span className="text-gradient">{siteName.split(' ')[0] || 'GAMES'}</span>
              <span className="text-foreground">
                {' '}
                {siteName.split(' ').slice(1).join(' ') || 'ARABIC'}
              </span>
            </span>
          </Link>

          {/* Desktop nav — primary sections only; platforms live in the library mega-menu */}
          <nav className="hidden items-center gap-1 lg:flex" dir="rtl" aria-label="التنقل الرئيسي">
            <div
              className="relative"
              onMouseEnter={openLibrary}
              onMouseLeave={scheduleCloseLibrary}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) scheduleCloseLibrary()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setLibraryOpen(false)
                  libraryTriggerRef.current?.focus()
                }
                if (e.key === 'ArrowDown' && document.activeElement === libraryTriggerRef.current) {
                  e.preventDefault()
                  openLibrary()
                  requestAnimationFrame(() =>
                    libraryPanelRef.current?.querySelector<HTMLElement>('a')?.focus(),
                  )
                }
              }}
            >
              <button
                ref={libraryTriggerRef}
                type="button"
                aria-haspopup="true"
                aria-expanded={libraryOpen}
                aria-controls="library-mega-menu"
                aria-current={resolvedView === 'platform' ? 'page' : undefined}
                onClick={() => setLibraryOpen((v) => !v)}
                className={primaryLinkClass(resolvedView === 'platform')}
              >
                مكتبة التعريبات
                <ChevronDown
                  className={`ms-1 h-3.5 w-3.5 transition-transform ${libraryOpen ? 'rotate-180' : ''}`}
                />
              </button>
              {libraryOpen && (
                <div className="absolute start-0 top-full z-50 pt-3">
                  <div
                    ref={libraryPanelRef}
                    id="library-mega-menu"
                    aria-label="مكتبة التعريبات حسب المنصة"
                    className="grid max-h-[calc(100dvh-7rem)] w-[min(680px,calc(100vw-2rem))] grid-cols-2 overflow-y-auto overscroll-contain gap-x-6 gap-y-5 rounded-2xl border border-white/10 bg-background/95 p-5 shadow-[0_24px_60px_rgba(0,0,0,0.45)] backdrop-blur-xl xl:grid-cols-3"
                  >
                    {platformGroups.map((group) => (
                      <div key={group.label}>
                        <p className="mb-2 text-[11px] font-black uppercase tracking-widest text-muted-foreground">
                          {group.label}
                        </p>
                        <ul className="space-y-1">
                          {group.keys.map((key) => {
                            const section = sections.find((x) => x.key === key)
                            if (!section) return null
                            const Icon = getSectionIcon(section.icon)
                            const isActive =
                              resolvedView === 'platform' && resolvedPlatform === section.key
                            return (
                              <li key={section.id}>
                                <Link
                                  href={`/platform/${section.key}`}
                                  aria-current={isActive ? 'page' : undefined}
                                  onClick={() => setLibraryOpen(false)}
                                  className={`flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${isActive ? 'bg-primary/15 text-primary' : 'text-foreground/85 hover:bg-white/10 hover:text-foreground'}`}
                                >
                                  <Icon
                                    width={16}
                                    height={16}
                                    color={section.color}
                                    className="shrink-0"
                                  />
                                  <span>{section.shortLabel ?? section.name}</span>
                                </Link>
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    ))}
                    <div className="col-span-2 border-t border-white/10 pt-3 xl:col-span-3">
                      <Link
                        role="menuitem"
                        href="/series"
                        onClick={() => setLibraryOpen(false)}
                        aria-current={
                          resolvedView === 'series' || resolvedView === 'series-detail'
                            ? 'page'
                            : undefined
                        }
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-full px-3 text-sm font-bold text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Package width={14} height={14} style={{ color: 'var(--gold)' }} /> السلاسل
                      </Link>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <Link
              href="/"
              aria-current={pathname === '/' ? 'page' : undefined}
              className={primaryLinkClass(pathname === '/')}
            >
              الأخبار
            </Link>
            <Link
              href="/docs"
              aria-current={resolvedView === 'docs' ? 'page' : undefined}
              className={primaryLinkClass(resolvedView === 'docs')}
            >
              الشروحات والأدوات
            </Link>
            <Link
              href="/teams"
              aria-current={
                resolvedView === 'teams' || resolvedView === 'team-detail' ? 'page' : undefined
              }
              className={primaryLinkClass(
                resolvedView === 'teams' || resolvedView === 'team-detail',
              )}
            >
              فرق التعريب
            </Link>
            <Link
              href="/request"
              aria-current={pathname === '/request' ? 'page' : undefined}
              className={primaryLinkClass(pathname === '/request')}
            >
              طلب تعريب
            </Link>
          </nav>
        </div>

        {/* Smart Search — code-split, loads on first interaction */}
        <SearchBoxLoader onNavigate={() => setMobileOpen(false)} />

        {/* Right actions — موسّع (desktop only: mobile has its own bell below) */}
        <div className="hidden items-center gap-1.5 lg:flex shrink-0 ml-auto">
          <NotificationBell currentUser={currentUser} />

          {currentUser ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="flex items-center gap-2 text-sm font-medium text-foreground hover:text-primary min-h-[44px] touch-manipulation"
                >
                  <Avatar className="h-6 w-6">
                    <AvatarImage
                      src={currentUser.avatarUrl || undefined}
                      alt={
                        (currentUser as unknown as { displayName?: string }).displayName ||
                        currentUser.username
                      }
                    />
                    <AvatarFallback
                      className="text-[10px]"
                      style={{
                        backgroundColor: 'var(--primary)',
                        color: 'var(--primary-foreground)',
                      }}
                    >
                      {((currentUser as unknown as { displayName?: string }).displayName ||
                        currentUser.username)[0]?.toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden max-w-[120px] truncate xl:inline">
                    {(currentUser as unknown as { displayName?: string }).displayName ||
                      currentUser.username}
                  </span>
                  <ChevronDown className="h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem asChild>
                  <Link
                    href={`/profile/${encodeURIComponent(currentUser.username)}?tab=about`}
                    className="flex items-center gap-2 flex-row-reverse"
                  >
                    <User className="h-4 w-4" />
                    الملف الشخصي
                  </Link>
                </DropdownMenuItem>
                {['owner', 'admin', 'moderator'].includes(currentUser.role) && (
                  <DropdownMenuItem asChild>
                    <Link
                      href={`/profile/${encodeURIComponent(currentUser.username)}?tab=mods`}
                      className="flex items-center gap-2 flex-row-reverse"
                    >
                      <FileText className="h-4 w-4" />
                      تعريباتي
                    </Link>
                  </DropdownMenuItem>
                )}
                {dashboardPathForRole(currentUser.role) && (
                  <DropdownMenuItem asChild>
                    <Link
                      href={dashboardPathForRole(currentUser.role) as string}
                      className="flex items-center gap-2 flex-row-reverse text-sm text-muted-foreground"
                    >
                      {dashboardPathForRole(currentUser.role) === '/admin'
                        ? 'لوحة الإدارة'
                        : 'لوحة التحكم'}
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link href="/favorites" className="flex items-center gap-2 flex-row-reverse">
                    <Bookmark className="h-4 w-4" />
                    مفضلاتي
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/settings" className="flex items-center gap-2 flex-row-reverse">
                    <Settings className="h-4 w-4" />
                    إدارة الحساب والإعدادات
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="flex items-center gap-2 flex-row-reverse text-destructive focus:text-destructive"
                  onClick={async () => {
                    await logout()
                    window.location.href = '/'
                  }}
                >
                  <LogOut className="h-4 w-4" />
                  تسجيل الخروج
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="text-sm font-medium text-foreground hover:text-primary min-h-[44px] touch-manipulation"
            >
              <Link href="/login">تسجيل الدخول</Link>
            </Button>
          )}
        </div>

        {/* Mobile: Bell visible + hamburger on right (same direction) */}
        <div className="flex items-center gap-1.5 lg:hidden shrink-0">
          <NotificationBell currentUser={currentUser} />
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9 shrink-0 rounded-none border-[2px] border-border bg-card shadow-[2px_2px_0_0_var(--border)] hover:shadow-[1px_1px_0_0_var(--border)] hover:translate-x-[1px] hover:translate-y-[1px] active:translate-x-[1px] active:translate-y-[1px] touch-manipulation"
                aria-label="القائمة"
              >
                <Menu className="h-5 w-5" />
                <span className="sr-only">Open menu</span>
              </Button>
            </SheetTrigger>
            <SheetContent
              side="right"
              className="w-[300px] sm:w-[360px] overflow-y-auto overscroll-contain touch-pan-y p-0"
              dir="rtl"
            >
              <SheetHeader className="border-b border-border/60 px-4 py-3">
                <SheetTitle className="text-right">
                  <Link
                    href="/"
                    className="flex items-center justify-end gap-2"
                    onClick={() => setMobileOpen(false)}
                  >
                    <span className="text-lg font-bold tracking-tight">
                      <span className="text-primary">{siteName.split(' ')[0] || 'GAMES'}</span>
                      <span className="text-foreground">
                        {' '}
                        {siteName.split(' ').slice(1).join(' ') || 'ARABIC'}
                      </span>
                    </span>
                  </Link>
                </SheetTitle>
              </SheetHeader>
              <nav className="flex flex-col gap-0 overflow-y-auto overscroll-contain touch-pan-y">
                {/* الحساب أولاً */}
                <div className="border-b border-border/40 bg-muted/20 p-3">
                  {currentUser ? (
                    <div className="space-y-2">
                      <button
                        onClick={() => setProfileOpen(!profileOpen)}
                        className="flex w-full items-center gap-3 rounded-md border border-border bg-card px-3 py-2.5 text-right transition-colors hover:bg-accent"
                      >
                        <Avatar className="h-8 w-8 shrink-0">
                          <AvatarImage
                            src={currentUser.avatarUrl || undefined}
                            alt={currentUser.username}
                          />
                          <AvatarFallback className="text-xs">
                            {currentUser.username[0]?.toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1 text-right">
                          <div className="truncate text-sm font-bold text-foreground">
                            {currentUser.username}
                          </div>
                          <div className="text-xs text-muted-foreground">الحساب</div>
                        </div>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${profileOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {profileOpen && (
                        <div className="ms-2 space-y-1 border-s-2 border-primary/20 ps-3">
                          <MobileLink
                            href={`/profile/${encodeURIComponent(currentUser.username)}?tab=about`}
                            onClick={() => setMobileOpen(false)}
                          >
                            <User className="h-3.5 w-3.5" />
                            الملف الشخصي
                          </MobileLink>
                          {['owner', 'admin', 'moderator'].includes(currentUser.role) && (
                            <MobileLink
                              href={`/profile/${encodeURIComponent(currentUser.username)}?tab=mods`}
                              onClick={() => setMobileOpen(false)}
                            >
                              <FileText className="h-3.5 w-3.5" />
                              تعريباتي
                            </MobileLink>
                          )}
                          {dashboardPathForRole(currentUser.role) && (
                            <MobileLink
                              href={dashboardPathForRole(currentUser.role) as string}
                              onClick={() => setMobileOpen(false)}
                            >
                              <Activity className="h-3.5 w-3.5" />
                              {dashboardPathForRole(currentUser.role) === '/admin'
                                ? 'لوحة الإدارة'
                                : 'لوحة التحكم'}
                            </MobileLink>
                          )}
                          <MobileLink href="/notifications" onClick={() => setMobileOpen(false)}>
                            <Bell className="h-3.5 w-3.5" />
                            إشعاراتي
                          </MobileLink>
                          <MobileLink href="/favorites" onClick={() => setMobileOpen(false)}>
                            <Bookmark className="h-3.5 w-3.5" />
                            مفضلاتي
                          </MobileLink>
                          <MobileLink href="/settings" onClick={() => setMobileOpen(false)}>
                            <Settings className="h-3.5 w-3.5" />
                            الإعدادات
                          </MobileLink>
                          <button
                            onClick={async () => {
                              await logout()
                              setMobileOpen(false)
                              window.location.href = '/'
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-destructive hover:bg-destructive/10"
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            تسجيل الخروج
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <Button
                      asChild
                      className="w-full rounded-none border-[2px] border-primary bg-primary py-5 font-bold shadow-[2px_2px_0_0_var(--border)] touch-manipulation"
                    >
                      <Link href="/login" onClick={() => setMobileOpen(false)}>
                        <LogIn className="me-2 h-4 w-4" />
                        الحساب / تسجيل الدخول
                      </Link>
                    </Button>
                  )}
                </div>

                {/* الأقسام — قائمة منسدلة */}
                <div className="p-3">
                  <button
                    aria-expanded={sectionsOpen}
                    onClick={() => setSectionsOpen(!sectionsOpen)}
                    className="flex min-h-[44px] w-full items-center justify-between rounded-md border border-border bg-card px-3 py-2.5 text-sm font-bold hover:bg-accent"
                    aria-controls="mobile-library-menu"
                  >
                    <span className="flex items-center gap-2">
                      <Package className="h-4 w-4 text-primary" />
                      مكتبة التعريبات
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 text-muted-foreground transition-transform ${sectionsOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {sectionsOpen && (
                    <div
                      id="mobile-library-menu"
                      className="mt-2 space-y-4 border-s-2 border-primary/20 ps-2"
                    >
                      {platformGroups.map((group) => (
                        <div key={group.label}>
                          <p className="px-3 pb-1 text-[11px] font-black uppercase tracking-widest text-muted-foreground">
                            {group.label}
                          </p>
                          {group.keys.map((key) => {
                            const section = sections.find((x) => x.key === key)
                            if (!section) return null
                            const Icon = getSectionIcon(section.icon)
                            return (
                              <MobileLink
                                key={section.id}
                                href={`/platform/${section.key}`}
                                onClick={() => setMobileOpen(false)}
                                isActive={
                                  resolvedView === 'platform' && resolvedPlatform === section.key
                                }
                              >
                                <Icon
                                  width={14}
                                  height={14}
                                  color={section.color}
                                  className="shrink-0"
                                />
                                <span className="flex-1">{section.shortLabel ?? section.name}</span>
                              </MobileLink>
                            )
                          })}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mx-3 h-px bg-border" />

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
                    الشروحات والأدوات
                  </MobileLink>
                  <MobileLink
                    href="/series"
                    onClick={() => setMobileOpen(false)}
                    isActive={resolvedView === 'series' || resolvedView === 'series-detail'}
                  >
                    <Package width={16} height={16} style={{ color: 'var(--gold)' }} />
                    السلاسل
                  </MobileLink>
                  <MobileLink
                    href="/teams"
                    onClick={() => setMobileOpen(false)}
                    isActive={resolvedView === 'teams' || resolvedView === 'team-detail'}
                  >
                    <Users width={16} height={16} style={{ color: 'var(--gold)' }} />
                    فرق التعريب
                  </MobileLink>
                  <MobileLink
                    href="/request"
                    onClick={() => setMobileOpen(false)}
                    isActive={pathname === '/request'}
                  >
                    <span className="text-base leading-none">📝</span> طلب تعريب
                  </MobileLink>
                </div>

                <div className="mx-3 h-px bg-border" />

                <div className="p-3">
                  <div className="flex justify-center">
                    <MobileLink href="/notifications" onClick={() => setMobileOpen(false)}>
                      <span className="text-base leading-none">🔔</span> الإشعارات
                    </MobileLink>
                  </div>
                </div>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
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
      className={`flex min-h-[44px] items-center gap-2 rounded-md px-4 py-2.5 text-sm font-medium transition-colors ${
        isActive
          ? 'bg-primary/15 text-primary border border-primary/30'
          : 'text-foreground/80 hover:bg-accent hover:text-primary'
      }`}
    >
      {children}
    </Link>
  )
}
