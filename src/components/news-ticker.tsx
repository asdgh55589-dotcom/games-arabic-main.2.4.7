'use client'

import { Megaphone, Star } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

interface NewsItem {
  id: string
  slug: string
  title: string
  summary: string
  linkUrl: string | null
  isSticky: boolean
  isAnimated: boolean
}

export function NewsTicker() {
  const [news, setNews] = useState<NewsItem[]>([])
  const [viewedIds, setViewedIds] = useState<Set<string>>(new Set())
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map())

  useEffect(() => {
    fetch('/api/news?type=ticker&limit=10')
      .then((r) => r.json())
      .then((d) => {
        const list = d.data?.news ?? d.data ?? []
        if (Array.isArray(list)) {
          setNews(list)
        }
      })
      .catch(() => {})
  }, [])

  // IntersectionObserver for accurate view tracking (50% visible)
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

  if (news.length === 0) return null

  const stickyItems = news.filter((n) => n.isSticky)
  const scrollItems = news.filter((n) => !n.isSticky)

  const setRef = (id: string) => (el: HTMLElement | null) => {
    if (el) itemRefs.current.set(id, el)
    else itemRefs.current.delete(id)
  }

  return (
    <div
      className="relative w-full overflow-hidden border-y border-border bg-background-secondary"
      dir="rtl"
    >
      <div className="mx-auto flex max-w-[1440px] items-stretch">
        {/* شعار الأخبار — ثابت بزاوية حادة */}
        <div className="relative flex shrink-0 items-center gap-2 border-e border-border px-4 py-2.5 lg:px-5">
          <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
          <Megaphone
            className="hidden h-3.5 w-3.5 text-muted-foreground sm:block"
            aria-hidden="true"
          />
          <span className="whitespace-nowrap text-xs font-bold text-foreground">آخر الأخبار</span>
        </div>

        {/* العناصر الثابتة — مميزة */}
        {stickyItems.length > 0 && (
          <div className="hidden shrink-0 items-center gap-2 border-e border-border px-3 md:flex">
            {stickyItems.map((item) => (
              <Link
                key={item.id}
                ref={setRef(item.id) as any}
                data-news-id={item.id}
                href={item.linkUrl || '/'}
                target={item.linkUrl ? '_blank' : undefined}
                onClick={() => trackClick(item.id)}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md bg-secondary px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Star className="h-3 w-3 fill-current shrink-0" />
                <span className="max-w-[180px] truncate">{item.title}</span>
              </Link>
            ))}
          </div>
        )}

        {/* الشريط المتحرك */}
        {scrollItems.length > 0 && (
          <div className="group relative flex min-w-0 flex-1 items-center overflow-hidden">
            <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-12 bg-gradient-to-l from-background-secondary via-background-secondary/80 to-transparent" />
            <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-12 bg-gradient-to-r from-background-secondary via-background-secondary/80 to-transparent" />

            <div
              className={`flex w-max items-center whitespace-nowrap gap-0 py-2.5 will-change-transform ${scrollItems.some((n) => n.isAnimated) ? 'animate-ticker group-hover:[animation-play-state:paused]' : 'justify-start'}`}
            >
              {[...scrollItems, ...scrollItems, ...scrollItems].map((item, i) => {
                // Only track view for original items (first set), duplicates are for animation
                const isOriginal = i < scrollItems.length
                return (
                  <Link
                    key={`${item.id}-${i}`}
                    ref={isOriginal ? (setRef(item.id) as any) : undefined}
                    data-news-id={isOriginal ? item.id : undefined}
                    href={item.linkUrl || '/'}
                    target={item.linkUrl ? '_blank' : undefined}
                    onClick={() => trackClick(item.id)}
                    className="group/item inline-flex shrink-0 items-center gap-2 px-4 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                      aria-hidden="true"
                    />

                    <span className="line-clamp-1">{item.title}</span>
                  </Link>
                )
              })}
            </div>
          </div>
        )}

        {stickyItems.length > 0 && scrollItems.length === 0 && (
          <div className="flex md:hidden flex-1 items-center gap-2 overflow-x-auto no-scrollbar px-3 py-2">
            {stickyItems.map((item) => (
              <Link
                key={item.id}
                ref={setRef(item.id) as any}
                data-news-id={item.id}
                href={item.linkUrl || '/'}
                target={item.linkUrl ? '_blank' : undefined}
                onClick={() => trackClick(item.id)}
                className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-md bg-secondary px-2 py-1 text-xs font-semibold text-foreground"
              >
                <Star className="h-3 w-3 fill-current" />
                {item.title}
              </Link>
            ))}
          </div>
        )}
      </div>

      <style jsx>{`
        @keyframes ticker {
          0% { transform: translateX(0); }
          100% { transform: translateX(-33.333%); }
        }
        .animate-ticker {
          animation: ticker 45s linear infinite;
        }
        @media (max-width: 640px) {
          .animate-ticker { animation-duration: 30s; }
        }
        @media (prefers-reduced-motion: reduce) {
          .animate-ticker { animation: none; }
        }
      `}</style>
    </div>
  )
}
