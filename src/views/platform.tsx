// Updated for new API response format
'use client'

import { Package, Search } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { ModCard, ModCardSkeleton } from '@/components/mod-card'
import { PlatformMark } from '@/components/platform-icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useDebounced } from '@/hooks/use-debounced'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { useFetch } from '@/hooks/use-fetch'
import { PLATFORM_LABEL } from '@/lib/constants'
import { getPlatformColor } from '@/lib/constants/platforms'
import type { ModSummary } from '@/lib/types'

/**
 * لمحة قصيرة تحت اسم كل قسم — جملة أو جملتان طبيعيتان، بلا حشو كلمات
 * ولا تعليمات للقارئ، ومختلفة عن بعضها بحسب طبيعة كل جهاز.
 */
const PLATFORM_BLURBS: Record<string, string> = {
  PC: 'ألعاب الحاسب أوسع مكتبة بين الأجهزة، وفيها من التنوّع ما لا تجده في جهاز واحد.',
  PS5: 'الجيل الحالي بدأ يبني مكتبته، والتعريب العربي يرافقه من أول إصدار.',
  PS4: 'مكتبة بلايستيشن 4 ما زالت الأكبر، ومعظم ما نُقل إلى العربية تجده هنا.',
  PS3: 'جيل كامل من الألعاب ما زال كثير منه يستحق اللعب، وبعضه لم يُعرّب إلا حديثاً.',
  PS2: 'أكثر جهاز بيع في التاريخ، وألعابه هي التي كبر معها جيل كامل.',
  PS1: 'هنا بدأت الألعاب ثلاثية الأبعاد، ومن هنا خرجت سلاسل ما زالت تُلعب اليوم.',
  NS: 'نينتندو سويتش ينتقل معك بين البيت والطريق، وألعابه تصلح للعب القصير والطويل.',
  X360: 'الجيل الذي انتشر فيه اللعب الجماعي على الشبكة، وألعابه ما زالت تجمع اللاعبين.',
  ANDROID: 'ألعاب الهاتف أقرب ما يكون لليد، وأغلبها يُلعب في دقائق بين مشوارين.',
}

export function PlatformPage() {
  const params = useParams()
  const rawPlatform = (params.key as string) || 'PC'
  const platform = rawPlatform.toUpperCase()
  useDocumentTitle(PLATFORM_LABEL[platform] ?? platform)

  // Platform view tracking — fire-and-forget
  useEffect(() => {
    if (platform) {
      fetch(`/api/platforms/${encodeURIComponent(platform)}/view`, { method: 'POST' }).catch(
        () => {},
      )
    }
  }, [platform])

  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('downloads')
  const [official, setOfficial] = useState('all')
  const [page, setPage] = useState(1)

  // Deep link: ?official=official|unofficial (e.g. from mod official badge) — client-only read.
  useEffect(() => {
    try {
      const v = new URLSearchParams(window.location.search).get('official')
      if (v === 'official' || v === 'unofficial') setOfficial(v)
    } catch {
      // best-effort: تجاهل قراءة الرابط
    }
  }, [])

  const debouncedSearch = useDebounced(search, 250)

  const url = useMemo(() => {
    const params = new URLSearchParams()
    params.set('platform', platform)
    params.set('sort', sort)
    params.set('page', String(page))
    params.set('limit', '25')
    if (debouncedSearch) params.set('search', debouncedSearch)
    if (official !== 'all') params.set('translationType', official)
    return `/api/mods?${params.toString()}`
  }, [platform, sort, page, debouncedSearch, official])

  const { data, loading } = useFetch<{
    data: ModSummary[]
    pagination: { page: number; limit: number; total: number; totalPages: number }
  }>(url, [url])

  const filterKey = `${platform}:${debouncedSearch}:${sort}:${official}`
  const [lastFilterKey, setLastFilterKey] = useState(filterKey)
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey)
    setPage(1)
  }

  return (
    <div className="mx-auto w-full px-4 py-8 lg:px-6" dir="rtl">
      {/* رأس القسم والفلاتر في شريط واحد */}
      <section className="mb-6 overflow-hidden rounded-2xl border border-border/60 bg-card/40">
        <div className="flex items-start gap-3 p-4 sm:p-5">
          <span
            className="mt-0.5 grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border/60"
            style={{ backgroundColor: `${getPlatformColor(platform)}1a` }}
          >
            <PlatformMark platform={platform} size={22} color={getPlatformColor(platform)} />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              {PLATFORM_LABEL[platform] ?? platform}
            </h1>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {PLATFORM_BLURBS[platform] ?? ''}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2 border-t border-border/60 p-3 sm:flex-row sm:items-center sm:p-4">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث عن التعريبات…"
              aria-label="ابحث عن التعريبات"
              className="h-10 border-border/60 bg-background/60 pr-10"
            />
          </div>

          <div className="flex gap-2">
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger
                className="h-10 w-full border-border/60 bg-background/60 sm:w-[160px]"
                aria-label="ترتيب"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="downloads">الأكثر تحميلاً</SelectItem>
                <SelectItem value="endorsements">الأكثر تأييداً</SelectItem>
                <SelectItem value="newest">الأحدث</SelectItem>
                <SelectItem value="updated">المحدّثة حديثاً</SelectItem>
                <SelectItem value="views">الأكثر مشاهدة</SelectItem>
              </SelectContent>
            </Select>

            <Select value={official} onValueChange={setOfficial}>
              <SelectTrigger
                className="h-10 w-full border-border/60 bg-background/60 sm:w-[160px]"
                aria-label="رسمي / غير رسمي"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">الكل</SelectItem>
                <SelectItem value="official">تعريب رسمي</SelectItem>
                <SelectItem value="unofficial">تعريب غير رسمي</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </section>

      {/* الشبكة */}
      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:gap-5 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <ModCardSkeleton key={i} />
          ))}
        </div>
      ) : (data?.data?.length ?? 0) === 0 ? (
        <div className="grid place-items-center py-20 text-center">
          <Package className="mb-3 h-12 w-12 text-muted-foreground/50" />
          <h3 className="text-lg font-semibold">لا توجد تعريبات</h3>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:gap-5 sm:grid-cols-3 lg:grid-cols-5">
            {data?.data?.map((m) => (
              <ModCard key={m.id} mod={m} variant="tall" />
            ))}
          </div>
          {data && data.pagination.totalPages > 1 && (
            <div className="mt-8 flex items-center justify-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px]"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                السابق
              </Button>
              <span className="text-sm text-muted-foreground" aria-live="polite">
                صفحة {page} من {data.pagination.totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px]"
                disabled={page >= data.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
              >
                التالي
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
