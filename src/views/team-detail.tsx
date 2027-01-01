'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { MarkdownRenderer } from '@/components/markdown-renderer'
import { useAuth } from '@/contexts/auth-context'
import { useTeamDetail } from '@/hooks/use-team-detail'
import { useToast } from '@/hooks/use-toast'
import { formatNumber } from '@/lib/format'
import {
  buildTeamSocialLinks,
  CONTACT_COLORS,
  CONTACT_ICONS,
  ROLE_LABELS,
} from '@/lib/team-constants'
import {
  getMemberAvatar,
  getMemberBio,
  getMemberDisplayName,
} from '@/lib/team-members'
import type { TeamMember, TeamMod } from '@/lib/types'

/* تصميم صفحة الفريق v33 — كما أرسله صاحب الموقع */

const PROFILE_CSS = `
.ga-team-bg footer{background-color:#14181f !important}
.ga-team-bg{background-color:#05070a !important;background-image:linear-gradient(rgba(5,7,10,.95),rgba(5,7,10,.95)),url("/images/team-page-bg.jpg") !important;background-position:center,center !important;background-size:cover,cover !important;background-repeat:no-repeat,no-repeat !important;background-attachment:fixed,fixed !important}
.pg-page{margin:0;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:0 0 42px;color:#e8eef5;background-color:#05070a;background-image:linear-gradient(rgba(5,7,10,.95),rgba(5,7,10,.95)),url("/images/team-page-bg.jpg");background-position:center,center;background-size:cover,cover;background-repeat:no-repeat,no-repeat;background-attachment:fixed,fixed}
.ga-sk{position:relative;overflow:hidden;display:block;background:#1d2733;border-radius:8px}.ga-sk-banner{background:#0f151d}
.ga-sk::after{content:'';position:absolute;inset:0;background:linear-gradient(100deg,transparent 18%,rgba(148,163,184,.09) 42%,rgba(148,163,184,.2) 50%,rgba(148,163,184,.09) 58%,transparent 82%);animation:ga-sk-sweep 1.8s ease-in-out infinite;pointer-events:none}@keyframes ga-sk-sweep{0%{transform:translateX(-110%)}100%{transform:translateX(110%)}}@media (prefers-reduced-motion:reduce){.ga-sk::after{animation:none}}
@media (max-width:560px){.pg-team-name{font-size:15px !important}}
.pg-members{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.pg-member{display:flex;align-items:center;gap:10px;background:#141a22;border:1px solid rgba(148,163,184,.14);border-radius:9px;padding:11px 12px;min-width:0}
.pg-statgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:18px}
.pg-stat{background:#141a22;border:1px solid rgba(148,163,184,.14);border-radius:9px;padding:13px 12px}
.pg-badges{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.pg-badge{background:#141a22;border:1px solid rgba(148,163,184,.14);border-radius:9px;padding:14px 12px}
.pg-rules{display:flex;flex-direction:column;gap:9px}
.pg-rule{display:flex;gap:11px;background:#141a22;border:1px solid rgba(148,163,184,.14);border-radius:9px;padding:11px 12px}
.pg-bar-track{display:block;height:8px;border-radius:99px;background:rgba(148,163,184,.18);overflow:hidden}
.pg-bar-fill{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#38bdf8,#2563eb)}
@media (max-width:700px){.pg-members{grid-template-columns:1fr 1fr}.pg-badges{grid-template-columns:1fr 1fr}.pg-statgrid{grid-template-columns:1fr 1fr}}
@media (max-width:380px){.pg-members{grid-template-columns:1fr}.pg-badges{grid-template-columns:1fr}}
.pg-avatar-caption{inset-inline-start:32px;white-space:nowrap}.pg-head-btns{transform:translateY(-12px)}@media(max-width:699px){.pg-head-btns{margin-inline-start:auto}.pg-avatar-caption{width:116px;white-space:normal;text-align:right;inset-inline-start:0}}@media(min-width:700px){.pg-head-btns{transform:translateY(-12px)}}
.pg-shine{background-image:linear-gradient(115deg,#05070a 0%,#141a21 24%,#2e3742 38%,#55616e 46%,#6b7682 50%,#55616e 54%,#2e3742 64%,#141a21 80%,#05070a 100%);border-radius:0}
.pg-shell{position:relative}
.pg-tab{background:none;border:0;border-bottom:2px solid transparent;color:#8fa0b3;font:inherit;font-size:15px;padding:0 2px 11px;cursor:pointer}
.pg-tab.is-active{color:#fff;font-weight:700;border-bottom-color:#38bdf8}
.pg-main-grid{display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:22px}
.pg-favgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
.pg-fav{display:flex;align-items:center;gap:9px;background:#141a22;border:1px solid rgba(148,163,184,.14);border-radius:9px;padding:8px 10px;cursor:pointer;min-width:0}
.pg-recent{display:flex;align-items:center;gap:11px;background:#141a22;border:1px solid rgba(148,163,184,.14);border-radius:9px;padding:9px 11px;cursor:pointer}
.pg-ach{display:flex;align-items:center;gap:10px;padding:9px 2px;border-bottom:1px solid rgba(148,163,184,.1)}
.pg-arabgrid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.pg-arab{position:relative;height:158px;border-radius:12px;overflow:hidden;border:1px solid rgba(148,163,184,.22);cursor:pointer}
.pg-arab__scrim{position:absolute;inset:0;background:linear-gradient(180deg,transparent 38%,rgba(2,6,12,.85) 100%)}
.pg-arab__title{position:absolute;bottom:11px;inset-inline-start:12px;inset-inline-end:12px;color:#fff;font-size:13.5px;line-height:1.55;font-weight:800;text-shadow:0 2px 10px rgba(0,0,0,.65);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.pg-rank{display:flex;align-items:center;gap:11px;background:#141a22;border:1px solid rgba(148,163,184,.14);border-radius:9px;padding:10px 12px}
@media (max-width:560px){.pg-main-grid{grid-template-columns:1fr}.pg-favgrid{grid-template-columns:1fr 1fr}}
@media (max-width:380px){.pg-favgrid{grid-template-columns:1fr}.pg-arabgrid{grid-template-columns:1fr}}
`

