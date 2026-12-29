/**
 * @jest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type * as React from 'react'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), prefetch: jest.fn() }),
}))

jest.mock('@/contexts/auth-context', () => ({
  useAuth: () => ({ user: null, loading: false }),
}))

jest.mock('@/contexts/bookmarks-context', () => ({
  useBookmarks: () => ({
    isBookmarked: () => false,
    toggleBookmark: jest.fn(),
    registerModIds: jest.fn(),
  }),
}))

jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: jest.fn() }),
}))

jest.mock('@/components/report-dialog', () => ({
  ReportDialog: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

// Jest has no CSS-module mapper in this repo; stub the homepage module.
jest.mock(
  '../components/home/home.module.css',
  () =>
    new Proxy(
      {},
      {
        get: (_target, prop) => (typeof prop === 'string' ? prop : undefined),
      },
    ),
  { virtual: true },
)

import { HeroSlider } from '@/components/hero-slider'
import { HomeGameCard } from '@/components/home/home-game-card'
import {
  HomePlatformSection,
  HomeSeriesSection,
  HomeTeamsSection,
} from '@/components/home/home-sections'
import { getPlatformIdentity } from '@/components/home/platform-identity'
import type { ModSummary } from '@/lib/types'

const mod = (overrides: Partial<ModSummary> = {}): ModSummary =>
  ({
    id: 'm1',
    slug: 'witcher-3-arabic',
    name: 'تعريب The Witcher 3',
    headline: 'تعريب The Witcher 3 كاملاً',
    summary: '',
    thumbnailUrl: '/platform-artwork/pc.jpg',
    imageUrl: '/platform-artwork/pc.jpg',
    galleryUrls: '',
    version: '1.2',
    fileSize: '450 MB',
    fileFormat: 'zip',
    downloads: 12345,
    endorsements: 678,
    views: 90000,
    comments: 12,
    rating: 4.8,
    ratingCount: 120,
    tags: '',
    series: 'The Witcher',
    translationTeam: 'فريق الحلم المتجدد',
    translationType: 'unofficial',
    isFeatured: false,
    isTrending: false,
    isLatest: true,
    releaseDate: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    createdAt: '2026-12-01T00:00:00.000Z',
    author: { id: 'u1', username: 'momen', avatarUrl: '' },
    game: { name: 'The Witcher 3: Wild Hunt', slug: 'witcher-3', platform: 'PC' },
    category: null,
    ...overrides,
  }) as ModSummary

afterEach(() => cleanup())

describe('platform identity', () => {
  it('gives every PlayStation generation a distinct gradient and artwork', () => {
    const gens = ['PS1', 'PS2', 'PS3', 'PS4', 'PS5'].map((k) => getPlatformIdentity(k))
    expect(new Set(gens.map((g) => g.gradientFrom)).size).toBe(5)
    expect(new Set(gens.map((g) => g.artwork)).size).toBe(5)
  })

  it('keeps Xbox, Switch and Android identities distinct', () => {
    expect(getPlatformIdentity('X360').labelAr).toContain('إكس بوكس')
    expect(getPlatformIdentity('NS').artwork).toBe('/platform-artwork/ns.jpg')
    expect(getPlatformIdentity('ANDROID').gradientFrom).not.toBe(
      getPlatformIdentity('X360').gradientFrom,
    )
  })
})

describe('HomeGameCard', () => {
  it('shows cover, clear name, platform badge, team and date', () => {
    render(<HomeGameCard mod={mod()} />)
    expect(screen.getByRole('link', { name: 'تعريب The Witcher 3 كاملاً' })).toBeTruthy()
    expect(screen.getByText('PC')).toBeTruthy()
    expect(screen.getAllByText('فريق الحلم المتجدد').length).toBeGreaterThan(0)
  })

  it('reveals extra specs through the touch/keyboard toggle', () => {
    render(<HomeGameCard mod={mod()} />)
    const toggle = screen.getByRole('button', { name: /عرض مواصفات/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('450 MB')).toBeTruthy()
    expect(screen.getByText('The Witcher')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'عرض التعريب' })).toBeTruthy()
  })
})

describe('HomePlatformSection', () => {
  it('renders the section identity background and view-all link', () => {
    render(
      <HomePlatformSection
        section={{
          id: '4',
          slug: 'ps4',
          name: 'PS4 ARABIC',
          nameEn: 'PS4 Arabic',
          key: 'PS4',
          icon: 'PlayStationIcon',
          color: '#0070D1',
          order: 4,
        }}
        mods={[mod({ game: { name: 'Horizon', slug: 'horizon', platform: 'PS4' } })]}
        loading={false}
        showSkeleton={false}
        limit={10}
        variant="desktop"
      />,
    )
    expect(screen.getByRole('heading', { name: 'PS4 ARABIC' })).toBeTruthy()
    expect(screen.getByText(/تعريبات بلايستيشن 4/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /عرض الكل/ }).getAttribute('href')).toBe(
      '/platform/PS4',
    )
  })

  it('shows the empty line when a section has no mods', () => {
    render(
      <HomePlatformSection
        section={{
          id: '9',
          slug: 'android',
          name: 'ANDROID ARABIC',
          nameEn: 'Android Arabic',
          key: 'ANDROID',
          icon: 'Smartphone',
          color: '#3DDC84',
          order: 9,
        }}
        mods={[]}
        loading={false}
        showSkeleton={false}
        limit={3}
        variant="mobile"
      />,
    )
    expect(screen.getByText('لا توجد تعريبات في هذا القسم بعد')).toBeTruthy()
  })
})

describe('series and teams are distinct from game cards', () => {
  it('renders series as an editorial index with counts', () => {
    render(
      <HomeSeriesSection
        series={[
          {
            name: 'God of War',
            slug: 'god-of-war',
            count: 8,
            downloads: 5000,
            endorsements: 90,
            thumbnailUrl: '/platform-artwork/ps5.jpg',
          },
        ]}
        loading={false}
        variant="desktop"
      />,
    )
    expect(screen.getByRole('heading', { name: /سلاسل التعريبات/ })).toBeTruthy()
    expect(screen.getByText('God of War')).toBeTruthy()
    expect(screen.getByText(/8 تعريب/)).toBeTruthy()
  })

  it('renders teams with logo-forward cards and a retryable error', () => {
    const onRetry = jest.fn()
    const { rerender } = render(
      <HomeTeamsSection teams={[]} teamsError="boom" onRetry={onRetry} variant="desktop" />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }))
    expect(onRetry).toHaveBeenCalled()
    rerender(
      <HomeTeamsSection
        teams={[
          { id: 't1', slug: 'dream', name: 'فريق الحلم', logoUrl: '', bannerUrl: '', modCount: 42 },
        ]}
        variant="desktop"
      />,
    )
    expect(screen.getByText('فريق الحلم')).toBeTruthy()
    expect(screen.getByText(/42 تعريب/)).toBeTruthy()
  })
})

describe('HeroSlider', () => {
  it('shows the Arabic title, localization info, CTA and indicators', async () => {
    render(
      <HeroSlider slides={[mod(), mod({ id: 'm2', slug: 'gow', headline: 'تعريب God of War' })]} />,
    )
    expect(screen.getByRole('heading', { name: 'تعريب The Witcher 3 كاملاً' })).toBeTruthy()
    expect(screen.getByText('فريق الحلم المتجدد')).toBeTruthy()
    expect(screen.getByRole('link', { name: /عرض التعريب/ }).getAttribute('href')).toBe(
      '/mod/witcher-3-arabic',
    )
    expect(screen.getByRole('tab', { name: /الشريحة 2/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'الشريحة التالية' }))
    expect(await screen.findByRole('heading', { name: 'تعريب God of War' })).toBeTruthy()
  })
})
