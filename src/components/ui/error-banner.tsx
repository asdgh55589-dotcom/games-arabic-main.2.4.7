'use client'

import { TriangleAlert } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export interface ErrorBannerProps {
  message?: React.ReactNode
  onRetry?: () => void
  retryLabel?: string
  className?: string
  children?: React.ReactNode
}

export function ErrorBanner({
  message,
  onRetry,
  retryLabel = 'إعادة المحاولة',
  className,
  children,
}: ErrorBannerProps) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const buttonRef = React.useRef<HTMLButtonElement>(null)

  const resolvedMessage = message ?? children

  React.useEffect(() => {
    if (buttonRef.current && onRetry) {
      buttonRef.current.focus()
    } else {
      containerRef.current?.focus()
    }
  }, [onRetry, buttonRef, containerRef])

  return (
    <div
      ref={containerRef}
      role="alert"
      aria-live="polite"
      tabIndex={-1}
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-start',
        className,
      )}
    >
      <TriangleAlert className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
      {message ? (
        <>
          <p className="min-w-0 flex-1 text-sm font-semibold text-foreground">{message}</p>
          {onRetry ? (
            <Button
              ref={buttonRef}
              variant="outline"
              size="sm"
              className="min-h-[44px] shrink-0"
              onClick={onRetry}
            >
              {retryLabel}
            </Button>
          ) : null}
        </>
      ) : null}
    </div>
  )
}

export default ErrorBanner