const PROFILE_TABS = [
  { key: 'overview', label: 'نظرة عامة', hiddenKey: 'overview' },
  { key: 'arabizations', label: 'التعريبات', hiddenKey: 'mods' },
  { key: 'members', label: 'الأعضاء', hiddenKey: 'members' },
  { key: 'stats', label: 'الإحصائيات', hiddenKey: 'stats' },
  { key: 'achievements', label: 'الإنجازات', hiddenKey: '' },
]

const MOD_GRADIENTS = [
  'linear-gradient(135deg,#4d7c0f,#14532d)',
  'linear-gradient(135deg,#6d28d9,#1e1b4b)',
  'linear-gradient(135deg,#7c3aed,#312e81)',
  'linear-gradient(135deg,#0ea5e9,#1e3a8a)',
  'linear-gradient(135deg,#15803d,#052e16)',
  'linear-gradient(135deg,#b45309,#451a03)',
]

const ACH_COLORS = ['#e879f9', '#4ade80', '#38bdf8', '#fbbf24', '#fb7185', '#2dd4bf']
const ACH_PATHS = [
  'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4a2 2 0 0 0 2 4h1M17 6h3a2 2 0 0 1-2 4h-1',
  'M12 3v11M7 10l5 5 5-5M4 21h16',
  'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
]

const ROLE_COLORS: Record<string, string> = {
  owner: '#fbbf24',
  admin: '#ef4444',
  moderator: '#f97316',
  translator: '#3b82f6',
  member: '#94a3b8',
  tester: '#10b981',
  leader: '#fbbf24',
  coleader: '#a78bfa',
  reviewer: '#22c55e',
  editor: '#22d3ee',
  guest: '#9ca3af',
  viewer: '#94a3b8',
}

type RankRow = {
  id: string
  slug: string
  name: string
  logoUrl: string
  modCount: number
  percent: number
}

function shortLabel(value: string): string {
  const clean = (value || '').trim()
  if (!clean) return 'GA'
  const parts = clean.split(/\s+/)
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase()
  return clean.slice(0, 3).toUpperCase()
}

function formatDate(value: string | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('ar-EG-u-nu-latn', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function SectionTitle({ text, icon }: { text: string; icon: 'list' | 'clock' | 'star' }) {
  const paths: Record<string, string> = {
    list: 'M4 5h16M4 12h16M4 19h10',
    clock: 'M12 7v5l3 2',
    star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  }
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 7,
        fontWeight: 800,
        color: '#e8eef5',
        fontSize: 16,
        marginBottom: 10,
      }}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#38bdf8"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {icon === 'clock' && <circle cx="12" cy="12" r="9" />}
        <path d={paths[icon]} />
      </svg>
      {text}
    </div>
  )
}

