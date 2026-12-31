'use client'

import { Globe, Users } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { MarkdownRenderer } from '@/components/markdown-renderer'
import { useAuth } from '@/contexts/auth-context'
import { useTeamDetail } from '@/hooks/use-team-detail'
import { useToast } from '@/hooks/use-toast'
import { formatNumber } from '@/lib/format'
import { buildTeamSocialLinks, CONTACT_COLORS, CONTACT_ICONS } from '@/lib/team-constants'
import type { TeamMod } from '@/lib/types'

/* تصميم صفحة الفريق v17 — كما أرسله صاحب الموقع */

const PROFILE_CSS = `
.pg-avatar-caption{inset-inline-start:32px;white-space:nowrap}.pg-head-btns{transform:translateY(-12px)}@media(max-width:699px){.pg-head-btns{margin-inline-start:auto}.pg-avatar-caption{width:116px;white-space:normal;text-align:right;inset-inline-start:0}}@media(min-width:700px){.pg-head-btns{transform:translateY(-12px)}}.pg-shine,.pg-shine *{background-image:linear-gradient(180deg,#f2f5f8 0%,#c9d2dc 35%,#7c8894 50%,#e6edf3 65%,#9aa7b4 100%);-webkit-background-clip:text;background-clip:text;color:transparent!important}.pg-shell{background:#0a0e13;border:1px solid rgba(148,163,184,.2);border-radius:16px;overflow:hidden;box-shadow:0 18px 40px rgba(0,0,0,.35)}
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
.pg-soc svg{width:10px;height:10px}
.pg-ach svg{width:16px;height:16px}
@media (max-width:560px){.pg-main-grid{grid-template-columns:1fr}.pg-favgrid{grid-template-columns:1fr 1fr}}
@media (max-width:380px){.pg-favgrid{grid-template-columns:1fr}.pg-arabgrid{grid-template-columns:1fr}}
.pg-card{transition:background .2s}
.pg-card--btw{background:linear-gradient(180deg,#0b0f14 0%,#232a33 30%,#8e99a6 55%,#e8ecf1 78%,#f7f9fb 100%)!important;border-color:rgba(148,163,184,.24)!important}
.pg-card--btw>div:nth-child(2) span,.pg-card--btw>div:nth-child(2) strong{color:#0b1220!important}
.pg-card--btw>div.pg-shine span,.pg-card--btw>div.pg-shine strong{color:#0b1220!important}
.pg-card--btw>div.pg-shine{border-top-color:rgba(11,18,32,.14)!important}
.pg-card--btw>div:nth-child(4){border-top-color:rgba(11,18,32,.14)!important}
.pg-card--btw .pg-tab{color:#3b4550!important}
.pg-card--btw .pg-tab.is-active{color:#0b1220!important;border-bottom-color:#0b1220!important}
`

const PROFILE_TABS = [
  { key: 'overview', label: 'نظرة عامة' },
  { key: 'mods', label: 'التعريبات' },
  { key: 'achievements', label: 'الإنجازات' },
  { key: 'ranking', label: 'الترتيب' },
]

const ACH_COLORS = ['#e879f9', '#4ade80', '#38bdf8', '#fbbf24', '#f472b6']
const ACH_PATHS = [
  'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4a2 2 0 0 0 2 4h1M17 6h3a2 2 0 0 1-2 4h-1',
  'M12 3v11M7 10l5 5 5-5M4 21h16',
  'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
]
const MOD_GRADIENTS = [
  'linear-gradient(135deg,#4d7c0f,#14532d)',
  'linear-gradient(135deg,#6d28d9,#1e1b4b)',
  'linear-gradient(135deg,#7c3aed,#312e81)',
  'linear-gradient(135deg,#0ea5e9,#1e3a8a)',
  'linear-gradient(135deg,#15803d,#052e16)',
  'linear-gradient(135deg,#b45309,#451a03)',
]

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

function Stars({ rating }: { rating: number }) {
  const filled = Math.max(0, Math.min(5, rating)) / 5
  const star = (color: string) => (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"
        fill={color}
      />
    </svg>
  )
  return (
    <span style={{ position: 'relative', display: 'inline-flex', lineHeight: 0 }}>
      <span style={{ display: 'inline-flex', gap: 2 }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={`bg-${i}`}>{star('#3a4556')}</span>
        ))}
      </span>
      <span
        style={{
          position: 'absolute',
          top: 0,
          insetInlineStart: 0,
          width: `${filled * 100}%`,
          overflow: 'hidden',
          lineHeight: 0,
        }}
      >
        <span style={{ display: 'inline-flex', gap: 2, width: 'max-content' }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <span key={`fg-${i}`}>{star('#fbbf24')}</span>
          ))}
        </span>
      </span>
    </span>
  )
}

