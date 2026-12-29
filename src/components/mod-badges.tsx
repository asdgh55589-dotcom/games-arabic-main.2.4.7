'use client'

import { Flame, RefreshCw, Sparkles, Star, TrendingUp } from 'lucide-react'
import {
  type BadgeResult,
  calculateBadges,
  type ModBadgeState,
  resolveBadgeSettings,
} from '@/lib/badges'

/**
 * شارات التعريب التلقائية — تُحسب من الأداء والوقت، ليست يدوية.
 * - شارة الأداء: الزاوية العليا اليسرى (في RTL: end)
 * - شارة الوقت: الزاوية العليا اليمنى (في RTL: start)
 */

export function getModBadges(mod: ModBadgeState): BadgeResult {
  // العرض يعتمد على حقول Until المحفوظة + الطوابع الزمنية فقط
  // (المنح التلقائي يُخزَّن كـ Until عبر إعادة الحساب أو عند التحميل)
  return calculateBadges(mod, 0, resolveBadgeSettings(null))
}

const PERFORMANCE_CONFIG = {
  featured: {
    text: 'مميز',
    className: 'bg-primary text-primary-foreground border-primary',
    Icon: Star,
  },
  trending: {
    text: 'رائج',
    className: 'bg-secondary text-foreground border-border',
    Icon: Flame,
  },
  popular: {
    text: 'شائع',
    className: 'bg-secondary text-foreground border-border',
    Icon: TrendingUp,
  },
} as const

const TIME_CONFIG = {
  new: {
    text: 'جديد',
    className: 'bg-secondary text-foreground border-border',
    Icon: Sparkles,
  },
  updated: {
    text: 'محدّث',
    className: 'bg-secondary text-foreground border-border',
    Icon: RefreshCw,
  },
} as const

function BadgePill({
  text,
  className,
  Icon,
}: {
  text: string
  className: string
  Icon: typeof Star
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs font-semibold leading-none shadow-sm ${className}`}
    >
      <Icon className="h-3 w-3" />
      {text}
    </span>
  )
}

/** شارة الأداء (مميز > رائج > شائع) — الزاوية اليسرى */
export function ModPerformanceBadge({ result }: { result: BadgeResult }) {
  if (!result.performance) return null
  const config = PERFORMANCE_CONFIG[result.performance]
  const label =
    result.performance === 'featured' && result.featuredLevel
      ? `${config.text} ${result.featuredLevel}`
      : config.text
  return <BadgePill text={label} className={config.className} Icon={config.Icon} />
}

/** شارة الوقت (جديد / محدّث) — الزاوية اليمنى */
export function ModTimeBadge({ result }: { result: BadgeResult }) {
  if (!result.time) return null
  const config = TIME_CONFIG[result.time]
  return <BadgePill text={config.text} className={config.className} Icon={config.Icon} />
}
