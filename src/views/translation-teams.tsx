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

const PAGE_SIZE = 10

/** شريط التقييم: المسافة تعبئة بنسبة الدرجة من ٥، والدرجة بجانبها. */
function RatingBar({ value }: { value: number }) {
  const pct = Math.max(0, Math.min(100, (value / 5) * 100))
  return (
    <div className="flex items-center gap-2" dir="ltr">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-8 text-xs font-semibold tabular-nums text-foreground">
        {value > 0 ? value.toFixed(1) : '—'}
      </span>
    </div>
  )
}

/** غلاف تعريب واحد — لو تعذّر تحميل الصورة يظهر مربّع محايد بدل أيقونة مكسورة. */
function CoverThumb({ src }: { src: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return <span className="h-9 w-16 rounded bg-muted" />
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-9 w-16 rounded object-cover"
    />
  )
}

function TeamRow({ team, rank }: { team: TeamData; rank: number }) {
  const initials = team.name.trim().slice(0, 2)
  return (
    <div className="border-border/60 border-b px-3 py-3 last:border-0">
      <div className="flex items-center gap-3">
        <span className="w-6 shrink-0 text-xs tabular-nums text-muted-foreground">
          {String(rank).padStart(2, '0')}
        </span>
        {team.logoUrl ? (
          <img src={team.logoUrl} alt="" loading="lazy" className="h-7 w-7 shrink-0 rounded-md object-cover" />
        ) : (
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-muted font-bold text-[10px] text-muted-foreground">
            {initials}
          </span>
        )}
        <Link
          href={`/teams/${team.slug}`}
          className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground transition-colors hover:text-primary"
        >
          {team.name}
        </Link>
        <div className="w-28 shrink-0">
          <RatingBar value={team.rating} />
        </div>
        <span className="w-10 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
          {formatNumber(team.reviews)}
        </span>
        <span className="w-12 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
          {formatNumber(team.modCount)}
        </span>
      </div>
      {team.covers.length > 0 && (
        <div className="mt-2 flex gap-1.5 ps-9">
          {team.covers.map((cover) => (
            <CoverThumb key={cover} src={cover} />
          ))}
        </div>
      )}
    </div>
  )
}

function TeamPanel({
  title,
  subtitle,
  teams,
  emptyText,
  icon: Icon,
}: {
  title: string
  subtitle: string
  teams: TeamData[]
  emptyText: string
  icon: typeof Shield
}) {
  const [shown, setShown] = useState(PAGE_SIZE)
  const visible = teams.slice(0, shown)

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="border-border border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-primary" />
          <h2 className="text-base font-bold text-foreground">{title}</h2>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
            {formatNumber(teams.length)}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
      </div>

      <div className="flex items-center gap-3 border-border/60 border-b bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
        <span className="w-6 shrink-0">#</span>
        <span className="flex-1">الفريق</span>
        <span className="w-28 shrink-0 whitespace-nowrap">التقييم</span>
        <span className="w-10 shrink-0 text-center whitespace-nowrap">مراجعات</span>
        <span className="w-12 shrink-0 text-center whitespace-nowrap">تعريبات</span>
      </div>

      {visible.length === 0 ? (
        <div className="grid place-items-center px-4 py-10 text-center">
          <Users className="mb-2 h-8 w-8 text-muted-foreground/40" />
          <p className="text-sm text-muted-foreground">{emptyText}</p>
        </div>
      ) : (
        <div>
          {visible.map((team, index) => (
            <TeamRow key={team.id} team={team} rank={index + 1} />
          ))}
        </div>
      )}

      {teams.length > shown && (
        <div className="border-border border-t px-4 py-3 text-center">
          <button
            type="button"
            onClick={() => setShown((value) => value + PAGE_SIZE)}
            className="rounded-lg border border-border px-4 py-1.5 text-sm font-medium text-foreground transition-colors hover:border-primary/50 hover:text-primary"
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
  const mobileData = teams.map(({ id, slug, name, description, logoUrl, bannerUrl, isFeatured, isOfficial, modCount }) => ({
    id,
    slug,
    name,
    description,
    logoUrl,
    bannerUrl,
    isFeatured,
    isOfficial,
    modCount,
  }))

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
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-muted" />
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
                  <div className="font-bold text-2xl tabular-nums">{formatNumber(totals.official)}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">استوديو رسمي</div>
                </div>
                <div className="rounded-xl border border-border bg-card px-4 py-3">
                  <div className="font-bold text-2xl tabular-nums">{formatNumber(totals.community)}</div>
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

              {kind !== 'official' && (
                <div className={kind === 'all' ? 'grid gap-5 lg:grid-cols-2' : ''}>
                  {kind === 'all' ? (
                    <>
                      <TeamPanel
                        key={`official-${query}`}
                        title="الاستوديوهات الرسمية"
                        subtitle="شركات واستوديوهات توطين معتمدة تعمل رسميًا على تعريب الألعاب."
                        teams={official}
                        emptyText="لا يوجد استوديو رسمي مطابق"
                        icon={Shield}
                      />
                      <TeamPanel
                        key={`community-${query}`}
                        title="فرق المجتمع"
                        subtitle="فرق ومترجمون مستقلون يقدمون تعريباتهم للعبة تلو الأخرى."
                        teams={community}
                        emptyText="لا يوجد فريق مطابق"
                        icon={Users}
                      />
                    </>
                  ) : (
                    <TeamPanel
                      key={`community-${query}`}
                      title="فرق المجتمع"
                      subtitle="فرق ومترجمون مستقلون يقدمون تعريباتهم للعبة تلو الأخرى."
                      teams={community}
                      emptyText="لا يوجد فريق مطابق"
                      icon={Users}
                    />
                  )}
                </div>
              )}

              {kind === 'official' && (
                <TeamPanel
                  key={`official-${query}`}
                  title="الاستوديوهات الرسمية"
                  subtitle="شركات واستوديوهات توطين معتمدة تعمل رسميًا على تعريب الألعاب."
                  teams={official}
                  emptyText="لا يوجد استوديو رسمي مطابق"
                  icon={Shield}
                />
              )}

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
