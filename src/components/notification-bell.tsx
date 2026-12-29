'use client'

import { Bell } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { NotificationDropdown } from '@/components/notification-dropdown'
import { Button } from '@/components/ui/button'
import { useNotificationPolling } from '@/hooks/use-notification-polling'
import { useRealtimeSync } from '@/hooks/use-realtime-sync'

interface NotificationBellProps {
  currentUser: { id: string; username: string } | null
}

// Notification channel: polling (fallback, 30s) + SSE (primary, low-latency).
// When SSE is connected, polling slows to a 5-min reconciliation cadence
// (see useNotificationPolling `pollIntervalMs`). SSE carries invalidation
// hints only; REST/polling remains the authoritative source of truth.
// Phase 2 polling-only decision is superseded by this coexistence design (RT-13).
export function NotificationBell({ currentUser }: NotificationBellProps) {
  const [open, setOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const { notifications, unreadCount, isLoading, markAsRead, markAllAsRead } =
    useNotificationPolling({ userId: currentUser?.id ?? null })

  useRealtimeSync({ userId: currentUser?.id ?? null })

  const handleMarkAsRead = useCallback(
    async (id: string) => {
      await markAsRead(id)
    },
    [markAsRead],
  )

  const handleMarkAllAsRead = useCallback(async () => {
    await markAllAsRead()
  }, [markAllAsRead])

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  if (!currentUser) return null

  return (
    <div className="relative" ref={dropdownRef}>
      <Button
        variant="ghost"
        size="sm"
        className="ga-icon-hit relative h-9 w-9 shrink-0 rounded-[10px] border border-white/10 bg-white/5 p-0 text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary"
        onClick={() => setOpen(!open)}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -left-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-xs font-bold leading-none text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </Button>

      {open && (
        <NotificationDropdown
          notifications={notifications}
          loading={isLoading}
          onMarkAsRead={handleMarkAsRead}
          onMarkAllAsRead={handleMarkAllAsRead}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}
