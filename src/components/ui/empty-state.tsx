'use client'

import { Bell, FileText, Heart, Inbox, Search, Users } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

interface EmptyStateProps {
  icon?: 'inbox' | 'search' | 'file' | 'users' | 'bell' | 'heart'
  title: string
  description?: string
  action?: { label: string; href?: string; onClick?: () => void }
}

const ICONS = {
  inbox: Inbox,
  search: Search,
  file: FileText,
  users: Users,
  bell: Bell,
  heart: Heart,
}

/** Bounded, start-aligned empty state — never a full-height placeholder. */
export function EmptyState({ icon = 'inbox', title, description, action }: EmptyStateProps) {
  const Icon = ICONS[icon]
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-border px-4 py-8 text-start">
      <span className="flex h-10 w-10 items-center justify-center rounded-md bg-secondary text-muted-foreground">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <h3 className="text-base font-bold">{title}</h3>
      {description && (
        <p className="max-w-md text-sm leading-relaxed text-muted-foreground">{description}</p>
      )}
      {action &&
        (action.href ? (
          <Button asChild variant="outline" size="sm" className="mt-1 min-h-[44px]">
            <Link href={action.href}>{action.label}</Link>
          </Button>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="mt-1 min-h-[44px]"
            onClick={action.onClick}
          >
            {action.label}
          </Button>
        ))}
    </div>
  )
}
