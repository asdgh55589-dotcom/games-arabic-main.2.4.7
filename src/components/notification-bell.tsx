'use client'

import { Bell } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { NotificationDropdown } from '@/components/notification-dropdown'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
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
  const buttonRef = useRef<HTMLButtonElement>(null)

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

  // Escape closes the panel from anywhere inside it and returns focus.
  useEffect(() => {
    if (!open) return
    function handleEscape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('keydown', handleEscape)
    return () => document.removeEventListener('keydown', handleEscape)
  }, [open])

  if (!currentUser) return null

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Unread count announced politely as it changes (badge is visual). */}
      <span className="sr-only" aria-live="polite">
        {unreadCount > 0 ? `لديك ${unreadCount} إشعارات غير مقروءة` : ''}
      </span>
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              ref={buttonRef}
              variant="ghost"
              size="icon-sm"
              aria-label={unreadCount > 0 ? `الإشعارات، ${unreadCount} غير مقروءة` : 'الإشعارات'}
              aria-haspopup="true"
              aria-expanded={open}
              aria-controls="notification-panel"
              className="ga-focus-inset ga-icon-hit relative h-8 w-8 shrink-0 rounded-md border border-white/10 bg-white/5 p-0 text-foreground/80 transition-colors hover:bg-white/10 hover:text-foreground focus-visible:ring-0"
              onClick={() => setOpen(!open)}
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span
                  aria-hidden="true"
                  className="ga-counter absolute -end-1.5 -top-1.5 bg-destructive text-white"
                >
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            الإشعارات
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>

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
