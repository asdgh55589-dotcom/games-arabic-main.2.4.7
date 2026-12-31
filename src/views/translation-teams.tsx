'use client'

import { Languages, Search, Shield, Star, Users } from 'lucide-react'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useFetch } from '@/hooks/use-fetch'
import { formatNumber } from '@/lib/format'
import { TeamsMobile } from './teams-mobile'

interface TeamData {
  id: string
  slug: string
  name: string
  description: string
  logoUrl: string
  bannerUrl: string
  isFeatured: boolean
  isOfficial: boolean
  modCount: number
  rating: number
  percent: number
  reviews: number
  downloads: number
  likes: number
  covers: string[]
}

interface TeamsResponse {
  data: TeamData[]
}

const PAGE_SIZE = 6

/**
 * صورة تعريب واحد بحجمها الطبيعي. لا نعرض مربّعًا فارغًا: الصورة التي تفشل
 * في التحميل تُسقط نفسها، ولو سقطت كلها يختفي شريط الأغلفة بالكامل.
 */
function CoverImage({ src, onFail }: { src: string; onFail: () => void }) {
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={onFail}
      className="aspect-video w-full rounded-md object-cover shadow-[0_2px_12px_rgba(0,0,0,0.65)] ring-1 ring-white/10 transition duration-500 hover:brightness-110"
    />
  )
}

function Stars({ value, size = 12 }: { value: number; size?: number }) {
  return (
    <span className="flex items-center gap-0.5" dir="ltr">
      {[0, 1, 2, 3, 4].map((index) => {
        const fill = Math.max(0, Math.min(1, value - index))
        return (
          <span
            key={index}
            className="relative inline-block shrink-0"
            style={{ width: size, height: size }}
          >
            <Star
              className="absolute inset-0 text-white/20"
              style={{ width: size, height: size }}
              strokeWidth={1.5}
            />
            <span
              className="absolute inset-y-0 start-0 overflow-hidden"
              style={{ width: `${fill * 100}%` }}
            >
              <Star
                className="text-amber-400"
                style={{ width: size, height: size }}
                strokeWidth={0}
                fill="currentColor"
              />
            </span>
          </span>
        )
      })}
    </span>
  )
}

function StatCell({
  icon: Icon,
  value,
  label,
  href,
}: {
  icon: typeof Languages
  value: string
  label: string
  href?: string
}) {
  const body = (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0 text-white" strokeWidth={1.75} />
      <span className="flex items-baseline gap-1 leading-none">
        <span className="font-semibold text-[12px] text-white tabular-nums">{value}</span>
        <span className="whitespace-nowrap text-[10px] text-white/65 transition-colors group-hover/stat:text-white">
          {label}
        </span>
      </span>
    </>
  )

  if (href) {
    return (
      <Link
        href={href}
        className="group/stat flex items-center gap-1.5 rounded-full px-1 py-0.5 transition-opacity hover:opacity-75"
      >
        {body}
      </Link>
    )
  }

  return <span className="flex items-center gap-1.5">{body}</span>
}

function StatDivider() {
  return <span className="h-7 w-px shrink-0 bg-white/10" />
}

