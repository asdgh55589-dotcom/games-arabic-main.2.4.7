/**
 * @jest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as React from 'react'

let mockPathname = '/platform/PS4'

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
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
  NotificationBell: () => <button type="button" aria-label="الإشعارات" />,
}))

import { Navbar } from '@/components/navbar'

const modsFor = (platform: string) => ({
  data: [
    {
      id: `${platform}-1`,
      slug: `${platform.toLowerCase()}-game-arabic`,
      name: `تعريب ${platform}`,
      thumbnailUrl: '',
      game: { name: `${platform} Game`, slug: 'g', platform },
    },
  ],
  pagination: { page: 1, limit: 7, total: 1, totalPages: 1 },
})

beforeEach(() => {
  mockPathname = '/platform/PS4'
  if (!window.matchMedia) {
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    })) as unknown as typeof window.matchMedia
  }
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith('/api/series')) {
      return {
        ok: true,
        json: async () => ({
          data: [
            {
              id: 's1',
              slug: 'resident-evil',
              name: 'Resident Evil',
              bannerUrl: 'https://example.com/re-banner.jpg',
              logoUrl: 'https://example.com/re-logo.png',
              isFeatured: true,
              isOfficial: false,
              modCount: 12,
              totalDownloads: 3400,
            },
            {
              id: 's2',
              slug: 'god-of-war',
              name: 'God of War',
              bannerUrl: '',
              logoUrl: '',
              isFeatured: false,
              isOfficial: true,
              modCount: 3,
              totalDownloads: 250,
            },
          ],
        }),
      } as unknown as Response
    }
    const platform = new URL(url, 'http://localhost').searchParams.get('platform') ?? 'PC'
    return { ok: true, json: async () => modsFor(platform) } as unknown as Response
  }) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

// jsdom has no PointerEvent constructor; attach pointerType manually.
function pointerDown(el: HTMLElement, pointerType: string) {
  const event = new window.MouseEvent('pointerdown', { bubbles: true })
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  fireEvent(el, event)
}

describe('navbar (batch 1.2)', () => {
  it('RTL DOM order: nav first, then search, login, logo last', () => {
    const { container } = render(<Navbar />)
    const header = container.querySelector('header')
    expect(header?.getAttribute('dir')).toBe('rtl')
    const nav = screen.getByRole('navigation', { name: 'التنقل الرئيسي' })
    const search = screen.getByRole('button', { name: 'ابحث عن تعريب' })
    const login = screen.getByRole('link', { name: /تسجيل الدخول/ })
    const logo = screen.getByRole('link', { name: 'Games Arabic home' })
    const order = [nav, search, login, logo]
    for (let i = 0; i < order.length - 1; i++) {
      expect(
        order[i].compareDocumentPosition(order[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
    // Primary items in the agreed order
    const labels = ['مكتبة التعريبات', 'الأخبار', 'الشروحات والأدوات', 'فرق التعريب', 'طلب تعريب']
    const items = labels.map((l) => screen.getByText(l))
    for (let i = 0; i < items.length - 1; i++) {
      expect(
        items[i].compareDocumentPosition(items[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('marks the current platform route with aria-current', () => {
    render(<Navbar />)
    expect(
      screen.getByRole('button', { name: /مكتبة التعريبات/ }).getAttribute('aria-current'),
    ).toBe('page')
  })

  it('opens a 3-level hierarchy: family -> generation -> actual localizations', async () => {
    render(<Navbar />)
    const trigger = screen.getByRole('button', { name: /مكتبة التعريبات/ })
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    // Collapsed start: only the families column renders until one is chosen.
    const family = await screen.findByRole('button', { name: /PlayStation/ })
    expect(family.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('button', { name: /PS4/ })).toBeNull()

    // Choosing a family opens the generations column; the current route stays
    // marked and every row keeps real game key art (never a flat fill).
    fireEvent.click(family)
    const ps4 = await screen.findByRole('button', { name: /PS4/ })
    expect(ps4.getAttribute('aria-current')).toBe('page')
    fireEvent.mouseEnter(ps4)
    expect(ps4.getAttribute('aria-pressed')).toBe('true')
    expect(ps4.querySelector('img')?.getAttribute('src')).toContain('platform-artwork%2Fps4.jpg')
    expect(ps4.textContent).toContain('تعريب')
    expect((ps4 as HTMLElement).style.boxShadow).toBe('')
    const ps2 = screen.getByRole('button', { name: /PS2/ }) as HTMLElement
    expect(ps2.querySelector('img')?.getAttribute('src')).toContain('platform-artwork%2Fps2.jpg')
    expect(ps2.textContent).toContain('تعريب')
    expect(ps2.style.boxShadow).toBe('')
    expect(ps2.className).toContain('min-h-[64px]')
    expect(family.className).toContain('min-h-[88px]')
    expect(family.querySelector('img')?.getAttribute('src')).toContain('platform-artwork%2F')

    // Choosing a generation opens the localizations column.
    fireEvent.click(ps4)
    const modLink = await screen.findByRole('link', { name: /تعريب PS4/ })
    expect(modLink.getAttribute('href')).toBe('/mod/ps4-game-arabic')
    expect(screen.getByRole('link', { name: 'عرض الكل' }).getAttribute('href')).toBe(
      '/platform/PS4',
    )
    // سلاسل التعريبات is its own top-bar nav item, not repeated in the panel.
    expect(screen.queryByRole('region', { name: 'سلاسل التعريبات' })).toBeNull()
    expect(
      screen
        .getAllByRole('link', { name: /سلاسل التعريبات/ })
        .some((l) => l.getAttribute('href') === '/series'),
    ).toBe(true)
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/mods?platform=PS4'),
      expect.anything(),
    )

    // Hovering another generation swaps L3 without navigating/closing.
    fireEvent.mouseEnter(screen.getByRole('button', { name: /PS1/ }))
    expect(await screen.findByRole('link', { name: /تعريب PS1/ })).toBeTruthy()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    // Hovering another family resets to its generations, then to its mods.
    fireEvent.mouseEnter(screen.getAllByRole('button', { name: /Xbox/ })[0])
    const x360 = await screen.findByRole('button', { name: /Xbox 360/ })
    fireEvent.mouseEnter(x360)
    expect(await screen.findByRole('link', { name: /تعريب X360/ })).toBeTruthy()
  })

  it('series live in the top bar; the library menu no longer repeats them', async () => {
    render(<Navbar />)
    const seriesLinks = screen.getAllByRole('link', { name: 'سلاسل التعريبات' })
    expect(seriesLinks.length).toBeGreaterThan(0)
    for (const link of seriesLinks) expect(link.getAttribute('href')).toBe('/series')

    const trigger = screen.getByRole('button', { name: /مكتبة التعريبات/ })
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement)
    await screen.findByRole('button', { name: /PlayStation/ })
    expect(screen.queryByRole('region', { name: 'سلاسل التعريبات' })).toBeNull()
    expect(screen.queryByRole('link', { name: /Resident Evil/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /God of War/ })).toBeNull()
    expect(screen.queryByRole('link', { name: 'عرض كل السلاسل' })).toBeNull()
    expect(
      screen
        .getAllByRole('link', { name: /سلاسل التعريبات/ })
        .some((l) => l.getAttribute('href') === '/series'),
    ).toBe(true)
  })

  it('mouse click after hover-open does not close; Escape closes and refocuses', async () => {
    render(<Navbar />)
    const trigger = screen.getByRole('button', { name: /مكتبة التعريبات/ })
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement)
    pointerDown(trigger, 'mouse')
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    fireEvent.keyDown(trigger, { key: 'Escape' })
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'))
    expect(document.activeElement).toBe(trigger)
  })

  it('touch/pen first tap opens despite compatibility mouseenter, second tap closes', () => {
    render(<Navbar />)
    const trigger = screen.getByRole('button', { name: /مكتبة التعريبات/ })
    const wrap = trigger.parentElement as HTMLElement
    // Realistic tap order: pointerdown -> pointerup -> mouseenter
    // (compatibility hover) -> mousedown -> mouseup -> click. The hover
    // must not open-then-toggle-shut on the first tap.
    for (const pointerType of ['touch', 'pen']) {
      pointerDown(trigger, pointerType)
      fireEvent.mouseEnter(wrap)
      fireEvent.click(trigger)
      expect(trigger.getAttribute('aria-expanded')).toBe('true')
      // Second tap: panel was open at pointerdown, so it closes.
      pointerDown(trigger, pointerType)
      fireEvent.mouseEnter(wrap)
      fireEvent.click(trigger)
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
    }
  })

  it('panel is a solid portalled group outside the header backdrop bar', async () => {
    const { container } = render(<Navbar />)
    const trigger = screen.getByRole('button', { name: /مكتبة التعريبات/ })
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement)
    const panel = await screen.findByRole('group', { name: 'مكتبة التعريبات حسب المنصة' })
    // Portalled to body: not nested in the header's backdrop-filter bar.
    expect(container.querySelector('header')?.contains(panel)).toBe(false)
    expect(document.body.contains(panel)).toBe(true)
    // Opaque surface: solid popover background, no backdrop blur.
    expect(panel.className).toContain('bg-popover')
    expect(panel.className).not.toContain('backdrop-blur')
    expect((panel as HTMLElement).style.backgroundColor).toBe('var(--popover)')
  })

  it('Escape closes from anywhere in the document and refocuses the trigger', async () => {
    render(<Navbar />)
    const trigger = screen.getByRole('button', { name: /مكتبة التعريبات/ })
    fireEvent.mouseEnter(trigger.parentElement as HTMLElement)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    ;(document.body as HTMLElement).focus?.()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'))
    expect(document.activeElement).toBe(trigger)
  })

  it('ArrowDown from trigger focuses the first family; arrows move across columns', async () => {
    render(<Navbar />)
    const trigger = screen.getByRole('button', { name: /مكتبة التعريبات/ })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowDown' })
    // Collapsed start: nothing is pressed yet, so the first family takes focus.
    await waitFor(() =>
      expect((document.activeElement as HTMLElement)?.getAttribute('data-library-col')).toBe('1'),
    )
    expect((document.activeElement as HTMLElement)?.textContent).toContain('PC')
    // RTL forward = ArrowLeft into the generations column
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft' })
    expect((document.activeElement as HTMLElement)?.getAttribute('data-library-col')).toBe('2')
    // RTL back = ArrowRight into the families column
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' })
    expect((document.activeElement as HTMLElement)?.getAttribute('data-library-col')).toBe('1')
  })

  it('mobile sheet drills L1 -> L2 -> L3 with back navigation', async () => {
    render(<Navbar />)
    fireEvent.click(screen.getByRole('button', { name: 'القائمة' }))
    const libraryToggle = await screen.findByRole('button', { name: /مكتبة التعريبات/ })
    fireEvent.click(libraryToggle)
    fireEvent.click(await screen.findByRole('button', { name: /PlayStation/ }))
    // Focus follows the drill instead of dropping to <body>.
    await waitFor(() =>
      expect((document.activeElement as HTMLElement)?.textContent).toContain('كل المنصات'),
    )
    fireEvent.click(await screen.findByRole('button', { name: /PS4/ }))
    await waitFor(() =>
      expect((document.activeElement as HTMLElement)?.textContent).toContain('PlayStation'),
    )
    const modLink = await screen.findByRole('link', { name: /تعريب PS4/ })
    expect(modLink.getAttribute('href')).toBe('/mod/ps4-game-arabic')
    expect(screen.getByRole('link', { name: /عرض كل تعريبات/ }).getAttribute('href')).toBe(
      '/platform/PS4',
    )
    // Back to generations, then back to families
    fireEvent.click(screen.getByRole('button', { name: /PlayStation/ }))
    expect(await screen.findByRole('button', { name: /PS5/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /كل المنصات/ }))
    expect(await screen.findByRole('button', { name: /Android/ })).toBeTruthy()
    // Series is reachable from the mobile sheet via its nav link.
    expect(
      screen
        .getAllByRole('link', { name: /سلاسل التعريبات/ })
        .some((l) => l.getAttribute('href') === '/series'),
    ).toBe(true)
  })
})
