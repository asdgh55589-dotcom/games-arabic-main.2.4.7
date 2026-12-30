'use client'

import { Search, Shield, Users } from 'lucide-react'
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
  reviews: number
  downloads: number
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
      className="h-24 w-[168px] rounded-lg object-cover"
    />
  )
}

function TeamCard({ team, rank }: { team: TeamData; rank: number }) {
  const [failed, setFailed] = useState<string[]>([])
  const covers = team.covers.filter((cover) => !failed.includes(cover))
  const initials = team.name.trim().slice(0, 2)

  return (
    <article className="rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/40">
      <div className="flex items-start gap-3">
        <span className="w-6 shrink-0 pt-1.5 text-xs tabular-nums text-muted-foreground">
          {String(rank).padStart(2, '0')}
        </span>
        {team.logoUrl ? (
          <img
            src={team.logoUrl}
            alt=""
            loading="lazy"
            className="h-12 w-12 shrink-0 rounded-lg object-cover"
          />
        ) : (
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-muted font-bold text-xs text-muted-foreground">
            {initials}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Link
              href={`/teams/${team.slug}`}
              className="truncate font-bold text-base text-foreground transition-colors hover:text-primary"
            >
              {team.name}
            </Link>
            {team.isOfficial && <Shield className="h-3.5 w-3.5 shrink-0 text-primary" />}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs">
            <span className="flex items-center gap-1.5">
              <span className="font-semibold text-foreground tabular-nums">
                {team.rating > 0 ? team.rating.toFixed(1) : '—'}
              </span>
              <span className="text-[11px]">تقييم</span>
            </span>
            <span>
              <span className="font-semibold text-foreground tabular-nums">
                {formatNumber(team.reviews)}
              </span>{' '}
              مراجعة
            </span>
            <span>
              <span className="font-semibold text-foreground tabular-nums">
                {formatNumber(team.modCount)}
              </span>{' '}
              تعريب
            </span>
          </div>
        </div>
        <div className="hidden shrink-0 pt-2 sm:block" dir="ltr">
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${Math.max(0, Math.min(100, (team.rating / 5) * 100))}%` }}
            />
          </div>
        </div>
      </div>

      {covers.length > 0 && (
        <div className="mt-3 flex gap-2 ps-9">
          {covers.slice(0, 3).map((cover) => (
            <CoverImage
              key={cover}
              src={cover}
              onFail={() => setFailed((list) => [...list, cover])}
            />
          ))}
        </div>
      )}
    </article>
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
        <Icon className="h-4 w-4 text-primary" />
        <h2 className="font-bold text-base text-foreground">{title}</h2>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
          {formatNumber(teams.length)}
        </span>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">{subtitle}</p>

      <div className="space-y-3">
        {visible.map((team, index) => (
          <TeamCard key={team.id} team={team} rank={index + 1} />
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
  useDocumentTitle('فرق التعريب')
  const { data, loading } = useFetch<TeamsResponse>('/api/teams')
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<'all' | 'official' | 'community'>('all')

  const teams = useMemo(() => data?.data ?? [], [data])

  const totals = useMemo(
    () => ({
      teams: teams.length,
      official: teams.filter((team) => team.isOfficial).length,
      community: teams.filter((team) => !team.isOfficial).length,
      translations: teams.reduce((sum, team) => sum + team.modCount, 0),
      reviews: teams.reduce((sum, team) => sum + team.reviews, 0),
      downloads: teams.reduce((sum, team) => sum + team.downloads, 0),
    }),
    [teams],
  )

  const filtered = useMemo(() => {
    const q = query.trim()
    return teams.filter((team) => {
      if (q && !team.name.includes(q)) return false
      if (kind === 'official') return team.isOfficial
      if (kind === 'community') return !team.isOfficial
      return true
    })
  }, [teams, query, kind])

  const official = filtered.filter((team) => team.isOfficial)
  const community = filtered.filter((team) => !team.isOfficial)
  const showOfficial = kind !== 'community' && official.length > 0
  const showCommunity = kind !== 'official' && community.length > 0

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

  const filters: { key: 'all' | 'official' | 'community'; label: string; count: number }[] = [
    { key: 'all', label: 'الكل', count: totals.teams },
    { key: 'official', label: 'استوديوهات رسمية', count: totals.official },
    { key: 'community', label: 'فرق المجتمع', count: totals.community },
  ]

  return (
    <>
      <div className="hidden lg:block">
        <div className="mx-auto max-w-[1200px] px-4 py-8 lg:px-6" dir="rtl">
          <header className="mb-6">
            <h1 className="font-bold text-3xl tracking-tight">فرق التعريب</h1>
            <p className="mt-2 max-w-2xl text-muted-foreground text-sm leading-7">
              كل من عرّب لعبة على Games Arabic في مكان واحد: الاستوديوهات الرسمية وفرق المجتمع، مع
              تقييم كل فريق وعدد تعريباته وأغلفة أعماله.
            </p>
          </header>

          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-32 animate-pulse rounded-xl bg-muted" />
              ))}
            </div>
          ) : (
            <>
              <div className="mb-5 grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-border bg-card px-4 py-3">
                  <div className="font-bold text-2xl tabular-nums">{formatNumber(totals.teams)}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">جهة تعريب</div>
                </div>
                <div className="rounded-xl border border-border bg-card px-4 py-3">
                  <div className="font-bold text-2xl tabular-nums">
                    {formatNumber(totals.official)}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">استوديو رسمي</div>
                </div>
                <div className="rounded-xl border border-border bg-card px-4 py-3">
                  <div className="font-bold text-2xl tabular-nums">
                    {formatNumber(totals.community)}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">فريق مجتمع</div>
                </div>
              </div>

              <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  {filters.map((filter) => (
                    <button
                      key={filter.key}
                      type="button"
                      onClick={() => setKind(filter.key)}
                      className={`rounded-full px-3 py-1.5 text-sm transition-colors ${
                        kind === filter.key
                          ? 'bg-foreground text-background'
                          : 'border border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {filter.label}
                      <span className="ms-1.5 text-[11px] tabular-nums opacity-70">
                        {formatNumber(filter.count)}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="relative w-full max-w-xs">
                  <Search className="pointer-events-none absolute inset-y-0 end-3 my-auto h-4 w-4 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="ابحث عن فريق"
                    className="w-full rounded-full border border-border bg-card px-4 py-2 pe-9 text-sm outline-none focus:border-primary/60"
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
                  <div className="grid place-items-center rounded-xl border border-border bg-card px-4 py-14 text-center">
                    <Users className="mb-2 h-8 w-8 text-muted-foreground/40" />
                    <p className="text-sm text-muted-foreground">لا توجد جهة مطابقة</p>
                  </div>
                )}
              </div>

              <div className="mt-6 grid grid-cols-3 gap-3 rounded-xl border border-border bg-card px-4 py-4">
                <div className="text-center">
                  <div className="font-bold text-xl tabular-nums">
                    {formatNumber(totals.translations)}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">تعريب منشور</div>
                </div>
                <div className="text-center">
                  <div className="font-bold text-xl tabular-nums">{formatNumber(totals.reviews)}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">تقييم من الزوار</div>
                </div>
                <div className="text-center">
                  <div className="font-bold text-xl tabular-nums">
                    {formatNumber(totals.downloads)}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">تحميل</div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      <TeamsMobile data={mobileData} loading={loading} />
    </>
  )
}
