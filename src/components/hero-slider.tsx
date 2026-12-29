'use client'

import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  FileArchive,
  Pause,
  Play,
  Users,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useReducedMotion } from '@/hooks/use-reduced-motion'
import { formatNumber } from '@/lib/format'
import { BLUR_PLACEHOLDER } from '@/lib/image-placeholder'
import { getSectionIcon } from '@/lib/section-icons'
import type { ModSummary } from '@/lib/types'
import styles from './home/home.module.css'
import { getPlatformIdentity } from './home/platform-identity'

/**
 * بطل الصفحة الرئيسية — عمل فني كبير بتركيب غير متماثل: العنوان العربي
 * الضخم عند جهة البداية أسفل الشاشة، عمود بيانات التعريب (المنصة، الفريق،
 * التاريخ، الحجم، التحميلات) عند جهة النهاية، ومؤشرات شرائح مرقّمة.
 * انتقال هادئ بالتلاشي، إيقاف عند المرور/التركيز/إخفاء التبويب، ولا
 * تشغيل تلقائي مع تقليل الحركة.
 */

const SLIDER_INTERVAL = 6500

interface HeroSliderProps {
  slides: ModSummary[]
}

function formatArDate(value: string | Date): string {
  return new Date(value).toLocaleDateString('ar-EG', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

export function HeroSlider({ slides }: HeroSliderProps) {
  const [active, setActive] = useState(0)
  const [paused, setPaused] = useState(false)
  const [userPaused, setUserPaused] = useState(false)
  const reducedMotion = useReducedMotion()
  const progressBarRef = useRef<HTMLDivElement>(null)
  const startRef = useRef<number>(Date.now())
  const elapsedRef = useRef(0)

  const count = slides.length
  const autoplay = count > 1 && !paused && !userPaused && !reducedMotion

  const goTo = useCallback(
    (idx: number) => {
      setActive(((idx % count) + count) % count)
      startRef.current = Date.now()
      elapsedRef.current = 0
      if (progressBarRef.current) progressBarRef.current.style.width = '0%'
    },
    [count],
  )
  const next = useCallback(() => goTo(active + 1), [active, goTo])
  const prev = useCallback(() => goTo(active - 1), [active, goTo])

  // التشغيل التلقائي + شريط التقدم — يتوقف مع المرور/التركيز/إخفاء التبويب
  useEffect(() => {
    if (!autoplay) return
    startRef.current = Date.now() - elapsedRef.current
    let raf = 0
    const tick = () => {
      const elapsed = Date.now() - startRef.current
      elapsedRef.current = elapsed
      const pct = Math.min((elapsed / SLIDER_INTERVAL) * 100, 100)
      if (progressBarRef.current) progressBarRef.current.style.width = `${pct}%`
      if (elapsed >= SLIDER_INTERVAL) {
        goTo(active + 1)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    const onVisibility = () => setPaused(document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [autoplay, active, goTo])

  if (count === 0) return null

  const slide = slides[Math.min(active, count - 1)]
  const identity = getPlatformIdentity(slide.game?.platform)
  const PlatformIcon = getSectionIcon(
    identity.key === 'PC'
      ? 'PcIcon'
      : identity.key === 'NS'
        ? 'NintendoSwitchIcon'
        : identity.key === 'X360'
          ? 'Xbox360Icon'
          : identity.key === 'ANDROID'
            ? 'Smartphone'
            : 'PlayStationIcon',
  )
  const title = slide.headline || slide.name

  return (
    <section
      aria-roledescription="عارض شرائح"
      aria-label="أحدث التعريبات"
      className={`${styles.hero} relative select-none overflow-hidden`}
      dir="rtl"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault()
          next()
        } else if (e.key === 'ArrowRight') {
          e.preventDefault()
          prev()
        }
      }}
    >
      {/* العمل الفني الكبير */}
      <AnimatePresence mode="wait">
        <motion.div
          key={slide.id}
          initial={{ opacity: 0, scale: reducedMotion ? 1 : 1.03 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.65, ease: [0.25, 0.46, 0.45, 0.94] }}
          className="absolute inset-0"
        >
          <Image
            src={slide.imageUrl || slide.thumbnailUrl}
            alt=""
            fill
            priority={active === 0}
            loading={active === 0 ? undefined : 'lazy'}
            sizes="100vw"
            quality={85}
            placeholder="blur"
            blurDataURL={BLUR_PLACEHOLDER}
            className="object-cover"
            onError={(e) => {
              const img = e.currentTarget as HTMLImageElement & { dataset: DOMStringMap }
              if (!img.dataset.fallback) {
                img.dataset.fallback = '1'
                img.src = '/hero-bg.jpg'
              }
            }}
          />
          {/* حجاب قراءة: من جهة البداية (العنوان) ومن الأسفل، ولون المنصة خفيف */}
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(to left, color-mix(in srgb, var(--background) 82%, transparent) 0%, color-mix(in srgb, var(--background) 38%, transparent) 48%, transparent 78%)',
            }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background: `linear-gradient(to top, var(--background) 0%, color-mix(in srgb, var(--background) 45%, transparent) 38%, transparent 68%), radial-gradient(ellipse at 88% 100%, ${identity.color}38 0%, transparent 55%)`,
            }}
          />
        </motion.div>
      </AnimatePresence>

      {/* المحتوى — شبكة 1440 غير متماثلة */}
      <div className="relative mx-auto flex h-full max-w-[1440px] flex-col justify-end px-4 pb-16 pt-20 sm:px-6 lg:px-10 lg:pb-20">
        <div className="grid grid-cols-12 items-end gap-6">
          <AnimatePresence mode="wait">
            <motion.div
              key={`txt-${slide.id}`}
              initial={{ opacity: 0, y: reducedMotion ? 0 : 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reducedMotion ? 0 : -10 }}
              transition={{ duration: reducedMotion ? 0.01 : 0.45, ease: 'easeOut' }}
              className="col-span-12 lg:col-span-7"
            >
              <p className="mb-3 flex flex-wrap items-center gap-2">
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold text-white backdrop-blur-sm"
                  style={{
                    backgroundColor: `color-mix(in srgb, ${identity.color} 30%, rgb(0 0 0 / 0.45))`,
                    borderColor: `color-mix(in srgb, ${identity.color} 60%, transparent)`,
                  }}
                >
                  <PlatformIcon width={14} height={14} color="#fff" />
                  {identity.labelAr}
                </span>
                <span className="text-xs font-bold text-white/80">أحدث التعريبات</span>
              </p>
              <h2 className="max-w-3xl text-4xl font-extrabold leading-[1.3] text-white sm:text-5xl lg:text-[56px]">
                {title}
              </h2>
              {slide.game?.name ? (
                <p dir="ltr" className="mt-2 text-start text-base font-semibold text-white/75">
                  {slide.game.name}
                  {slide.category?.name ? (
                    <span className="text-white/50"> · {slide.category.name}</span>
                  ) : null}
                </p>
              ) : null}
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Link
                  href={`/mod/${slide.slug}`}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-md bg-primary px-6 text-sm font-extrabold text-primary-foreground transition-opacity hover:opacity-90"
                >
                  عرض التعريب
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href={`/platform/${identity.key}`}
                  className="inline-flex min-h-[48px] items-center rounded-md border border-white/35 bg-black/30 px-5 text-sm font-bold text-white backdrop-blur-sm transition-colors hover:bg-black/50"
                >
                  كل {identity.labelAr}
                </Link>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* عمود بيانات التعريب — جهة النهاية */}
          <dl className="col-span-12 hidden grid-cols-2 gap-x-6 gap-y-3 border-t border-white/20 pt-4 text-white sm:grid lg:col-span-4 lg:col-start-9 lg:grid-cols-1 lg:border-s lg:border-t-0 lg:ps-6 lg:pt-0">
            {slide.translationTeam ? (
              <div>
                <dt className="flex items-center gap-1.5 text-xs font-semibold text-white/65">
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  فريق التعريب
                </dt>
                <dd className="mt-0.5 truncate text-sm font-bold">{slide.translationTeam}</dd>
              </div>
            ) : null}
            <div>
              <dt className="flex items-center gap-1.5 text-xs font-semibold text-white/65">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                تاريخ النشر
              </dt>
              <dd className="mt-0.5 text-sm font-bold">{formatArDate(slide.createdAt)}</dd>
            </div>
            {slide.fileSize ? (
              <div>
                <dt className="flex items-center gap-1.5 text-xs font-semibold text-white/65">
                  <FileArchive className="h-3.5 w-3.5" aria-hidden="true" />
                  حجم التعريب
                </dt>
                <dd dir="ltr" className="mt-0.5 text-end text-sm font-bold tabular-nums">
                  {slide.fileSize}
                </dd>
              </div>
            ) : null}
            <div>
              <dt className="flex items-center gap-1.5 text-xs font-semibold text-white/65">
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                التحميلات
              </dt>
              <dd className="mt-0.5 text-sm font-bold tabular-nums">
                {formatNumber(slide.downloads)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* التحكم: أسهم + إيقاف + مؤشرات مرقّمة + شريط تقدم */}
      {count > 1 ? (
        <>
          <div className="absolute bottom-5 start-4 z-20 flex items-center gap-2 sm:start-6 lg:start-10">
            <button
              type="button"
              onClick={prev}
              aria-label="الشريحة السابقة"
              className="grid h-11 w-11 place-items-center rounded-md border border-white/25 bg-black/35 text-white backdrop-blur-sm transition-colors hover:bg-black/55"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={next}
              aria-label="الشريحة التالية"
              className="grid h-11 w-11 place-items-center rounded-md border border-white/25 bg-black/35 text-white backdrop-blur-sm transition-colors hover:bg-black/55"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            {!reducedMotion ? (
              <button
                type="button"
                onClick={() => setUserPaused((v) => !v)}
                aria-pressed={userPaused}
                aria-label={userPaused ? 'استئناف العرض التلقائي' : 'إيقاف العرض التلقائي'}
                className="grid h-11 w-11 place-items-center rounded-md border border-white/25 bg-black/35 text-white backdrop-blur-sm transition-colors hover:bg-black/55"
              >
                {userPaused ? (
                  <Play className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Pause className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            ) : null}
            <span
              dir="ltr"
              className="ms-2 hidden text-sm font-extrabold tabular-nums text-white sm:inline"
            >
              {String(active + 1).padStart(2, '0')}
              <span className="mx-1 font-semibold text-white/45">/</span>
              <span className="font-semibold text-white/60">{String(count).padStart(2, '0')}</span>
            </span>
          </div>

          <div
            className="absolute bottom-5 end-4 z-20 flex max-w-[34vw] items-center gap-1 overflow-x-auto sm:end-6 sm:max-w-[46vw] sm:gap-1.5 lg:end-10"
            role="tablist"
            aria-label="شرائح أحدث التعريبات"
          >
            {slides.map((s, i) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-current={i === active ? 'true' : undefined}
                aria-label={`الشريحة ${i + 1}: ${s.headline || s.name}`}
                onClick={() => goTo(i)}
                className="grid h-11 shrink-0 place-items-center px-0.5"
              >
                <span
                  aria-hidden="true"
                  className="block h-1 rounded-full transition-all duration-300"
                  style={{
                    width: i === active ? 36 : 16,
                    backgroundColor: i === active ? identity.color : 'rgb(255 255 255 / 0.35)',
                  }}
                />
              </button>
            ))}
          </div>

          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
            <div
              ref={progressBarRef}
              className="h-full"
              style={{ width: '0%', backgroundColor: identity.color }}
            />
          </div>
        </>
      ) : null}
    </section>
  )
}
