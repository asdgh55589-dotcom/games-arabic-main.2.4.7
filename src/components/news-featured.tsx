'use client'

import { ArrowUpLeft, Newspaper } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { timeAgo } from '@/lib/format'

/**
 * أخبار الصفحة الرئيسية بتركيب تحريري: خبر رئيسي كبير بصورة حقيقية،
 * وخبرين ثانويين أفقيين، وباقي الأخبار صفوف فهرس بخطوط فاصلة — أحجام
 * متنوعة لا شبكة بطاقات متماثلة. تتبّع المشاهدة والنقر كما كان.
 */

interface NewsItem {
  id: string
  slug: string
  title: string
  summary: string
  imageUrl: string
  linkUrl: string | null
  category: string
  publishAt: string
}

export function NewsFeatured() {
  const [news, setNews] = useState<NewsItem[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [viewedIds, setViewedIds] = useState<Set<string>>(new Set())
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map())

  const load = useCallback(() => {
    setLoading(true)
    setFailed(false)
    fetch('/api/news?type=featured&limit=6')
      .then((r) => {
        if (!r.ok) throw new Error(`news ${r.status}`)
        return r.json()
      })
      .then((d) => {
        const list = d.data?.news ?? d.data ?? []
        if (Array.isArray(list)) setNews(list)
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (news.length === 0) return
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const newsId = entry.target.getAttribute('data-news-id')
            if (newsId && !viewedIds.has(newsId)) {
              setViewedIds((prev) => {
                if (prev.has(newsId)) return prev
                const next = new Set(prev)
                next.add(newsId)
                return next
              })
              fetch(`/api/news/${newsId}/view`, { method: 'POST' }).catch(() => {})
              observer.unobserve(entry.target)
            }
          }
        })
      },
      { threshold: 0.5 },
    )
    itemRefs.current.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [news, viewedIds])

  const trackClick = (id: string) => {
    fetch(`/api/news/${id}/click`, { method: 'POST' }).catch(() => {})
  }

  const setRef = (id: string) => (el: HTMLElement | null) => {
    if (el) itemRefs.current.set(id, el)
    else itemRefs.current.delete(id)
  }

  if (loading) {
    return (
      <section aria-label="آخر الأخبار" aria-busy="true">
        <NewsHeading count={undefined} />
        <div className="grid grid-cols-12 gap-6">
          <div className="col-span-12 lg:col-span-7">
            <div
              aria-hidden="true"
              className="aspect-[16/10] animate-pulse rounded-md bg-secondary"
            />
            <div aria-hidden="true" className="mt-4 h-7 w-3/4 animate-pulse rounded bg-secondary" />
            <div aria-hidden="true" className="mt-2 h-4 w-1/2 animate-pulse rounded bg-secondary" />
          </div>
          <div className="col-span-12 space-y-4 lg:col-span-5">
            {[0, 1, 2].map((i) => (
              <div key={i} aria-hidden="true" className="flex gap-4">
                <div className="h-24 w-36 shrink-0 animate-pulse rounded-md bg-secondary" />
                <div className="flex-1 space-y-2 pt-1">
                  <div className="h-4 w-full animate-pulse rounded bg-secondary" />
                  <div className="h-4 w-2/3 animate-pulse rounded bg-secondary" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    )
  }

  if (failed && news.length === 0) {
    return (
      <section aria-label="آخر الأخبار">
        <NewsHeading count={undefined} />
        <div role="alert" className="flex flex-wrap items-center gap-3 py-4">
          <p className="text-sm font-semibold text-muted-foreground">تعذر تحميل آخر الأخبار</p>
          <Button
            variant="outline"
            size="sm"
            onClick={load}
            className="min-h-[44px] rounded-md font-bold"
          >
            إعادة المحاولة
          </Button>
        </div>
      </section>
    )
  }

  if (news.length === 0) return null

  const [lead, ...rest] = news
  const secondary = rest.slice(0, 2)
  const indexRows = rest.slice(2)

  return (
    <section aria-label="آخر الأخبار">
      <NewsHeading count={news.length} />
      <div className="grid grid-cols-12 gap-x-6 gap-y-8">
        {/* الخبر الرئيسي */}
        <article className="col-span-12 lg:col-span-7">
          <Link
            ref={setRef(lead.id) as never}
            data-news-id={lead.id}
            href={lead.linkUrl || '/'}
            target={lead.linkUrl ? '_blank' : undefined}
            onClick={() => trackClick(lead.id)}
            className="group block"
          >
            {lead.imageUrl ? (
              <span className="relative block aspect-[16/10] overflow-hidden rounded-md bg-muted">
                <Image
                  src={lead.imageUrl}
                  alt={lead.title}
                  fill
                  sizes="(max-width: 1024px) 100vw, 840px"
                  quality={85}
                  loading="lazy"
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  onError={fallbackToHero}
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/45 to-transparent"
                />
                <span className="absolute bottom-3 start-3 inline-flex items-center gap-1 rounded-md bg-black/60 px-2 py-1 text-xs font-bold text-white backdrop-blur-sm">
                  {lead.category}
                </span>
              </span>
            ) : null}
            <span className="mt-4 flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <span className="font-bold text-primary">{lead.category}</span>
              <span aria-hidden="true">·</span>
              <time>{timeAgo(lead.publishAt)}</time>
            </span>
            <h3 className="mt-2 text-2xl font-extrabold leading-[1.4] text-foreground transition-colors group-hover:text-primary lg:text-[32px]">
              {lead.title}
            </h3>
            {lead.summary ? (
              <p className="mt-2 line-clamp-3 max-w-[65ch] text-sm leading-[1.8] text-muted-foreground">
                {lead.summary}
              </p>
            ) : null}
          </Link>
        </article>

        {/* الأخبار الثانوية + صفوف الفهرس */}
        <div className="col-span-12 lg:col-span-5">
          <div className="space-y-5">
            {secondary.map((item) => (
              <article key={item.id}>
                <Link
                  ref={setRef(item.id) as never}
                  data-news-id={item.id}
                  href={item.linkUrl || '/'}
                  target={item.linkUrl ? '_blank' : undefined}
                  onClick={() => trackClick(item.id)}
                  className="group flex gap-4"
                >
                  {item.imageUrl ? (
                    <span className="relative block aspect-[4/3] w-32 shrink-0 overflow-hidden rounded-md bg-muted sm:w-44">
                      <Image
                        src={item.imageUrl}
                        alt={item.title}
                        fill
                        sizes="176px"
                        quality={75}
                        loading="lazy"
                        className="object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                        onError={fallbackToHero}
                      />
                    </span>
                  ) : null}
                  <span className="min-w-0">
                    <span className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                      <span className="font-bold text-primary">{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <time>{timeAgo(item.publishAt)}</time>
                    </span>
                    <span className="mt-1.5 line-clamp-3 block text-base font-extrabold leading-[1.5] text-foreground transition-colors group-hover:text-primary">
                      {item.title}
                    </span>
                    {item.summary ? (
                      <span className="mt-1 line-clamp-2 block text-xs leading-[1.7] text-muted-foreground">
                        {item.summary}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </article>
            ))}
          </div>

          {indexRows.length > 0 ? (
            <ol className="mt-6 divide-y divide-border border-y border-border">
              {indexRows.map((item) => (
                <li key={item.id}>
                  <Link
                    ref={setRef(item.id) as never}
                    data-news-id={item.id}
                    href={item.linkUrl || '/'}
                    target={item.linkUrl ? '_blank' : undefined}
                    onClick={() => trackClick(item.id)}
                    className="group flex min-h-[44px] items-center gap-3 py-3"
                  >
                    {item.imageUrl ? (
                      <span className="relative block h-12 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
                        <Image
                          src={item.imageUrl}
                          alt=""
                          fill
                          sizes="64px"
                          quality={50}
                          loading="lazy"
                          className="object-cover"
                          onError={fallbackToHero}
                        />
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 block text-sm font-bold leading-[1.5] text-foreground transition-colors group-hover:text-primary">
                        {item.title}
                      </span>
                      <span className="mt-0.5 block text-xs font-semibold text-muted-foreground">
                        {item.category} · {timeAgo(item.publishAt)}
                      </span>
                    </span>
                    <ArrowUpLeft
                      className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:-translate-x-0.5 group-hover:-translate-y-0.5"
                      aria-hidden="true"
                    />
                  </Link>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </div>
    </section>
  )
}

function NewsHeading({ count }: { count: number | undefined }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-t-2 border-foreground/70 pt-4">
      <h2 className="flex items-center gap-2 text-2xl font-extrabold leading-[1.3] text-foreground lg:text-[28px]">
        <Newspaper className="h-6 w-6 text-primary" aria-hidden="true" />
        آخر الأخبار
        {typeof count === 'number' ? (
          <span className="text-sm font-semibold tabular-nums text-muted-foreground">{count}</span>
        ) : null}
      </h2>
      <p className="text-sm font-semibold text-muted-foreground">جديد التعريبات وإعلانات الفرق</p>
    </div>
  )
}

function fallbackToHero(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget as HTMLImageElement & { dataset: DOMStringMap }
  if (!img.dataset.fallback) {
    img.dataset.fallback = '1'
    img.src = '/hero-bg.jpg'
  }
}
