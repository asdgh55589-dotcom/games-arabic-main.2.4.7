import {
  Crown,
  Eye,
  FlaskConical,
  Gamepad2,
  Globe,
  Layers,
  Mail,
  Shield,
  Star,
  User,
  UserCheck,
  Users,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { SiDiscord, SiFacebook, SiInstagram, SiTelegram, SiX, SiYoutube } from 'react-icons/si'

export type TabKey = 'overview' | 'members' | 'mods' | 'stats'

export const ROLE_LABELS: Record<string, { label: string; icon: typeof User; color: string }> = {
  // Canonical team membership roles (single source of truth).
  owner: { label: 'مالك', icon: Crown, color: 'text-amber-600' },
  admin: { label: 'مدير', icon: Shield, color: 'text-red-500' },
  moderator: { label: 'مشرف', icon: Eye, color: 'text-orange-500' },
  translator: { label: 'مترجم', icon: Globe, color: 'text-blue-500' },
  member: { label: 'عضو', icon: User, color: 'text-slate-500' },
  tester: { label: 'مختبر', icon: FlaskConical, color: 'text-emerald-500' },
  // Legacy keys retained for backwards compatibility with existing UI.
  leader: { label: 'مالك', icon: Crown, color: 'text-amber-600' },
  coleader: { label: 'نائب القائد', icon: Star, color: 'text-purple-400' },
  reviewer: { label: 'مراجع', icon: Eye, color: 'text-green-400' },
  editor: { label: 'محرر', icon: UserCheck, color: 'text-cyan-400' },
  guest: { label: 'ضيف', icon: User, color: 'text-gray-500' },
  viewer: { label: 'مشاهد', icon: User, color: 'text-slate-400' },
}

export const CONTACT_ICONS: Record<string, ReactNode> = {
  mail: <Mail className="h-4 w-4" />,
  website: <Globe className="h-4 w-4" />,
  telegram: <SiTelegram className="h-4 w-4" />,
  twitter: <SiX className="h-4 w-4" />,
  youtube: <SiYoutube className="h-4 w-4" />,
  facebook: <SiFacebook className="h-4 w-4" />,
  instagram: <SiInstagram className="h-4 w-4" />,
  discord: <SiDiscord className="h-4 w-4" />,
}

export const CONTACT_COLORS: Record<string, string> = {
  mail: '#6b7280',
  website: '#3b82f6',
  telegram: '#229ED9',
  twitter: '#000000',
  youtube: '#FF0000',
  facebook: '#1877F2',
  instagram: '#E4405F',
  discord: '#5865F2',
}

export const TEAM_TABS: Array<{ key: TabKey; label: string; icon: typeof Users }> = [
  { key: 'overview', label: 'نظرة عامة', icon: Layers },
  { key: 'members', label: 'أعضاء الفريق', icon: Users },
  { key: 'mods', label: 'تعريبات الفريق', icon: Gamepad2 },
  { key: 'stats', label: 'إحصائيات الفريق', icon: Eye },
]

/**
 * روابط التواصل الظاهرة في الهيرو: روابط الفريق (TeamContactLink) ثم الأعمدة
 * القديمة في جدول Team (websiteUrl / discordUrl / telegramUrl) التي لم تُنقل
 * بعد إلى جدول الروابط، بدون تكرار لنفس العنوان.
 */
export function buildTeamSocialLinks(team: {
  contactLinks?: Array<{ type: string; label: string; url: string }> | null
  websiteUrl?: string | null
  discordUrl?: string | null
  telegramUrl?: string | null
}): Array<{ type: string; label: string; url: string }> {
  const links = (team.contactLinks ?? [])
    .filter((l) => Boolean(l.url))
    .map((l) => ({ type: l.type, label: l.label, url: l.url }))
  const seen = new Set(links.map((l) => l.url))
  const legacy: Array<[string, string, string | null | undefined]> = [
    ['website', 'الموقع الرسمي', team.websiteUrl],
    ['discord', 'ديسكورد', team.discordUrl],
    ['telegram', 'تيليجرام', team.telegramUrl],
  ]
  for (const [type, label, url] of legacy) {
    if (url && !seen.has(url)) {
      links.push({ type, label, url })
      seen.add(url)
    }
  }
  return links
}
