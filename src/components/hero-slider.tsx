'use client'

import { ChevronLeft, ChevronRight, Info } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import Image from 'next/image'
import { useCallback, useEffect, useRef, useState } from 'react'
import { PLATFORM_COLORS, PLATFORM_KEY_MAP, type PlatformKey } from '@/lib/constants/platforms'
import { BLUR_PLACEHOLDER } from '@/lib/image-placeholder'
import type { ModSummary } from '@/lib/types'

/* Platform hue is a local identifier only (dot in a translucent chip);
   the hero field, CTA and progress stay neutral + the one accent. */

const SLIDER_INTERVAL = 6000

interface HeroSliderProps {
  slides: ModSummary[]
}

export function HeroSlider({ slides }: HeroSliderProps) {
  const [active, setActive] = useState(0)
  const reduceMotion = useReducedMotion()
  const activeRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const progressRef = useRef<ReturnType<typeof requestAnimationFrame> | null>(null)
  const progressBarRef = useRef<HTMLDivElement>(null)
  const startRef = useRef<number>(Date.now())

  useEffect(() => {
    activeRef.current = active
  }, [active])

  const goTo = useCallback((idx: number) => {
    setActive(idx)
    startRef.current = Date.now()
    // Reset progress bar via DOM ref
    if (progressBarRef.current) progressBarRef.current.style.width = '0%'
  }, [])

  const next = useCallback(
    () => goTo((activeRef.current + 1) % slides.length),
    [slides.length, goTo],
  )
  const prev = useCallback(
    () => goTo((activeRef.current - 1 + slides.length) % slides.length),
    [slides.length, goTo],
  )

  // Auto-advance (paused for reduced-motion users; arrows/dots still work)
  useEffect(() => {
    if (slides.length === 0) return
    if (reduceMotion) return
    timerRef.current = setInterval(() => {
      setActive((p) => (p + 1) % slides.length)
      startRef.current = Date.now()
    }, SLIDER_INTERVAL)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [slides.length, reduceMotion])

  // Smooth progress bar via rAF — updates DOM directly, no React state
  useEffect(() => {
    if (reduceMotion) {
      if (progressBarRef.current) progressBarRef.current.style.width = '0%'
      return
    }
    const tick = () => {
      const elapsed = Date.now() - startRef.current
      const pct = Math.min((elapsed / SLIDER_INTERVAL) * 100, 100)
      if (progressBarRef.current) {
        progressBarRef.current.style.width = `${pct}%`
      }
      progressRef.current = requestAnimationFrame(tick)
    }
    progressRef.current = requestAnimationFrame(tick)
    return () => {
      if (progressRef.current) cancelAnimationFrame(progressRef.current)
    }
  }, [active, reduceMotion])

  if (slides.length === 0) return null

  const slide = slides[active]
  const platform = slide.game?.platform || 'PC'
  const canonicalKey = PLATFORM_KEY_MAP[platform.toUpperCase()] || 'pc'
  const brandColor = PLATFORM_COLORS[canonicalKey]

  return (
    <section
      className="relative overflow-hidden select-none"
      style={{ height: 'clamp(360px, 52vh, 580px)' }}
      dir="rtl"
    >
      {/* ===== الصورة الخلفية ===== */}
      {/* Overlapping crossfade: mode="wait" left a black gap between
          slides; both layers are absolute so they can fade together. */}
      <AnimatePresence initial={false}>
        <motion.div
          key={active}
          initial={{ opacity: 0, scale: reduceMotion ? 1 : 1.03 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.5, ease: [0.25, 0.46, 0.45, 0.94] }}
          className="absolute inset-0"
        >
          <Image
            src={slide.imageUrl}
            alt={slide.name}
            fill
            priority={active === 0}
            sizes="100vw"
            quality={75}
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
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(to top, var(--background) 0%, color-mix(in srgb, var(--background) 55%, transparent) 45%, color-mix(in srgb, var(--background) 5%, transparent) 100%)',
            }}
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(to left, color-mix(in srgb, var(--background) 65%, transparent) 0%, transparent 55%)',
            }}
          />
        </motion.div>
      </AnimatePresence>

      {/* ===== المحتوى النصي ===== */}
      <div className="absolute inset-0 flex items-end pointer-events-none">
        <div className="ga-container relative w-full pb-12 ps-16 pe-16 sm:pb-16 sm:ps-20 sm:pe-6 lg:pe-8">
          {/* popLayout: exiting copy leaves flow so the new copy fades in
              over it instead of waiting for a blank beat. */}
          <AnimatePresence initial={false} mode="popLayout">
            <motion.div
              key={`txt-${active}`}
              initial={{ opacity: 0, y: reduceMotion ? 0 : 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduceMotion ? 0 : -10 }}
              transition={{ duration: reduceMotion ? 0 : 0.35, ease: 'easeOut' }}
              className="pointer-events-auto max-w-[650px]"
            >
              <span className="ga-platform-chip mb-3" dir="ltr">
                <span
                  className="ga-platform-dot"
                  style={{ background: brandColor }}
                  aria-hidden="true"
                />
                ARABIC {platform}
              </span>

              <h2
                className="mb-2 font-extrabold leading-[1.25] text-white"
                style={{
                  fontSize: 'clamp(1.5rem, 3.8vw, 3.2rem)',
                  textShadow: '0 2px 24px rgba(0,0,0,0.6)',
                }}
              >
                {slide.headline || slide.name}
              </h2>

              <p className="mb-5 text-sm font-semibold leading-relaxed text-white/80">
                {slide.category?.name || slide.game?.name}
                {slide.fileSize && <span className="mx-2 opacity-30">•</span>}
                {slide.fileSize && (
                  <span className="tabular-nums text-white/70">{slide.fileSize}</span>
                )}
              </p>

              <a
                href={`/mod/${slide.slug}`}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-primary-dark px-5 py-2.5 text-sm font-bold text-primary-foreground transition-colors duration-150 hover:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <Info size={15} />
                عرض التفاصيل
              </a>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* ===== عدّاد الشرائح ===== */}
      <div
        className="absolute left-6 top-5 flex items-center gap-1.5 pointer-events-none"
        dir="ltr"
      >
        <span
          className="text-sm font-bold tabular-nums text-white"
          style={{ textShadow: '0 1px 8px rgba(0,0,0,0.9)' }}
        >
          {String(active + 1).padStart(2, '0')}
        </span>
        <span className="text-xs text-white/25">/</span>
        <span className="text-xs font-bold tabular-nums text-white/35">
          {String(slides.length).padStart(2, '0')}
        </span>
      </div>

      {/* ===== سهم التنقل — يمين ===== */}
      <button
        onClick={next}
        aria-label="الشريحة التالية"
        className="ga-icon-hit absolute right-4 top-1/2 z-20 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-md transition-colors duration-150 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        style={{
          background: 'rgba(255,255,255,0.1)',
          backdropFilter: 'blur(10px)',
          border: '1px solid rgba(255,255,255,0.18)',
        }}
      >
        <ChevronRight size={18} className="text-white" />
      </button>

      {/* ===== سهم التنقل — يسار ===== */}
      <button
        onClick={prev}
        aria-label="الشريحة السابقة"
        className="ga-icon-hit absolute left-4 top-1/2 z-20 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-md transition-colors duration-150 hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        style={{
          background: 'rgba(255,255,255,0.1)',
          backdropFilter: 'blur(10px)',
          border: '1px solid rgba(255,255,255,0.18)',
        }}
      >
        <ChevronLeft size={18} className="text-white" />
      </button>

      {/* ===== شريط التقدم + النقاط ===== */}
      <div
        className="ga-container absolute bottom-0 left-0 right-0 flex flex-col gap-2 pb-3"
        dir="ltr"
      >
        <div
          className="h-[2px] w-full overflow-hidden rounded-full"
          style={{ background: 'rgba(255,255,255,0.1)' }}
        >
          <div
            ref={progressBarRef}
            className="h-full rounded-full"
            style={{ width: '0%', background: 'var(--primary)' }}
          />
        </div>
        <div className="flex items-center gap-1.5">
          {slides.map((_, i) => (
            <button
              key={i}
              onClick={() => goTo(i)}
              aria-label={`الانتقال للشريحة ${i + 1}`}
              aria-current={i === active ? 'true' : undefined}
              className="flex h-6 min-w-6 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span
                aria-hidden="true"
                className="block rounded-full transition-all duration-300 motion-reduce:transition-none"
                style={{
                  width: i === active ? '22px' : '6px',
                  height: '6px',
                  backgroundColor: i === active ? 'var(--primary)' : 'rgba(255,255,255,0.22)',
                }}
              />
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