function TeamCard({ team, rank, delay = 0 }: { team: TeamData; rank: number; delay?: number }) {
  const [failed, setFailed] = useState<string[]>([])
  const covers = team.covers.filter((cover) => !failed.includes(cover))
  const initials = team.name.trim().slice(0, 2)
  // النجوم بمنزلة عشرية واحدة، والنسبة تُحسب من المتوسط قبل التقريب
  // (4.4666 ← ★4.5 · 89%) كما في قاعدة تقييم الفريق.
  const score = team.rating > 0 ? Math.round(team.rating * 10) / 10 : 0
  const percent = team.percent ?? Math.round((team.rating / 5) * 100)

  return (
    <div className="ga-in" style={{ animationDelay: `${delay}ms` }}>
      <div
        className="ga-glossbar rounded-full border border-white/10 px-4 py-1.5 transition-all duration-300 hover:-translate-y-0.5 hover:border-white/30"
        style={{
          background:
            'linear-gradient(90deg, #04050a 0%, #1a1e26 50%, #04050a 100%)',
        }}
      >
        <div className="flex items-center gap-3">
          <span className="w-5 shrink-0 text-[11px] text-white/40 tabular-nums">
          {String(rank).padStart(2, '0')}
        </span>
        {team.logoUrl ? (
          <img
            src={team.logoUrl}
            alt=""
            loading="lazy"
            className="h-7 w-7 shrink-0 rounded-full object-cover"
          />
        ) : (
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/10 font-bold text-[9px] text-white/70">
            {initials}
          </span>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Link
            href={`/teams/${team.slug}`}
            className="truncate font-bold text-sm text-white transition-colors hover:text-white/70"
          >
            {team.name}
          </Link>
          {team.isOfficial && <Shield className="h-3 w-3 shrink-0 text-white" />}
        </div>
        <div
          className="flex shrink-0 items-center gap-2.5"
          style={{ fontFamily: 'var(--font-plex-arabic)' }}
        >
          <StatCell
            icon={Languages}
            value={formatNumber(team.modCount)}
            label="تعريبات"
            href={`/teams/${team.slug}?tab=mods`}
          />
          <StatDivider />
          {team.reviews > 0 ? (
            <span className="flex items-center gap-1.5" dir="ltr">
              <Stars value={team.rating} />
              <span className="font-semibold text-[12px] text-white tabular-nums">
                {score.toFixed(1)}
              </span>
              <span className="text-[11px] text-white/30">·</span>
              <span className="font-semibold text-[12px] text-white/80 tabular-nums">
                {percent}%
              </span>
              <span className="text-[10px] text-white/45" dir="ltr">
                ({formatNumber(team.reviews)} تقييم)
              </span>
            </span>
          ) : (
            <span className="text-[11px] text-white/45">لا توجد تقييمات بعد</span>
          )}
        </div>
      </div>
    </div>

    {covers.length > 0 && (
      <div className="mt-2 grid grid-cols-3 gap-2">
        {covers.slice(0, 3).map((cover) => (
          <CoverImage key={cover} src={cover} onFail={() => setFailed((list) => [...list, cover])} />
        ))}
      </div>
    )}
    </div>
  )
}

function TeamSection({
  title,
  subtitle,
  teams,
  icon: Icon,
}: {
  title: string
  subtitle: string
  teams: TeamData[]
  icon: typeof Shield
}) {
  const [shown, setShown] = useState(PAGE_SIZE)
  const visible = teams.slice(0, shown)

  return (
    <section>
      <div className="mb-3 flex items-center gap-2">
        <Icon className="h-4 w-4 text-white" />
        <h2 className="ga-gloss font-bold text-base">{title}</h2>
        <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] tabular-nums text-white/60">
          {formatNumber(teams.length)}
        </span>
      </div>
      <p className="mb-3 text-white/45 text-xs">{subtitle}</p>

      <div className="grid gap-x-6 gap-y-6 xl:grid-cols-2">
        {visible.map((team, index) => (
          <TeamCard key={team.id} team={team} rank={index + 1} delay={index * 45} />
        ))}
      </div>

      {teams.length > shown && (
        <div className="mt-3 text-center">
          <button
            type="button"
            onClick={() => setShown((value) => value + PAGE_SIZE)}
            className="rounded-lg border border-border px-4 py-1.5 font-medium text-foreground text-sm transition-colors hover:border-primary/50 hover:text-primary"
          >
            عرض المزيد
          </button>
        </div>
      )}
    </section>
  )
}

export function TranslationTeamsPage() {
  useDocumentTitle('الفرق المعربين واستوديوهات')
  const { data, loading } = useFetch<TeamsResponse>('/api/teams')
  const [query, setQuery] = useState('')

  const teams = useMemo(() => data?.data ?? [], [data])

  const filtered = useMemo(() => {
    const q = query.trim()
    return q ? teams.filter((team) => team.name.includes(q)) : teams
  }, [teams, query])

  const official = filtered.filter((team) => team.isOfficial)
  const community = filtered.filter((team) => !team.isOfficial)
  const showOfficial = official.length > 0
  const showCommunity = community.length > 0

  const mobileData = teams.map(
    ({ id, slug, name, description, logoUrl, bannerUrl, isFeatured, isOfficial, modCount }) => ({
      id,
      slug,
      name,
      description,
      logoUrl,
      bannerUrl,
      isFeatured,
      isOfficial,
      modCount,
    }),
  )

  return (
    <>
      <style>{`
        @keyframes gaFadeUp {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: none; }
        }
        .ga-in { animation: gaFadeUp 0.5s cubic-bezier(0.22, 0.61, 0.36, 1) both; }
        .ga-gloss {
          background-image: linear-gradient(180deg, #ffffff 0%, #ffffff 42%, #a9adb5 100%);
          -webkit-background-clip: text;
          background-clip: text;
          color: transparent;
        }
        .ga-glossbar { box-shadow: inset 0 1px 0 rgba(255,255,255,0.07); }
        .ga-glossbar:hover { box-shadow: inset 0 1px 0 rgba(255,255,255,0.12), 0 6px 18px rgba(0,0,0,0.55); }
        @media (prefers-reduced-motion: reduce) {
          .ga-in { animation: none; }
        }
      `}</style>
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          backgroundImage: "url('/teams-bg.webp')",
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        }}
      />
      <div className="relative z-10 hidden lg:block">
        <div className="mx-auto w-full max-w-[1800px] px-4 py-8 lg:px-8" dir="rtl">
          <header className="ga-in mb-6">
            <h1 className="ga-gloss font-bold text-3xl tracking-tight">
              الفرق المعربين واستوديوهات
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-white/50 leading-7">
              مكان واحد لأرشفة التعريبات، ومتابعة تحديثاتها أولًا بأول، وتنظيمها للاعب العربي.
            </p>
          </header>

          {loading ? (
            <div className="space-y-7">
              <div className="flex justify-end">
                <div className="h-9 w-full max-w-sm animate-pulse rounded-full bg-white/[0.06]" />
              </div>
              {[0, 1].map((section) => (
                <div key={section}>
                  <div className="mb-3 flex items-center gap-2">
                    <div className="h-4 w-4 animate-pulse rounded bg-white/10" />
                    <div className="h-4 w-36 animate-pulse rounded bg-white/10" />
                    <div className="h-4 w-8 animate-pulse rounded-full bg-white/[0.07]" />
                  </div>
                  <div className="mb-4 h-3 w-72 animate-pulse rounded bg-white/[0.05]" />
                  <div className="grid gap-x-6 gap-y-6 xl:grid-cols-2">
                    {[0, 1, 2, 3].map((card) => (
                      <div key={card}>
                        <div className="flex h-[42px] animate-pulse items-center gap-3 rounded-full bg-white/[0.06] px-4">
                          <div className="h-3 w-4 rounded bg-white/10" />
                          <div className="h-7 w-7 rounded-full bg-white/10" />
                          <div className="h-3 w-32 rounded bg-white/10" />
                          <div className="ms-auto h-3 w-24 rounded bg-white/10" />
                        </div>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          {[0, 1, 2].map((cover) => (
                            <div
                              key={cover}
                              className="aspect-video animate-pulse rounded-md bg-white/[0.05]"
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="ga-in mb-5 flex flex-wrap items-center justify-end gap-3">
                <div className="relative w-full max-w-sm">
                  <Search className="pointer-events-none absolute inset-y-0 end-3 my-auto h-4 w-4 text-white/40" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="ابحث عن فريق"
                    className="w-full rounded-full border border-white/10 bg-[#07080a] px-4 py-2 pe-9 text-sm outline-none transition-colors placeholder:text-white/35 focus:border-white/40"
                  />
                </div>
              </div>

              <div className="space-y-6">
                {showOfficial && (
                  <TeamSection
                    key={`official-${query}`}
                    title="الاستوديوهات الرسمية"
                    subtitle="شركات واستوديوهات توطين معتمدة تعمل رسميًا على تعريب الألعاب."
                    teams={official}
                    icon={Shield}
                  />
                )}
                {showCommunity && (
                  <TeamSection
                    key={`community-${query}`}
                    title="فرق المجتمع"
                    subtitle="فرق ومترجمون مستقلون يقدمون تعريباتهم للعبة تلو الأخرى."
                    teams={community}
                    icon={Users}
                  />
                )}
                {!showOfficial && !showCommunity && (
                  <div className="flex flex-col items-center justify-center gap-3 px-4 py-24 text-center">
                    <Users className="h-7 w-7 text-white" aria-hidden />
                    <p className="text-sm text-white/50">
                      لا توجد فريق بهذا الاسم، تأكد من كتابة الاسم بشكل صحيح
                    </p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="relative z-10">
        <TeamsMobile data={mobileData} loading={loading} />
      </div>
    </>
  )
}
