/**
 * @jest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import * as React from 'react'

const push = jest.fn()
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}))
jest.mock('next/image', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => React.createElement('img', props),
}))

import { SearchBox } from '@/components/search-box'

const result = {
  data: {
    mods: [
      {
        id: '1',
        slug: 'gta-v-arabic',
        name: 'GTA V تعريب',
        thumbnailUrl: '/x.jpg',
        downloads: 10,
        game: { name: 'GTA V', platform: 'PC' },
      },
    ],
    games: [{ id: '2', name: 'GTA V', slug: 'gta-v', platform: 'PC' }],
    teams: [],
    users: [],
  },
}

afterEach(() => {
  cleanup()
  jest.clearAllMocks()
})

describe('smart search overlay (Batch 1.3)', () => {
  it('shows live results from the existing search API and Enter opens the active row', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => result }) as never
    render(<SearchBox variant="overlay" autoFocus />)
    const input = screen.getByLabelText('ابحث عن تعريب')
    fireEvent.change(input, { target: { value: 'gta' } })
    expect(screen.getByText(/جارٍ البحث/)).toBeTruthy()
    expect((await screen.findAllByRole('option')).length).toBe(2)
    expect(global.fetch).toHaveBeenCalledWith(
      '/api/search?q=gta&limit=5',
      expect.objectContaining({ signal: expect.anything() }),
    )
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(push).toHaveBeenCalledWith('/games/gta-v'))
  })

  it('clicking a result closes the overlay via onNavigate', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => result }) as never
    const onNavigate = jest.fn()
    render(<SearchBox variant="overlay" onNavigate={onNavigate} />)
    fireEvent.change(screen.getByLabelText('ابحث عن تعريب'), { target: { value: 'gta' } })
    const options = await screen.findAllByRole('option')
    fireEvent.click(options[0])
    expect(onNavigate).toHaveBeenCalled()
  })

  it('shows an error state when the API fails and Escape closes the overlay', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500 }) as never
    const onClose = jest.fn()
    render(<SearchBox variant="overlay" onClose={onClose} />)
    const input = screen.getByLabelText('ابحث عن تعريب')
    fireEvent.change(input, { target: { value: 'xyz' } })
    expect(await screen.findByRole('alert')).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('shows the settled empty state, not a flash while loading', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { mods: [], games: [], teams: [], users: [] } }),
    }) as never
    render(<SearchBox variant="overlay" />)
    fireEvent.change(screen.getByLabelText('ابحث عن تعريب'), { target: { value: 'zzzz' } })
    expect(await screen.findByText(/لا توجد نتائج/)).toBeTruthy()
  })

  it('dims stale results with a visible loading/error strip and no stale footer count', async () => {
    let rejectSecond: (e: Error) => void = () => {}
    global.fetch = jest.fn((url: string) => {
      if (url.includes('q=gta&')) return Promise.resolve({ ok: true, json: async () => result })
      if (url.includes('q=gta2'))
        return new Promise((_resolve, reject) => {
          rejectSecond = reject
        })
      return Promise.resolve({ ok: true, json: async () => ({ data: { queries: [] } }) })
    }) as never
    render(<SearchBox variant="overlay" />)
    const input = screen.getByLabelText('ابحث عن تعريب')
    fireEvent.change(input, { target: { value: 'gta' } })
    expect((await screen.findAllByRole('option')).length).toBe(2)
    expect(screen.getByText(/عرض كل النتائج.*\(2\)/)).toBeTruthy()

    // Query changes: previous rows are stale until the new fetch settles.
    fireEvent.change(input, { target: { value: 'gta2' } })
    expect(screen.getByText(/جارٍ تحديث نتائج/)).toBeTruthy()
    expect(screen.queryByText(/عرض كل النتائج.*\(2\)/)).toBeNull()
    expect(screen.getByRole('status')).toBeTruthy()
    expect(screen.getAllByRole('option').length).toBe(2)

    await waitFor(() =>
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/search?q=gta2&limit=5',
        expect.objectContaining({ signal: expect.anything() }),
      ),
    )
    rejectSecond(new Error('boom'))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryByText(/\(2\)/)).toBeNull()
  })
})
