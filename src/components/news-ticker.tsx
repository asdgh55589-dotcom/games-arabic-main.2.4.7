'use client'

import { Megaphone, Star } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import styles from './home/home.module.css'

/**
 * شريط أخبار الصفحة الرئيسية — خط فاصل رفيع وملصق ثابت، عناصر مثبتة
 * مميزة، وشريط متحرك يقف عند المرور/التركيز ويتوقف تماماً مع تقليل
 * الحركة (يبقى قابلاً للتمرير). تتبّع المشاهدة والنقر كما كان.
 */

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
  const animated = scrollItems.some((n) => n.isAnimated)

  const setRef = (id: string) => (el: HTMLElement | null) => {
    if (el) itemRefs.current.set(id, el)
    else itemRefs.current.delete(id)
  }

  return (
    <div
      className={`${styles.ticker} relative w-full overflow-hidden border-b border-border bg-card/70`}
      dir="rtl"
      aria-label="شريط آخر الأخبار"
    >
      <div className="mx-auto flex max-w-[1440px] items-stretch">
        {/* ملصق الأخبار الثابت */}
        <div className="flex shrink-0 items-center gap-2 bg-primary px-4 py-2.5 lg:px-5">
          <span aria-hidden="true" className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
          </span>
          <Megaphone className="hidden h-3.5 w-3.5 text-white sm:block" aria-hidden="true" />
          <span className="whitespace-nowrap text-xs font-extrabold text-white">آخر الأخبار</span>
        </div>

        {/* العناصر المثبتة — مميزة */}
        {stickyItems.length > 0 && (
          <div className="hidden shrink-0 items-center gap-2 border-s border-border bg-amber-500/10 px-3 md:flex">
            {stickyItems.map((item) => (
              <Link
                key={item.id}
                ref={setRef(item.id) as never}
                data-news-id={item.id}
                href={item.linkUrl || '/'}
                target={item.linkUrl ? '_blank' : undefined}
                onClick={() => trackClick(item.id)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-extrabold text-amber-400 transition-colors hover:bg-amber-500 hover:text-white"
              >
                <Star className="h-3.5 w-3.5 shrink-0 fill-current" aria-hidden="true" />
                <span className="max-w-[180px] truncate">{item.title}</span>
              </Link>
            ))}
          </div>
        )}

        {/* الشريط المتحرك */}
        {scrollItems.length > 0 && (
          <div className="relative flex min-w-0 flex-1 items-center overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 start-0 z-10 w-12 bg-gradient-to-l from-card to-transparent"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 end-0 z-10 w-12 bg-gradient-to-r from-card to-transparent"
            />
            <div
              className={`flex w-max items-center whitespace-nowrap ${
                animated ? styles.tickerTrack : ''
              }`}
            >
              {(animated ? [...scrollItems, ...scrollItems, ...scrollItems] : scrollItems).map(
                (item, i) => {
                  const isOriginal = i < scrollItems.length
                  return (
                    <Link
                      key={`${item.id}-${i}`}
                      ref={isOriginal ? (setRef(item.id) as never) : undefined}
                      data-news-id={isOriginal ? item.id : undefined}
                      href={item.linkUrl || '/'}
                      target={item.linkUrl ? '_blank' : undefined}
                      onClick={() => trackClick(item.id)}
                      aria-hidden={isOriginal ? undefined : true}
                      tabIndex={isOriginal ? undefined : -1}
                      className="group/item inline-flex min-h-[44px] shrink-0 items-center gap-3 px-5 text-xs font-bold text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 shrink-0 rotate-45 bg-primary/70 transition-colors group-hover/item:bg-primary"
                      />
                      <span className="transition-colors group-hover/item:text-primary">
                        {item.title}
                      </span>
                    </Link>
                  )
                },
              )}
            </div>
          </div>
        )}

        {stickyItems.length > 0 && scrollItems.length === 0 && (
          <div
            className={`${styles.noScrollbar} flex flex-1 items-center gap-2 overflow-x-auto px-3 md:hidden`}
          >
            {stickyItems.map((item) => (
              <Link
                key={item.id}
                ref={setRef(item.id) as never}
                data-news-id={item.id}
                href={item.linkUrl || '/'}
                target={item.linkUrl ? '_blank' : undefined}
                onClick={() => trackClick(item.id)}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-xs font-extrabold text-amber-400"
              >
                <Star className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                {item.title}
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
