'use client'

import {
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Gamepad2,
  HardDrive,
  Info,
  type LucideIcon,
  Star,
  Tag,
  Wrench,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import Image from 'next/image'
import { useCallback, useEffect, useRef, useState } from 'react'
import { PlatformMark } from '@/components/platform-icons'
import { PLATFORM_COLORS, PLATFORM_KEY_MAP, type PlatformKey } from '@/lib/constants/platforms'
import { timeAgo } from '@/lib/format'
import { BLUR_PLACEHOLDER } from '@/lib/image-placeholder'
import type { ModSummary } from '@/lib/types'

/** Derive a 3-stop palette from a single brand color for hero gradients. */
function derivePalette(hex: string): string[] {
  return [hex, hex + 'cc', hex + '88']
}

const SLIDER_INTERVAL = 6000

interface HeroSliderProps {
  slides: ModSummary[]
}

/** Western digits everywhere (owner's call) — kept as a no-op helper. */
function arabicDigits(value: string): string {
  return String(value)
}

/** "MB 200" / "1.5 GB" -> "200 ميجا" / "1.5 جيجا". */
function formatSize(raw: string | null | undefined): string | null {
  const value = (raw || '').trim()
  if (!value) return null
  const match = value.match(/^(MB|GB|KB)\s*([\d.]+)$/i) || value.match(/^([\d.]+)\s*(MB|GB|KB)$/i)
  if (!match) return null
  const unit = (/^(MB|GB|KB)$/i.test(match[1]) ? match[1] : match[2]).toUpperCase()
  const amount = Number(/^(MB|GB|KB)$/i.test(match[1]) ? match[2] : match[1])
  if (!Number.isFinite(amount) || amount <= 0) return null
  const word = unit === 'GB' ? 'جيجا' : unit === 'KB' ? 'كيلو' : 'ميجا'
  return `${arabicDigits(amount.toLocaleString('en-US', { maximumFractionDigits: 1 }))} ${word}`
}

interface MetaItem {
  key: string
  text: string
  /** Each field carries its own small coloured icon instead of a bullet. */
  icon: LucideIcon
  iconColor: string
  /** A value split from its label so it renders as one isolated right-to-left run. */
  value?: string
  /** Latin-script values stay isolated so the RTL line cannot scramble them. */
  ltr?: boolean
}

/** Quiet facts about the slide, shown under the call to action. */
function buildMeta(slide: ModSummary): MetaItem[] {
  const items: MetaItem[] = []

  const version = (slide.version || '').trim()
  if (version)
    items.push({
      key: 'version',
      text: 'الإصدار',
      value: version,
      ltr: true,
      icon: Tag,
      iconColor: '#fbbf24',
    })

  const size = formatSize(slide.fileSize)
  if (size) items.push({ key: 'size', text: size, icon: HardDrive, iconColor: '#34d399' })

  if (slide.translationType === 'official')
    items.push({ key: 'type', text: 'تعريب رسمي', icon: BadgeCheck, iconColor: '#38bdf8' })
  else if (slide.translationType === 'unofficial')
    items.push({ key: 'type', text: 'تعريب غير رسمي', icon: Wrench, iconColor: '#fb923c' })

  const downloads = Number(slide.downloads)
  if (Number.isFinite(downloads) && downloads > 0) {
    items.push({
      key: 'downloads',
      text: `${arabicDigits(downloads.toLocaleString('en-US'))} تحميل`,
      icon: Download,
      iconColor: '#60a5fa',
    })
  }

  const rating = Number(slide.rating)
  const ratingCount = Number(slide.ratingCount)
  if (Number.isFinite(rating) && rating > 0 && Number.isFinite(ratingCount) && ratingCount > 0) {
    items.push({
      key: 'rating',
      text: arabicDigits(rating.toFixed(1)),
      icon: Star,
      iconColor: '#facc15',
    })
  }

  if (slide.updatedAt) {
    items.push({
      key: 'updated',
      text: 'آخر تحديث:',
      value: arabicDigits(timeAgo(slide.updatedAt, 'ar')),
      icon: Clock,
      iconColor: '#94a3b8',
    })
  }

  return items
}

export function HeroSlider({ slides }: HeroSliderProps) {
  const [active, setActive] = useState(0)
  const activeRef = useRef(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const startRef = useRef<number>(Date.now())

  useEffect(() => {
    activeRef.current = active
  }, [active])

  const goTo = useCallback((idx: number) => {
    setActive(idx)
    startRef.current = Date.now()
  }, [])

  const next = useCallback(
    () => goTo((activeRef.current + 1) % slides.length),
    [slides.length, goTo],
  )
  const prev = useCallback(
    () => goTo((activeRef.current - 1 + slides.length) % slides.length),
    [slides.length, goTo],
  )

  // Auto-advance
  useEffect(() => {
    if (slides.length === 0) return
    timerRef.current = setInterval(() => {
      setActive((p) => (p + 1) % slides.length)
      startRef.current = Date.now()
    }, SLIDER_INTERVAL)
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [slides.length])

  if (slides.length === 0) return null

  const slide = slides[active]
  const platform = slide.game?.platform || 'PC'
  const canonicalKey = PLATFORM_KEY_MAP[platform.toUpperCase()] || 'pc'
  const brandColor = PLATFORM_COLORS[canonicalKey]
  const palette = derivePalette(brandColor)
  const color = palette[active % palette.length]
  const meta = buildMeta(slide)

  return (
    <section
      className="relative overflow-hidden select-none h-[clamp(430px,62vh,540px)] sm:h-[clamp(580px,78vh,820px)]"
      dir="rtl"
    >
      {/* ===== الصورة الخلفية ===== */}
      <AnimatePresence mode="wait">
        <motion.div
          key={active}
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.6, ease: [0.25, 0.46, 0.45, 0.94] }}
          className="absolute inset-0"
        >
          <Image
            src={slide.imageUrl}
            alt={slide.name}
            fill
            priority={active === 0}
            sizes="100vw"
            quality={80}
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
          {/* تظليل سفلي قصير: من الحرف السفلي لحد سطر البيانات فقط */}
          <div
            className="absolute inset-x-0 bottom-0 h-[150px] sm:h-[190px]"
            style={{
              background:
                'linear-gradient(to top, var(--background) 0%, color-mix(in srgb, var(--background) 90%, transparent) 40%, color-mix(in srgb, var(--background) 52%, transparent) 70%, transparent 100%)',
            }}
          />
          {/* تظليل جانبي خفيف ناحية عمود النص */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(to left, color-mix(in srgb, var(--background) 52%, transparent) 0%, transparent 62%)',
            }}
          />
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `radial-gradient(ellipse at 80% 92%, ${color}26 0%, transparent 58%)`,
            }}
          />
        </motion.div>
      </AnimatePresence>

      {/* ===== المحتوى النصي ===== */}
      <div className="absolute inset-0 flex items-end pointer-events-none">
        <div className="w-full px-6 pb-16 sm:px-10 sm:pb-20 lg:px-16 lg:pb-20">
          <AnimatePresence mode="wait">
            <motion.div
              key={`txt-${active}`}
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.45, ease: 'easeOut' }}
              className="pointer-events-auto relative z-10 max-w-[840px]"
            >
              {/* 1. العنوان */}
              <h2
                className="font-black leading-[1.16] text-white text-[clamp(1.5rem,5.4vw,2.05rem)] sm:text-[clamp(2rem,4.1vw,3.7rem)]"
                style={{ textShadow: '0 2px 26px rgba(0,0,0,0.72)' }}
              >
                {slide.headline || slide.name}
              </h2>

              {/* 2. الوصف */}
              {slide.summary && (
                <p
                  className="mt-2.5 max-w-[640px] text-[13px] leading-relaxed text-white/75 line-clamp-2 sm:mt-3.5 sm:text-[15px] sm:line-clamp-3"
                  style={{ textShadow: '0 1px 14px rgba(0,0,0,0.85)' }}
                >
                  {slide.summary}
                </p>
              )}

              {/* 3. بيانات هادئة فوق الزر، في كبسولة ناعمة تحميها من الصورة */}
              <div
                className="relative mt-3 inline-flex max-w-full flex-nowrap items-center gap-x-1 overflow-x-auto whitespace-nowrap rounded-full bg-black/50 px-2 py-1.5 text-[10px] text-white/85 ring-1 ring-white/10 backdrop-blur-[3px] sm:mt-4 sm:gap-x-1.5 sm:px-2.5 sm:py-2 sm:text-[12px]"
                style={{ boxShadow: '0 6px 22px rgba(0,0,0,0.35)' }}
              >
                <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/[0.06] px-1.5 py-1 font-bold uppercase tracking-widest text-white/85 ring-1 ring-inset ring-white/[0.08]">
                  <PlatformMark
                    platform={platform}
                    size={13}
                    color={brandColor}
                    className="shrink-0"
                  />
                  {platform} ARABIC
                </span>
                {/* اسم اللعبة من بيانات التعريب نفسه، مش من سجل اللعبة المرتبط */}
                <span
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/[0.06] px-1.5 py-1 ring-1 ring-inset ring-white/[0.08]"
                  style={{ unicodeBidi: 'isolate' }}
                >
                  <Gamepad2
                    size={12}
                    strokeWidth={2.4}
                    className="shrink-0"
                    style={{ color: '#c4b5fd' }}
                  />
                  <span>{slide.name}</span>
                </span>
                {meta.map((item) => {
                  const Icon = item.icon
                  return (
                    <span
                      key={item.key}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/[0.06] px-1.5 py-1 ring-1 ring-inset ring-white/[0.08]"
                      style={{ unicodeBidi: 'isolate' }}
                    >
                      <Icon
                        size={12}
                        strokeWidth={2.4}
                        className="shrink-0"
                        style={{ color: item.iconColor }}
                      />
                      <span>{item.text}</span>
                      {item.value && (
                        <span dir={item.ltr ? 'ltr' : 'rtl'} style={{ unicodeBidi: 'isolate' }}>
                          {item.value}
                        </span>
                      )}
                    </span>
                  )
                })}
              </div>

              {/* 4. الزر */}
              <div className="mt-4 sm:mt-5">
                <a
                  href={`/mod/${slide.slug}`}
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 px-6 py-3 text-[13px] font-bold transition-all duration-200 hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 sm:text-sm"
                  style={{
                    backgroundColor: color,
                    color: '#fff',
                    boxShadow: `0 6px 22px ${color}40`,
                  }}
                >
                  <Info size={15} />
                  عرض التفاصيل
                </a>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* ===== أدوات التنقل (الموبايل فقط) ===== */}
          <div
            className="pointer-events-auto absolute bottom-4 left-6 flex items-center gap-2 sm:hidden"
            dir="ltr"
          >
            <div className="flex items-center gap-2">
              <button
                onClick={prev}
                aria-label="الشريحة السابقة"
                className="grid h-8 w-8 place-items-center rounded-full transition-all duration-150 hover:scale-110 active:scale-90 sm:h-9 sm:w-9"
                style={{
                  background: 'rgba(255,255,255,0.08)',
                  backdropFilter: 'blur(10px)',
                  border: '1px solid rgba(255,255,255,0.16)',
                }}
              >
                <ChevronLeft size={16} className="text-white" />
              </button>
              <span
                className="text-xs font-black tabular-nums text-white/80"
                style={{ textShadow: '0 1px 8px rgba(0,0,0,0.9)' }}
              >
                {String(active + 1).padStart(2, '0')}
                <span className="mx-0.5 text-white/30">/</span>
                <span className="text-white/40">{String(slides.length).padStart(2, '0')}</span>
              </span>
              <button
                onClick={next}
                aria-label="الشريحة التالية"
                className="grid h-8 w-8 place-items-center rounded-full transition-all duration-150 hover:scale-110 active:scale-90 sm:h-9 sm:w-9"
                style={{
                  background: 'rgba(255,255,255,0.08)',
                  backdropFilter: 'blur(10px)',
                  border: '1px solid rgba(255,255,255,0.16)',
                }}
              >
                <ChevronRight size={16} className="text-white" />
              </button>
            </div>
          </div>

          {/* ===== مؤشر الشرائح — على يسار الهيرو، رأسي من الأسفل للأعلى ===== */}
          <div
            className="pointer-events-auto absolute left-3 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-2 sm:left-5 lg:left-7"
            dir="ltr"
          >
            <span
              className="hidden text-[10px] font-black tabular-nums text-white/70 sm:inline"
              style={{ textShadow: '0 1px 8px rgba(0,0,0,0.9)' }}
            >
              {String(active + 1).padStart(2, '0')}
              <span className="mx-0.5 text-white/30">/</span>
              <span className="text-white/40">{String(slides.length).padStart(2, '0')}</span>
            </span>
            {/* col-reverse: الشريحة الأولى في الأسفل، والبقية تصعد لفوق */}
            <div className="flex flex-col-reverse items-center gap-1.5">
              {slides.map((_, i) => (
                <button
                  key={i}
                  onClick={() => goTo(i)}
                  aria-label={`الانتقال للشريحة ${i + 1}`}
                  className="rounded-full transition-all duration-300"
                  style={{
                    width: '6px',
                    height: i === active ? '22px' : '6px',
                    backgroundColor: i === active ? color : 'rgba(255,255,255,0.22)',
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
