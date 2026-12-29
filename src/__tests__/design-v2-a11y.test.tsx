/**
 * @jest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as React from 'react'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => React.createElement('img', props),
}))
jest.mock('@/hooks/use-notification-polling', () => ({
  useNotificationPolling: () => ({
    notifications: [],
    unreadCount: 3,
    isLoading: false,
    markAsRead: jest.fn(),
    markAllAsRead: jest.fn(),
  }),
}))
jest.mock('@/hooks/use-realtime-sync', () => ({ useRealtimeSync: () => {} }))
jest.mock('@/components/notification-dropdown', () => ({
  NotificationDropdown: () => <div id="notification-panel">panel</div>,
}))
jest.mock('@/contexts/bookmarks-context', () => ({
  useBookmarks: () => ({
    isBookmarked: () => false,
    toggleBookmark: jest.fn(),
    registerModIds: jest.fn(),
  }),
}))
jest.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: null }) }))
jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: jest.fn() }) }))
jest.mock('@/components/report-dialog', () => ({
  ReportDialog: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

import { ModCard } from '@/components/mod-card'
import { NotificationBell } from '@/components/notification-bell'
import type { ModSummary } from '@/lib/types'

// Radix Tooltip (Primer icon-button tooltips) measures with ResizeObserver,
// which jsdom does not provide.
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

afterEach(cleanup)

describe('notification bell (design v2 fix)', () => {
  it('labels the unread count, exposes expanded state, Escape closes and refocuses', () => {
    render(<NotificationBell currentUser={{ id: 'u1', username: 'momen' }} />)
    const bell = screen.getByRole('button', { name: 'الإشعارات، 3 غير مقروءة' })
    expect(bell.getAttribute('aria-haspopup')).toBe('true')
    expect(bell.getAttribute('aria-expanded')).toBe('false')
    expect(bell.getAttribute('aria-controls')).toBe('notification-panel')
    expect(screen.getByText('لديك 3 إشعارات غير مقروءة')).toBeTruthy()

    fireEvent.click(bell)
    expect(bell.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById('notification-panel')).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(bell.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(bell)
  })
})

describe('mod card stretched link (design v2 fix)', () => {
  it('keeps kebab and author as siblings, not nested in the card link', () => {
    const mod = {
      id: 'm1',
      slug: 'gta-v-arabic',
      name: 'تعريب GTA V',
      headline: 'تعريب GTA V',
      thumbnailUrl: '/x.jpg',
      imageUrl: '/x.jpg',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
      downloads: 10,
      views: 20,
      comments: 1,
      rating: 5,
      ratingCount: 2,
      game: { name: 'GTA V', platform: 'PC' },
      author: { username: 'momen', avatarUrl: null },
    } as unknown as ModSummary
    render(<ModCard mod={mod} />)

    const titleLink = screen.getByRole('link', { name: 'تعريب GTA V' })
    expect(titleLink.getAttribute('href')).toBe('/mod/gta-v-arabic')
    expect(titleLink.className).toContain('after:absolute')

    const author = screen.getByRole('link', { name: /momen/ })
    expect(author.getAttribute('href')).toBe('/profile/momen')
    expect(author.closest('a')).toBe(author)

    const kebab = screen.getByRole('button', { name: 'خيارات التعريب' })
    expect(kebab.closest('a')).toBeNull()
  })
})