function ModThumb({
  mod,
  index,
  width,
  height,
  radius,
}: {
  mod: TeamMod
  index: number
  width: number
  height: number
  radius: number
}) {
  return (
    <span
      style={{
        width,
        height,
        flex: 'none',
        borderRadius: radius,
        background: MOD_GRADIENTS[index % MOD_GRADIENTS.length],
        backgroundImage: mod.thumbnailUrl ? `url("${mod.thumbnailUrl}")` : undefined,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 10,
        fontWeight: 800,
        overflow: 'hidden',
      }}
      dir="ltr"
    >
      {mod.thumbnailUrl ? '' : shortLabel(mod.name)}
    </span>
  )
}

function SectionTitle({ text, icon }: { text: string; icon: 'trophy' | 'clock' | 'star' }) {
  const paths: Record<string, string> = {
    trophy:
      'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4a2 2 0 0 0 2 4h1M17 6h3a2 2 0 0 1-2 4h-1',
    clock: 'M12 7v5l3 2',
    star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  }
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 7,
        color: '#e8eef5',
        fontSize: 16,
        fontWeight: 800,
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

export function TeamDetailPage() {
  const { team, loading } = useTeamDetail()
  const { toast } = useToast()
  const { user: currentUser } = useAuth()

  const [isFollowing, setIsFollowing] = useState(false)
  const [followLoading, setFollowLoading] = useState(false)
  const [followersCount, setFollowersCount] = useState(0)
  const [activeProfileTab, setActiveProfileTab] = useState('overview')
  const [ranked, setRanked] = useState<RankRow[]>([])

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

  const favMods = useMemo(() => {
    if (!team) return []
    return [...team.mods].sort((a, b) => b.downloads - a.downloads).slice(0, 6)
  }, [team])

  const recentMods = useMemo(() => {
    if (!team) return []
    return team.mods.slice(0, 3)
  }, [team])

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
    return (
      <div className="min-h-screen" dir="rtl">
        <div className="h-[212px] animate-pulse bg-slate-900" />
        <div className="mx-4 -mt-[107px] rounded-xl bg-[#12171f] p-5">
          <div className="h-16 w-16 animate-pulse rounded-2xl bg-slate-800" />
          <div className="mt-4 h-4 w-40 animate-pulse rounded bg-slate-800" />
        </div>
      </div>
    )
  }

  if (!team) {
    return (
      <div className="grid place-items-center py-20 text-center" dir="rtl">
        <Users className="mb-3 h-12 w-12 text-muted-foreground/50" />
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
    ...PROFILE_TABS.filter((t) => !hidden.includes(t.key)),
    ...customTabs.map((t, i) => ({ key: `custom-${i}`, label: t.title })),
  ]

  const isCustomTab = activeProfileTab.startsWith('custom-')
  const customIndex = isCustomTab ? Number(activeProfileTab.replace('custom-', '')) : -1
  const activeCustomTab = isCustomTab ? customTabs[customIndex] : undefined

  return (
    <div className="min-h-screen" dir="rtl" style={{ padding: '26px 18px 42px' }}>
      <style dangerouslySetInnerHTML={{ __html: PROFILE_CSS }} />
      <div style={{ width: '100%', maxWidth: 1320, margin: '0 auto' }}>
        <div className="pg-shell">
          {/* البانر */}
          <div
            style={{
              position: 'relative',
              height: 212,
              overflow: 'hidden',
              background:
                'linear-gradient(120deg,#0e4a63 0%,#0b2b3d 45%,#0a0e13 100%)',
            }}
          >
            {team.bannerUrl ? (
              <img
                src={team.bannerUrl}
                alt=""
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              <>
                <span
                  style={{
                    position: 'absolute',
                    top: 16,
                    insetInlineStart: 18,
                    width: 5,
                    height: 5,
                    borderRadius: '50%',
                    background: 'rgba(255,255,255,.75)',
                  }}
                  aria-hidden="true"
                />
                <span
                  style={{
                    position: 'absolute',
                    top: 30,
                    insetInlineStart: 44,
                    width: 3,
                    height: 3,
                    borderRadius: '50%',
                    background: 'rgba(255,255,255,.55)',
                  }}
                  aria-hidden="true"
                />
                <span
                  style={{
                    position: 'absolute',
                    top: 12,
                    insetInlineStart: 70,
                    width: 4,
                    height: 4,
                    borderRadius: '50%',
                    background: 'rgba(255,255,255,.65)',
                  }}
                  aria-hidden="true"
                />
                <span
                  style={{
                    position: 'absolute',
                    bottom: -18,
                    insetInlineStart: 0,
                    width: '52%',
                    height: 52,
                    borderRadius: '50% 50% 0 0',
                    background: 'rgba(3,10,16,.5)',
                  }}
                  aria-hidden="true"
                />
                <span
                  style={{
                    position: 'absolute',
                    bottom: -24,
                    insetInlineEnd: 0,
                    width: '44%',
                    height: 60,
                    borderRadius: '50% 50% 0 0',
                    background: 'rgba(3,10,16,.42)',
                  }}
                  aria-hidden="true"
                />
              </>
            )}
          </div>

          {/* كارت الملف */}
          <div
            className="pg-card pg-card--btw"
            style={{
              margin: '-107px 22px 0',
              position: 'relative',
              background: 'linear-gradient(180deg,#0b0f14 0%,#232a33 30%,#8e99a6 55%,#e8ecf1 78%,#f7f9fb 100%)',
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
                  background: 'linear-gradient(135deg,#38bdf8,#2563eb)',
                  backgroundImage: team.logoUrl ? `url("${team.logoUrl}")` : undefined,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                  color: '#fff',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 17,
                  fontWeight: 800,
                }}
                dir="ltr"
              >
                {team.logoUrl ? '' : shortLabel(team.name)}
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
                  أنشئ في {formatDate(team.createdAt)} •{' '}
                  <span dir="ltr">@{team.slug}</span>
                </span>
              </span>

              <span style={{ flex: 1, minWidth: 160, marginTop: 12 }}>
                <span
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
                        className="pg-soc"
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
                        {CONTACT_ICONS[link.type] || <Globe className="h-3 w-3" />}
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
                {ratingCount > 0 ? (
                  <>
                    <Stars rating={rating} />
                    <strong style={{ color: '#fff', fontSize: 15 }} dir="ltr">
                      {rating.toFixed(1)}
                    </strong>
                    <span style={{ color: '#8fa0b3', fontSize: 12 }}>
                      · {ratingPercent}% ({formatNumber(ratingCount)} تقييم)
                    </span>
                  </>
                ) : (
                  <span style={{ color: '#8fa0b3', fontSize: 12 }}>لا توجد تقييمات بعد</span>
                )}
              </span>
            </div>

            <div
              className="pg-shine"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 18,
                flexWrap: 'wrap',
                marginTop: 4,
                paddingTop: 12,
                borderTop: '1px solid rgba(148,163,184,.12)',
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
                  style={{
                    color: '#8fa0b3',
                    fontSize: 12,
                    lineHeight: 1.65,
                    overflow: 'hidden',
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                  }}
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
                gap: 20,
                marginTop: 12,
                borderTop: '1px solid rgba(148,163,184,.12)',
                paddingTop: 10,
                overflowX: 'auto',
              }}
            >
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`pg-tab${activeProfileTab === t.key ? ' is-active' : ''}`}
                  onClick={() => setActiveProfileTab(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* محتوى التبويبات */}
          <div style={{ padding: '20px 24px 24px' }}>
            {activeProfileTab === 'overview' && (
              <div className="pg-main-grid">
                <div style={{ minWidth: 0 }}>
                  <SectionTitle text="التعريبات المفضلة" icon="trophy" />
                  {favMods.length > 0 ? (
                    <div className="pg-favgrid">
                      {favMods.map((mod, i) => (
                        <Link key={mod.id} href={`/mod/${mod.slug}`} className="pg-fav">
                          <ModThumb mod={mod} index={i} width={38} height={38} radius={9} />
                          <span style={{ minWidth: 0 }}>
                            <span
                              style={{
                                display: 'block',
                                color: '#e8eef5',
                                fontSize: 12,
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
                                fontSize: 10.5,
                                marginTop: 2,
                              }}
                            >
                              {formatNumber(mod.downloads)} تحميل
                            </span>
                          </span>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <p style={{ color: '#728399', fontSize: 12 }}>لا توجد تعريبات بعد.</p>
                  )}

                  <div style={{ marginTop: 16 }}>
                    <SectionTitle text="أحدث التعريبات" icon="clock" />
                  </div>
                  {recentMods.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                      {recentMods.map((mod, i) => (
                        <Link key={mod.id} href={`/mod/${mod.slug}`} className="pg-recent">
                          <ModThumb mod={mod} index={i} width={92} height={52} radius={8} />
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
                              {mod.game?.platform ? `${mod.game.platform} • ` : ''}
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
                    </div>
                  ) : (
                    <p style={{ color: '#728399', fontSize: 12 }}>لا توجد تعريبات بعد.</p>
                  )}
                </div>

                <div style={{ minWidth: 0 }}>
                  <SectionTitle text="الإنجازات" icon="star" />
                  {achievements.length > 0 ? (
                    achievements.map((a, i) => (
                      <div key={a.id} className="pg-ach">
                        <span
                          style={{
                            width: 34,
                            height: 34,
                            flex: 'none',
                            borderRadius: '50%',
                            background: `${ACH_COLORS[i % ACH_COLORS.length]}26`,
                            border: `1px solid ${ACH_COLORS[i % ACH_COLORS.length]}66`,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke={ACH_COLORS[i % ACH_COLORS.length]}
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d={ACH_PATHS[i % ACH_PATHS.length]} />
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
                    ))
                  ) : (
                    <p style={{ color: '#728399', fontSize: 12 }}>لا توجد إنجازات بعد.</p>
                  )}
                </div>
              </div>
            )}

            {activeProfileTab === 'mods' && (
              <div>
                <div
                  style={{ color: '#e8eef5', fontSize: 13, fontWeight: 800, marginBottom: 10 }}
                >
                  كل تعريبات الفريق
                </div>
                {team.mods.length > 0 ? (
                  <div className="pg-arabgrid">
                    {team.mods.map((mod, i) => (
                      <Link key={mod.id} href={`/mod/${mod.slug}`} className="pg-arab">
                        <span
                          style={{
                            position: 'absolute',
                            inset: 0,
                            background: MOD_GRADIENTS[i % MOD_GRADIENTS.length],
                            backgroundImage: mod.thumbnailUrl
                              ? `url("${mod.thumbnailUrl}")`
                              : undefined,
                            backgroundSize: 'cover',
                            backgroundPosition: 'center',
                          }}
                          aria-hidden="true"
                        />
                        <span className="pg-arab__scrim" aria-hidden="true" />
                        <span className="pg-arab__title">{mod.name}</span>
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p style={{ color: '#728399', fontSize: 12 }}>لا توجد تعريبات بعد.</p>
                )}
              </div>
            )}

            {activeProfileTab === 'achievements' && (
              <div>
                <div
                  style={{ color: '#e8eef5', fontSize: 13, fontWeight: 800, marginBottom: 6 }}
                >
                  إنجازات الفريق
                </div>
                {achievements.length > 0 ? (
                  achievements.map((a, i) => (
                    <div key={a.id} className="pg-ach">
                      <span
                        style={{
                          width: 34,
                          height: 34,
                          flex: 'none',
                          borderRadius: '50%',
                          background: `${ACH_COLORS[i % ACH_COLORS.length]}26`,
                          border: `1px solid ${ACH_COLORS[i % ACH_COLORS.length]}66`,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke={ACH_COLORS[i % ACH_COLORS.length]}
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d={ACH_PATHS[i % ACH_PATHS.length]} />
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
                          {a.achievement?.descriptionAr || formatDate(a.earnedAt)}
                        </span>
                      </span>
                    </div>
                  ))
                ) : (
                  <p style={{ color: '#728399', fontSize: 12 }}>لا توجد إنجازات بعد.</p>
                )}
              </div>
            )}

            {activeProfileTab === 'ranking' && (
              <div>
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
                        {row.percent}%
                      </strong>
                    </Link>
                  ))}
                  {ranked.length === 0 && (
                    <p style={{ color: '#728399', fontSize: 12 }}>لا توجد فرق بعد.</p>
                  )}
                </div>
              </div>
            )}

            {isCustomTab && activeCustomTab && (
              <div>
                <div
                  style={{ color: '#e8eef5', fontSize: 13, fontWeight: 800, marginBottom: 10 }}
                >
                  {activeCustomTab.title}
                </div>
                <div
                  className="prose prose-invert max-w-none space-y-4 text-sm leading-relaxed text-slate-300"
                  style={{ textAlign: 'start' }}
                >
                  <MarkdownRenderer content={activeCustomTab.content} />
                </div>
              </div>
            )}

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                marginTop: 16,
                paddingTop: 12,
                borderTop: '1px solid rgba(148,163,184,.12)',
              }}
            >
              <span style={{ color: '#8fa0b3', fontSize: 11 }}>
                <strong style={{ color: '#e8eef5' }} dir="ltr">
                  GAMES ARABIC
                </strong>{' '}
                © 2026
              </span>
              <span style={{ color: '#728399', fontSize: 11 }}>الشروط • الخصوصية • الدعم</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
