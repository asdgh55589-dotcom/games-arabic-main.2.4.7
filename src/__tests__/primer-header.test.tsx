/**
 * @jest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import * as React from 'react'

jest.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('@/contexts/auth-context', () => ({
  useAuth: () => ({
    user: null,
    loading: false,
    error: null,
    refresh: jest.fn(),
    logout: jest.fn(),
  }),
}))
jest.mock('@/contexts/settings-context', () => ({
  useSettings: () => ({ settings: { site_name: 'GAMES ARABIC' }, loading: false, error: null }),
}))
jest.mock('@/components/notification-bell', () => ({
  NotificationBell: () => null,
}))

import { Navbar } from '@/components/navbar'

// Radix Tooltip (Primer icon-button tooltips) measures with ResizeObserver,
// which jsdom does not provide.
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

afterEach(cleanup)

describe('Primer top bar', () => {
  it('uses 32px icon buttons, overflow menu and Ctrl K hint', () => {
    render(<Navbar />)
    expect(screen.getByRole('button', { name: 'المزيد من الأقسام' })).toBeTruthy()
    expect(screen.getByText('Ctrl K')).toBeTruthy()
    for (const name of ['تسجيل الدخول', 'إنشاء حساب']) {
      const link = screen.getByRole('link', { name })
      expect(link.className).toContain('h-8')
      expect(link.className).toContain('rounded-md')
      expect(link.className).toContain('ga-focus-inset')
      expect(link.getAttribute('title')).toBeNull()
    }
    const search = screen.getByRole('button', { name: 'ابحث عن تعريب' })
    expect(search.className).toContain('h-8')
  })

  it('opens search with Ctrl+K', () => {
    render(<Navbar />)
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(screen.getByRole('dialog', { name: 'بحث التعريبات' })).toBeTruthy()
  })
})