function TeamPageSkeleton() {
  const bar = (w: number | string, h: number, r = 6) => (
    <span className="ga-sk" style={{ width: w, height: h, borderRadius: r }} />
  )
  return (
    <div className="pg-page" dir="rtl">
      <style dangerouslySetInnerHTML={{ __html: PROFILE_CSS }} />
      <div style={{ width: '100%' }}>
        <div className="pg-shell">
          {/* البانر */}
          <div style={{ position: 'relative', height: 262, overflow: 'hidden' }}>
            <span className="ga-sk ga-sk-banner" style={{ height: '100%', borderRadius: 0 }} />
          </div>

          {/* كارت الملف */}
          <div
            style={{
              margin: '-107px 22px 0',
              position: 'relative',
              background:
                'linear-gradient(105deg,#03050a 0%,#0d2547 24%,#050b18 48%,#0d2547 72%,#03050a 100%)',
              border: '1px solid rgba(148,163,184,.16)',
              borderRadius: 12,
              padding: '10px 22px 0',
              boxShadow: '0 14px 34px rgba(0,0,0,.4)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11, flexWrap: 'wrap' }}>
              <span
                className="ga-sk"
                style={{ width: 64, height: 64, flex: 'none', marginTop: 3, borderRadius: 14 }}
              />
              <span
                style={{
                  flex: 1,
                  minWidth: 160,
                  marginTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {bar(148, 18)}
                {bar(86, 10, 5)}
              </span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  alignSelf: 'flex-end',
                  flex: 'none',
                  marginBottom: 8,
                }}
              >
                {bar(62, 28)}
                {bar(74, 28)}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                marginTop: 10,
              }}
            >
              {bar(168, 15)}
            </div>

            <div
              className="pg-shine"
              style={{
                marginTop: 4,
                marginInline: -22,
                paddingInline: 22,
                borderTop: '1px solid rgba(255,255,255,.20)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 18,
                  flexWrap: 'wrap',
                  paddingTop: 12,
                  paddingBottom: 12,
                }}
              >
                <span
                  style={{ flex: 1, minWidth: 200, display: 'flex', flexDirection: 'column', gap: 7 }}
                >
                  {bar(78, 9, 4)}
                  {bar('92%', 9, 4)}
                  {bar('86%', 9, 4)}
                  {bar('74%', 9, 4)}
                  {bar('58%', 9, 4)}
                </span>
                <span style={{ display: 'inline-flex', gap: 18, flex: 'none', flexWrap: 'wrap' }}>
                  {[64, 44, 58, 52].map((w, i) => (
                    <span
                      key={i}
                      style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                    >
                      {bar(w, 8, 4)}
                      {bar(34, 16, 5)}
                    </span>
                  ))}
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '14px 20px',
                  marginInline: -22,
                  paddingInline: 22,
                  borderTop: '1px solid #fff',
                  paddingTop: 10,
                  paddingBottom: 12,
                }}
              >
                {['نظرة عامة', 'التعريبات', 'الأعضاء', 'الإحصائيات', 'الإنجازات', 'قواعد الفريق'].map(
                  (label) => (
                    <button
                      key={label}
                      type="button"
                      className="pg-tab"
                      style={{ pointerEvents: 'none' }}
                    >
                      <span
                        className="ga-sk"
                        style={{ display: 'inline-block', color: 'transparent', borderRadius: 4 }}
                      >
                        {label}
                      </span>
                    </button>
                  ),
                )}
              </div>
            </div>
          </div>

          {/* محتوى التبويبات */}
          <div style={{ padding: '20px 24px 24px' }}>
            <div className="pg-main-grid">
              <div style={{ minWidth: 0 }}>
                <div style={{ marginBottom: 14 }}>{bar(104, 14, 5)}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginBottom: 20 }}>
                  {bar('100%', 9, 4)}
                  {bar('92%', 9, 4)}
                  {bar('86%', 9, 4)}
                </div>
                <div style={{ marginBottom: 14 }}>{bar(126, 14, 5)}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 11,
                        background: '#141a22',
                        border: '1px solid rgba(148,163,184,.14)',
                        borderRadius: 9,
                        padding: '9px 11px',
                      }}
                    >
                      <span
                        className="ga-sk"
                        style={{ width: 92, height: 52, flex: 'none', borderRadius: 8 }}
                      />
                      <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 7 }}>
                        {bar('58%', 10, 4)}
                        {bar('32%', 8, 4)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ marginBottom: 10 }}>{bar(84, 14, 5)}</div>
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '9px 2px',
                      borderBottom: i === 2 ? 0 : '1px solid rgba(148,163,184,.1)',
                    }}
                  >
                    <span
                      className="ga-sk"
                      style={{ width: 34, height: 34, flex: 'none', borderRadius: '50%' }}
                    />
                    <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {bar('62%', 10, 4)}
                      {bar('40%', 8, 4)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export function TeamDetailPage() {
  const { team, loading } = useTeamDetail()
  const { toast } = useToast()
  const { user: currentUser } = useAuth()

  const [isFollowing, setIsFollowing] = useState(false)
  const [followLoading, setFollowLoading] = useState(false)
  const [followersCount, setFollowersCount] = useState(0)
  const [ranked, setRanked] = useState<RankRow[]>([])
  const [activeTab, setActiveTab] = useState('overview')

  // خلفية الصفحة لازم تملأ الشاشة كلها حتى لو المحتوى أقصر من الفيو (تابات فاضية على الموبايل)
  useEffect(() => {
    document.body.classList.add('ga-team-bg')
    return () => {
      document.body.classList.remove('ga-team-bg')
    }
  }, [])

  useEffect(() => {
    setFollowersCount(team?.stats.followersCount ?? 0)
    if (!team) return
    fetch(`/api/teams/${encodeURIComponent(team.slug)}/follow`)
      .then((r) => r.json())
      .then((d) => {
        const payload = d.data
        setIsFollowing(Boolean(payload.isFollowing))
        if (typeof payload.followersCount === 'number') setFollowersCount(payload.followersCount)
      })
      .catch((error) => {
        console.error('[team-detail] failed to fetch follow status:', error)
      })
  }, [team])

  useEffect(() => {
    fetch('/api/teams?sort=rating')
      .then((r) => r.json())
      .then((d) => {
        const rows = Array.isArray(d?.data) ? (d.data as RankRow[]) : []
        setRanked(rows.slice(0, 5))
      })
      .catch((error) => {
        console.error('[team-detail] failed to fetch team ranking:', error)
      })
  }, [])

  const isOwner = Boolean(currentUser && team && team.ownerId === currentUser.id)

  const recentMods = useMemo<TeamMod[]>(() => (team ? team.mods.slice(0, 3) : []), [team])
  const allMods = useMemo<TeamMod[]>(() => (team ? team.mods : []), [team])
  const members = useMemo<TeamMember[]>(() => (team ? team.memberships || [] : []), [team])

  const handleFollowToggle = async () => {
    if (!currentUser) {
      toast({
        title: 'سجّل الدخول',
        description: 'يجب تسجيل الدخول لمتابعة الفرق',
        variant: 'destructive',
      })
      return
    }
    if (!team || followLoading) return
    setFollowLoading(true)
    try {
      const method = isFollowing ? 'DELETE' : 'POST'
      const res = await fetch(`/api/teams/${encodeURIComponent(team.slug)}/follow`, { method })
      if (res.ok) {
        const data = await res.json()
        const payload = data.data
        setIsFollowing(payload.isFollowing)
        setFollowersCount(payload.followersCount)
        toast({
          title: payload.isFollowing ? 'تمت المتابعة' : 'تم إلغاء المتابعة',
          description: team.name,
        })
      } else {
        const data = await res.json().catch(() => null)
        if (data?.error?.code === 'VALIDATION_ERROR') {
          toast({ title: 'لا يمكن متابعة فريقك الخاص' })
        } else if (res.status === 401) {
          toast({
            title: 'سجّل الدخول',
            description: 'يجب تسجيل الدخول لمتابعة الفرق',
            variant: 'destructive',
          })
        }
      }
    } catch (error) {
      console.error('[team-detail] follow toggle failed:', error)
    }
    setFollowLoading(false)
  }

  const handleContact = () => {
    if (!team) return
    const firstLink = team.contactLinks?.[0]?.url || team.telegramUrl || team.websiteUrl
    if (firstLink) {
      window.open(firstLink, '_blank', 'noopener,noreferrer')
      return
    }
    toast({ title: 'الفريق مش حاطط رابط تواصل' })
  }

  if (loading) {
    return <TeamPageSkeleton />
  }

  if (!team) {
    return (
      <div className="grid place-items-center py-20 text-center" dir="rtl">
        <h3 className="text-lg font-semibold">الفريق غير موجود</h3>
        <Link href="/teams" className="mt-4 text-sm text-primary hover:underline">
          العودة لفرق التعريب
        </Link>
      </div>
    )
  }

  const ratingCount = team.stats.ratingCount ?? 0
  const rating = team.stats.rating ?? 0
  const ratingPercent = team.stats.ratingPercent ?? 0
  const hidden = (team.hiddenTabs || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const socialLinks = buildTeamSocialLinks(team)
  const achievements = team.achievements || []
  const customTabs = (team.customTabs || []).filter((t) => t.visible)

  const tabs = [
    ...PROFILE_TABS.filter((t) => !t.hiddenKey || !hidden.includes(t.hiddenKey)),
    ...customTabs.map((t, i) => ({ key: `custom-${i}`, label: t.title, hiddenKey: '' })),
  ]

  const yearsActive = team.createdAt
    ? Math.max(
        1,
        Math.floor(
          (Date.now() - new Date(team.createdAt).getTime()) / (365.25 * 24 * 60 * 60 * 1000),
        ),
      )
    : 0

  const perfBars = [
    { label: 'رضا المستخدمين', value: Math.round(ratingPercent) },
    { label: 'متوسط التقييم', value: Math.round((rating / 5) * 100) },
  ]

  const statCells = [
    { label: 'مشاهدات الملف الشخصي', value: formatNumber(team.stats.profileViews ?? 0) },
    { label: 'التعريبات المنشورة', value: formatNumber(team.stats.modCount) },
    { label: 'التحميلات', value: formatNumber(team.stats.totalDownloads) },
    { label: 'أعضاء الفريق', value: formatNumber(team.stats.memberCount) },
    { label: 'المتابعون', value: formatNumber(followersCount) },
    { label: 'متوسط التقييم', value: rating.toFixed(1) },
    { label: 'رضا المستخدمين', value: `${Math.round(ratingPercent)}%` },
    { label: 'سنوات النشاط', value: String(yearsActive) },
  ]

  const activeCustomIndex = activeTab.startsWith('custom-')
    ? Number(activeTab.replace('custom-', ''))
    : -1
  const activeCustomTab = activeCustomIndex >= 0 ? customTabs[activeCustomIndex] : undefined

  const bannerStyle = team.bannerUrl
    ? `#0a0e13 url("${team.bannerUrl}") center 20%/cover no-repeat`
    : '#0a0e13'
  const logoStyle = team.logoUrl ? `#000 url("${team.logoUrl}") center/contain no-repeat` : '#000'

  return (
    <div className="pg-page" dir="rtl">
      <style dangerouslySetInnerHTML={{ __html: PROFILE_CSS }} />
      <div style={{ width: '100%' }}>
        <div className="pg-shell">
          {/* البانر */}
          <div
            style={{
              position: 'relative',
              height: 262,
              overflow: 'hidden',
              background: bannerStyle,
            }}
          >
          </div>

          {/* كارت الملف */}
          <div
            style={{
              margin: '-107px 22px 0',
              position: 'relative',
              background:
                'linear-gradient(105deg,#03050a 0%,#0d2547 24%,#050b18 48%,#0d2547 72%,#03050a 100%)',
              border: '1px solid rgba(148,163,184,.16)',
              borderRadius: 12,
              padding: '10px 22px 0',
              boxShadow: '0 14px 34px rgba(0,0,0,.4)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11, flexWrap: 'wrap' }}>
              <span
                style={{
                  width: 64,
                  height: 64,
                  flex: 'none',
                  marginTop: 3,
                  position: 'relative',
                  borderRadius: 14,
                  background: logoStyle,
                  display: 'block',
                  boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.14)',
                }}
                dir="ltr"
              >
                <span
                  className="pg-avatar-caption"
                  dir="rtl"
                  style={{
                    position: 'absolute',
                    top: 'calc(100% + 8px)',
                    fontSize: 10,
                    fontWeight: 400,
                    color: '#728399',
                  }}
                >
                  أنشئ في {formatDate(team.createdAt)} • <span dir="ltr">@{team.slug}</span>
                </span>
              </span>

              <span style={{ flex: 1, minWidth: 160, marginTop: 12 }}>
                <span
                  className="pg-team-name"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    color: '#fff',
                    fontSize: 20,
                    fontWeight: 800,
                  }}
                >
                  {team.name}
                  {(team.isOfficial || team.isFeatured) && (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path
                        d="M12 2l2.4 2.1 3.1-.5 1.1 3 3 1.1-.5 3.1L23 13.2l-2 2.4.5 3.1-3 1.1-1.1 3-3.1-.5L12 24l-2.4-2.1-3.1.5-1.1-3-3-1.1.5-3.1L1 12.8l2-2.4L2.5 7.3l3-1.1 1.1-3 3.1.5L12 2z"
                        fill="#2dd4bf"
                      />
                      <path
                        d="M8.5 12.4l2.3 2.3 4.7-4.9"
                        stroke="#04201c"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 3 }}>
                  <span style={{ color: '#8fa0b3', fontSize: 11.5 }}>
                    {formatNumber(followersCount)} متابع
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {socialLinks.map((link, i) => (
                      <a
                        key={`${link.type}-${i}`}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={link.label}
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: '50%',
                          background: CONTACT_COLORS[link.type] || '#4b5563',
                          color: '#fff',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer',
                          overflow: 'hidden',
                        }}
                      >
                        {CONTACT_ICONS[link.type] || null}
                      </a>
                    ))}
                  </span>
                </span>
              </span>

              <span
                className="pg-head-btns"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  alignSelf: 'flex-end',
                  flex: 'none',
                }}
              >
                <button
                  type="button"
                  onClick={handleContact}
                  style={{
                    border: '1px solid rgba(148,163,184,.3)',
                    background: 'none',
                    color: '#cbd5e1',
                    borderRadius: 8,
                    padding: '6px 10px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  مراسلة
                </button>
                {!isOwner && (
                  <button
                    type="button"
                    onClick={handleFollowToggle}
                    disabled={followLoading}
                    style={{
                      background: isFollowing ? '#1e3a52' : '#2f9df4',
                      border: 0,
                      color: '#fff',
                      borderRadius: 8,
                      padding: '6px 14px',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      opacity: followLoading ? 0.6 : 1,
                    }}
                  >
                    {isFollowing ? 'متابَع' : '+ متابعة'}
                  </button>
                )}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                gap: 12,
                flexWrap: 'wrap',
                marginTop: 2,
              }}
            >
              <span
                style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                title="تقييم الفريق"
              >
                <span style={{ position: 'relative', display: 'inline-flex', lineHeight: 0 }}>
                  <span style={{ display: 'inline-flex', gap: 2 }}>
                    {[0, 1, 2, 3, 4].map((i) => (
                      <svg key={i} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"
                          fill="#3a4556"
                        />
                      </svg>
                    ))}
                  </span>
                  <span
                    style={{
                      position: 'absolute',
                      top: 0,
                      insetInlineStart: 0,
                      width: `${Math.max(0, Math.min(100, ratingPercent))}%`,
                      overflow: 'hidden',
                      lineHeight: 0,
                    }}
                  >
                    <span style={{ display: 'inline-flex', gap: 2, width: 'max-content' }}>
                      {[0, 1, 2, 3, 4].map((i) => (
                        <svg key={i} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"
                            fill="#fbbf24"
                          />
                        </svg>
                      ))}
                    </span>
                  </span>
                </span>
                <strong style={{ color: '#fff', fontSize: 15 }} dir="ltr">
                  {rating.toFixed(1)}
                </strong>
                <span style={{ color: '#8fa0b3', fontSize: 12 }}>
                  · {Math.round(ratingPercent)}% ({formatNumber(ratingCount)} تقييم)
                </span>
              </span>
            </div>

            <div
              className="pg-shine"
              style={{
                marginTop: 4,
                marginInline: -22,
                paddingInline: 22,
                borderTop: '1px solid rgba(255,255,255,.20)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 18,
                  flexWrap: 'wrap',
                  paddingTop: 12,
                  paddingBottom: 12,
                }}
              >
                <span style={{ flex: 1, minWidth: 200 }}>
                  <span
                    style={{
                      display: 'block',
                      color: '#e8eef5',
                      fontSize: 11,
                      fontWeight: 800,
                      letterSpacing: '.08em',
                      marginBottom: 5,
                    }}
                  >
                    نبذة عن الفريق
                  </span>
                  <span
                    style={{ display: 'block', color: '#8fa0b3', fontSize: 12, lineHeight: 1.65 }}
                  >
                    {team.description || 'لا يوجد وصف للفريق.'}
                  </span>
                </span>
                <span style={{ display: 'inline-flex', gap: 18, flex: 'none', flexWrap: 'wrap' }}>
                  <span>
                    <span
                      style={{ display: 'block', color: '#728399', fontSize: 10, marginBottom: 3 }}
                    >
                      مشاهدات الملف الشخصي
                    </span>
                    <strong style={{ color: '#fff', fontSize: 18 }} dir="ltr">
                      {formatNumber(team.stats.profileViews ?? 0)}
                    </strong>
                  </span>
                  <span>
                    <span
                      style={{ display: 'block', color: '#728399', fontSize: 10, marginBottom: 3 }}
                    >
                      تعريبات
                    </span>
                    <strong style={{ color: '#fff', fontSize: 18 }} dir="ltr">
                      {formatNumber(team.stats.modCount)}
                    </strong>
                  </span>
                  <span>
                    <span
                      style={{ display: 'block', color: '#728399', fontSize: 10, marginBottom: 3 }}
                    >
                      تحميلات
                    </span>
                    <strong style={{ color: '#fff', fontSize: 18 }} dir="ltr">
                      {formatNumber(team.stats.totalDownloads)}
                    </strong>
                  </span>
                  <span>
                    <span
                      style={{ display: 'block', color: '#728399', fontSize: 10, marginBottom: 3 }}
                    >
                      أعضاء الفريق
                    </span>
                    <strong style={{ color: '#fff', fontSize: 18 }} dir="ltr">
                      {formatNumber(team.stats.memberCount)}
                    </strong>
                  </span>
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '14px 20px',
                  marginInline: -22,
                  paddingInline: 22,
                  borderTop: '1px solid #fff',
                  paddingTop: 10,
                }}
              >
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`pg-tab${activeTab === t.key ? ' is-active' : ''}`}
                    onClick={() => setActiveTab(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* محتوى التبويبات */}
          <div style={{ padding: '20px 24px 24px' }}>
            {activeTab === 'overview' && (
              <div className="pg-main-grid">
                <div style={{ minWidth: 0 }}>
                  <SectionTitle text="نبذة عن الفريق" icon="list" />
                  <p
                    style={{
                      margin: '0 0 16px',
                      color: '#8fa0b3',
                      fontSize: 12.5,
                      lineHeight: 1.85,
                    }}
                  >
                    {team.description || 'لا يوجد وصف للفريق.'}
                  </p>
                  <SectionTitle text="أحدث النشاطات" icon="clock" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                    {recentMods.map((mod, i) => (
                      <Link key={mod.id} href={`/mod/${mod.slug}`} className="pg-recent">
                        <span
                          style={{
                            width: 92,
                            height: 52,
                            flex: 'none',
                            borderRadius: 8,
                            background: MOD_GRADIENTS[i % MOD_GRADIENTS.length],
                            backgroundImage: mod.thumbnailUrl
                              ? `url("${mod.thumbnailUrl}")`
                              : undefined,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                          }}
                        />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span
                            style={{
                              display: 'block',
                              color: '#e8eef5',
                              fontSize: 12.5,
                              fontWeight: 700,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {mod.name}
                          </span>
                          <span
                            style={{
                              display: 'block',
                              color: '#728399',
                              fontSize: 11,
                              marginTop: 3,
                            }}
                          >
                            {formatNumber(mod.downloads)} تحميل
                          </span>
                        </span>
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="#8fa0b3"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M15 5l-7 7 7 7" />
                        </svg>
                      </Link>
                    ))}
                    {recentMods.length === 0 && (
                      <p style={{ color: '#728399', fontSize: 12 }}>لا توجد تعريبات بعد.</p>
                    )}
                  </div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <SectionTitle text="الإنجازات" icon="star" />
                  <div>
                    {achievements.slice(0, 3).map((a, i) => {
                      const color = ACH_COLORS[i % ACH_COLORS.length]
                      const path = ACH_PATHS[i % ACH_PATHS.length]
                      return (
                        <div
                          key={a.id}
                          className="pg-ach"
                          style={
                            i === Math.min(3, achievements.length) - 1
                              ? { borderBottom: 0 }
                              : undefined
                          }
                        >
                          <span
                            style={{
                              width: 34,
                              height: 34,
                              flex: 'none',
                              borderRadius: '50%',
                              background: `${color}26`,
                              border: `1px solid ${color}66`,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <svg
                              width="16"
                              height="16"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke={color}
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d={path} />
                            </svg>
                          </span>
                          <span style={{ minWidth: 0 }}>
                            <span
                              style={{
                                display: 'block',
                                color: '#e8eef5',
                                fontSize: 12.5,
                                fontWeight: 700,
                              }}
                            >
                              {a.achievement?.nameAr || a.achievement?.name || 'إنجاز'}
                            </span>
                            <span
                              style={{
                                display: 'block',
                                color: '#728399',
                                fontSize: 10.5,
                                marginTop: 2,
                              }}
                            >
                              {formatDate(a.earnedAt)}
                            </span>
                          </span>
                        </div>
                      )
                    })}
                    {achievements.length === 0 && (
                      <p style={{ color: '#728399', fontSize: 12 }}>لا توجد إنجازات بعد.</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'arabizations' && (
              <div>
                <div
                  style={{ fontWeight: 800, color: '#e8eef5', fontSize: 16, marginBottom: 10 }}
                >
                  جميع ألعاب الفريق وتعريباته
                </div>
                <div className="pg-arabgrid">
                  {allMods.map((mod, i) => (
                    <Link
                      key={mod.id}
                      href={`/mod/${mod.slug}`}
                      className="pg-arab"
                      style={{
                        background: MOD_GRADIENTS[i % MOD_GRADIENTS.length],
                        backgroundImage: mod.thumbnailUrl
                          ? `url("${mod.thumbnailUrl}")`
                          : undefined,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                      }}
                    >
                      <span className="pg-arab__scrim" aria-hidden="true" />
                      <span className="pg-arab__title">{mod.name}</span>
                    </Link>
                  ))}
                </div>
                {allMods.length === 0 && (
                  <p style={{ color: '#728399', fontSize: 12 }}>لا توجد تعريبات بعد.</p>
                )}
                <p
                  style={{
                    margin: '11px 2px 0',
                    color: '#728399',
                    fontSize: 11.5,
                    lineHeight: 1.7,
                  }}
                >
                  الصورة مالية الكارت كله والعنوان على الصورة، والكارت كله رابط لصفحة التعريب نفسه
                  — نفس النمط المعتمد في صفحة التعريبات.
                </p>
              </div>
            )}

            {activeTab === 'members' && (
              <div>
                <div
                  style={{ fontWeight: 800, color: '#e8eef5', fontSize: 16, marginBottom: 10 }}
                >
                  أعضاء الفريق وأدوارهم
                </div>
                <div className="pg-members">
                  {members.map((m, i) => {
                    const role = ROLE_LABELS[m.role] || { label: m.role }
                    const color = ROLE_COLORS[m.role] || '#94a3b8'
                    const avatar = getMemberAvatar(m as never)
                    const name = getMemberDisplayName(m as never)
                    const bio = getMemberBio(m as never)
                    return (
                      <div key={m.id} className="pg-member">
                        <span
                          style={{
                            width: 42,
                            height: 42,
                            flex: 'none',
                            borderRadius: '50%',
                            background: MOD_GRADIENTS[i % MOD_GRADIENTS.length],
                            backgroundImage: avatar ? `url("${avatar}")` : undefined,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                            color: '#fff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 12,
                            fontWeight: 800,
                          }}
                        >
                          {avatar ? '' : shortLabel(name)}
                        </span>
                        <span style={{ minWidth: 0, flex: 1 }}>
                          <span
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 7,
                              flexWrap: 'wrap',
                            }}
                          >
                            <span style={{ color: '#e8eef5', fontSize: 13, fontWeight: 800 }}>
                              {name}
                            </span>
                            <span
                              style={{
                                background: `${color}26`,
                                border: `1px solid ${color}66`,
                                color,
                                fontSize: 10,
                                fontWeight: 700,
                                borderRadius: 99,
                                padding: '2px 8px',
                              }}
                            >
                              {role.label}
                            </span>
                          </span>
                          <span
                            style={{
                              display: 'block',
                              color: '#728399',
                              fontSize: 10.5,
                              marginTop: 3,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {bio || `انضم في ${formatDate(m.joinedAt)}`}
                          </span>
                        </span>
                      </div>
                    )
                  })}
                </div>
                <p
                  style={{
                    margin: '11px 2px 0',
                    color: '#728399',
                    fontSize: 11.5,
                    lineHeight: 1.7,
                  }}
                >
                  عدد الفريق الكلي {formatNumber(team.stats.memberCount)} عضو، وبتتحدّث الأدوار
                  والمساهمات من بيانات الأعضاء في الموقع الحقيقي.
                </p>
              </div>
            )}

            {activeTab === 'stats' && (
              <div>
                <div
                  style={{ fontWeight: 800, color: '#e8eef5', fontSize: 16, marginBottom: 10 }}
                >
                  أرقام وأداء الفريق
                </div>
                <div className="pg-statgrid">
                  {statCells.map((cell) => (
                    <div key={cell.label} className="pg-stat">
                      <span
                        style={{
                          display: 'block',
                          color: '#728399',
                          fontSize: 11,
                          marginBottom: 5,
                        }}
                      >
                        {cell.label}
                      </span>
                      <strong style={{ color: '#fff', fontSize: 20 }} dir="ltr">
                        {cell.value}
                      </strong>
                    </div>
                  ))}
                </div>
                <div
                  style={{ color: '#e8eef5', fontSize: 13, fontWeight: 800, marginBottom: 10 }}
                >
                  أداء الفريق
                </div>
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 12,
                    marginBottom: 18,
                    background: '#141a22',
                    border: '1px solid rgba(148,163,184,.14)',
                    borderRadius: 9,
                    padding: '14px 14px 15px',
                  }}
                >
                  {perfBars.map((bar) => (
                    <span key={bar.label}>
                      <span
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          color: '#e8eef5',
                          fontSize: 12,
                          fontWeight: 700,
                          marginBottom: 6,
                        }}
                      >
                        <span>{bar.label}</span>
                        <strong dir="ltr">{bar.value}%</strong>
                      </span>
                      <span className="pg-bar-track">
                        <span className="pg-bar-fill" style={{ width: `${bar.value}%` }} />
                      </span>
                    </span>
                  ))}
                </div>
                <div
                  style={{ color: '#e8eef5', fontSize: 13, fontWeight: 800, marginBottom: 10 }}
                >
                  ترتيب فرق التعريب
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                  {ranked.map((row, i) => (
                    <Link key={row.id} href={`/teams/${row.slug}`} className="pg-rank">
                      <span
                        style={{
                          width: 22,
                          color: '#7dd3fc',
                          fontSize: 14,
                          fontWeight: 800,
                          textAlign: 'center',
                        }}
                        dir="ltr"
                      >
                        {i + 1}
                      </span>
                      <span
                        style={{
                          width: 32,
                          height: 32,
                          flex: 'none',
                          borderRadius: '50%',
                          background: MOD_GRADIENTS[i % MOD_GRADIENTS.length],
                          backgroundImage: row.logoUrl ? `url("${row.logoUrl}")` : undefined,
                          backgroundSize: 'cover',
                          backgroundPosition: 'center',
                          color: '#fff',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 11,
                          fontWeight: 800,
                          overflow: 'hidden',
                        }}
                        dir="ltr"
                      >
                        {row.logoUrl ? '' : shortLabel(row.name)}
                      </span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span
                          style={{
                            display: 'block',
                            color: '#e8eef5',
                            fontSize: 13,
                            fontWeight: 700,
                          }}
                        >
                          {row.name}
                        </span>
                        <span
                          style={{
                            display: 'block',
                            color: '#728399',
                            fontSize: 11,
                            marginTop: 2,
                          }}
                        >
                          {formatNumber(row.modCount)} تعريب
                        </span>
                      </span>
                      <strong style={{ color: '#fff', fontSize: 14 }} dir="ltr">
                        {Math.round(row.percent ?? 0)}%
                      </strong>
                    </Link>
                  ))}
                  {ranked.length === 0 && (
                    <p style={{ color: '#728399', fontSize: 12 }}>لا توجد بيانات ترتيب بعد.</p>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'achievements' && (
              <div>
                <div
                  style={{ fontWeight: 800, color: '#e8eef5', fontSize: 16, marginBottom: 10 }}
                >
                  الجوائز والشارات
                </div>
                <div className="pg-badges">
                  {achievements.map((a, i) => {
                    const color = ACH_COLORS[i % ACH_COLORS.length]
                    const path = ACH_PATHS[i % ACH_PATHS.length]
                    return (
                      <div key={a.id} className="pg-badge">
                        <span
                          style={{
                            width: 44,
                            height: 44,
                            borderRadius: '50%',
                            background: `${color}26`,
                            border: `1px solid ${color}66`,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginBottom: 10,
                          }}
                        >
                          <svg
                            width="20"
                            height="20"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke={color}
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d={path} />
                          </svg>
                        </span>
                        <span
                          style={{
                            display: 'block',
                            color: '#e8eef5',
                            fontSize: 13,
                            fontWeight: 800,
                            marginBottom: 4,
                          }}
                        >
                          {a.achievement?.nameAr || a.achievement?.name || 'إنجاز'}
                        </span>
                        <span
                          style={{
                            display: 'block',
                            color: '#38bdf8',
                            fontSize: 10.5,
                            fontWeight: 700,
                            marginBottom: 5,
                          }}
                        >
                          {formatDate(a.earnedAt)}
                        </span>
                        <span
                          style={{
                            display: 'block',
                            color: '#728399',
                            fontSize: 11.5,
                            lineHeight: 1.65,
                          }}
                        >
                          {a.achievement?.descriptionAr || a.achievement?.description || ''}
                        </span>
                      </div>
                    )
                  })}
                </div>
                {achievements.length === 0 && (
                  <p style={{ color: '#728399', fontSize: 12 }}>لا توجد إنجازات بعد.</p>
                )}
              </div>
            )}

            {activeCustomTab && (
              <div>
                <div
                  style={{ fontWeight: 800, color: '#e8eef5', fontSize: 16, marginBottom: 10 }}
                >
                  {activeCustomTab.title}
                </div>
                <div className="pg-rules">
                  <div className="pg-rule">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        className="prose prose-invert max-w-none"
                        style={{ color: '#728399', fontSize: 11.5, lineHeight: 1.7 }}
                      >
                        <MarkdownRenderer content={activeCustomTab.content} />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

          </div>
        </div>
      </div>
    </div>
  )
}
