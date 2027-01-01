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
  it('uses 36px ghost icon buttons, overflow menu and Ctrl K hint', () => {
    render(<Navbar />)
    expect(screen.getByRole('button', { name: 'المزيد من الأقسام' })).toBeTruthy()
    expect(screen.getByText('Ctrl K')).toBeTruthy()
    for (const name of ['تسجيل الدخول', 'إنشاء حساب']) {
      const link = screen.getByRole('link', { name })
      expect(link.className).toContain('h-9')
      expect(link.className).toContain('w-9')
      expect(link.className).toContain('rounded-md')
      expect(link.className).toContain('ga-focus-inset')
      expect(link.getAttribute('title')).toBeNull()
    }
    const register = screen.getByRole('link', { name: 'إنشاء حساب' })
    expect(register.className).toContain('bg-transparent')
    expect(register.className).not.toContain('border')
    const login = screen.getByRole('link', { name: 'تسجيل الدخول' })
    expect(login.className).toContain('bg-transparent')
    expect(login.className).toContain('hover:bg-white/[0.08]')
    const search = screen.getByRole('button', { name: 'ابحث عن تعريب' })
    expect(search.className).toContain('h-9')
  })

  it('الأخبار is uncompressed with a clear active state; search sits by create-account', () => {
    render(<Navbar />)
    // pathname is '/' in this suite, so الأخبار is the current page.
    const news = screen.getByRole('link', { name: 'الأخبار' })
    expect(news.getAttribute('aria-current')).toBe('page')
    expect(news.className).toContain('shrink-0')
    expect(news.className).toContain('whitespace-nowrap')
    expect(news.className).toContain('px-3.5')
    // Active = filled surface + 2px accent underline, not color alone.
    expect(news.className).toContain('bg-white/[0.09]')
    expect(news.className).toContain('shadow-[inset_0_-2px_0_var(--ga-accent-text)]')
    expect(news.className).toContain('h-9')

    // Search is pushed to the account end of the bar (justify-end in RTL),
    // immediately before the bell/create-account/login cluster in DOM order.
    const search = screen.getByRole('button', { name: 'ابحث عن تعريب' })
    const searchWrap = search.parentElement?.parentElement as HTMLElement
    expect(searchWrap.className).toContain('justify-end')
    expect(searchWrap.className).not.toContain('justify-center')
    const register = screen.getByRole('link', { name: 'إنشاء حساب' })
    expect(search.compareDocumentPosition(register) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('سلاسل التعريبات is a primary nav section beside طلب تعريب', () => {
    render(<Navbar />)
    const series = screen.getByRole('link', { name: 'سلاسل التعريبات' })
    expect(series.getAttribute('href')).toBe('/series')
    const request = screen.getByRole('link', { name: 'طلب تعريب' })
    expect(series.compareDocumentPosition(request) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('opens search with Ctrl+K', () => {
    render(<Navbar />)
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true })
    expect(screen.getByRole('dialog', { name: 'بحث التعريبات' })).toBeTruthy()
  })
})
