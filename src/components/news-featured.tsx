'use client'

import { Newspaper } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { timeAgo } from '@/lib/format'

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
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [reloadKey, setReloadKey] = useState(0)
  const [viewedIds, setViewedIds] = useState<Set<string>>(new Set())
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map())

  useEffect(() => {
    let cancelled = false
    setState('loading')
    fetch('/api/news?type=featured&limit=6')
      .then((r) => {
        if (!r.ok) throw new Error(`news ${r.status}`)
        return r.json()
      })
      .then((d) => {
        if (cancelled) return
        const list = d.data?.news ?? d.data ?? []
        setNews(Array.isArray(list) ? list : [])
        setState('ready')
      })
      .catch(() => {
        if (!cancelled) setState('error')
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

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

  return (
    <section aria-busy={state === 'loading'}>
      <div className="mb-4 flex items-end justify-between gap-4 border-b border-border pb-3">
        <div>
          <p className="ga-eyebrow">من المنصة</p>
          <h2 className="mt-1 flex items-center gap-2 text-section font-bold">
            <Newspaper className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            آخر الأخبار
          </h2>
        </div>
      </div>
      {state === 'loading' ? (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3" aria-hidden="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="aspect-video animate-pulse bg-muted" />
              <div className="space-y-2 p-4">
                <div className="h-3 w-1/3 animate-pulse rounded-sm bg-muted" />
                <div className="h-4 w-5/6 animate-pulse rounded-sm bg-muted" />
              </div>
            </div>
          ))}
        </div>
      ) : state === 'error' ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-border px-4 py-3"
        >
          <p className="flex-1 text-sm text-muted-foreground">تعذر تحميل آخر الأخبار</p>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            className="min-h-[44px] rounded-md border border-border px-3 text-sm font-semibold transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : news.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
          لا توجد أخبار منشورة بعد
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
          {news.map((item) => {
            const href = item.linkUrl || '/'
            return (
              <Link
                key={item.id}
                ref={setRef(item.id) as any}
                data-news-id={item.id}
                href={href}
                target={item.linkUrl ? '_blank' : undefined}
                onClick={() => trackClick(item.id)}
                className="group overflow-hidden rounded-lg border border-border bg-card transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {item.imageUrl && (
                  <div className="relative aspect-video overflow-hidden bg-muted">
                    <Image
                      src={item.imageUrl}
                      alt={item.title}
                      fill
                      sizes="(max-width: 768px) 50vw, 33vw"
                      quality={75}
                      className="object-cover transition-transform duration-200 motion-safe:group-hover:scale-[1.03]"
                      onError={(e) => {
                        const img = e.currentTarget as HTMLImageElement & { dataset: DOMStringMap }
                        if (!img.dataset.fallback) {
                          img.dataset.fallback = '1'
                          img.src = '/hero-bg.jpg'
                        }
                      }}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-card to-transparent" />
                  </div>
                )}
                <div className="p-3 sm:p-4">
                  <div className="mb-1.5 flex items-center gap-1.5">
                    <span className="rounded-md bg-secondary px-1.5 py-0.5 text-xs font-semibold text-foreground">
                      {item.category}
                    </span>
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {timeAgo(item.publishAt)}
                    </span>
                  </div>
                  <h3 className="line-clamp-2 text-sm font-bold leading-[1.45] text-foreground group-hover:text-ga-accent-text">
                    {item.title}
                  </h3>
                  {item.summary && (
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {item.summary}
                    </p>
                  )}
                </div>
              </Link>
            )
          })}
        </div>
      )}
    </section>
  )
}
