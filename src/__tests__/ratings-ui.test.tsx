/**
 * @jest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CommentCard } from '@/components/comments/comment-card'
import { RateReviewBar } from '@/components/rate-review-bar'
import type { ModCommentType } from '@/lib/types'

const mockPush = jest.fn()
const mockToast = jest.fn()
const mockApiFetch = jest.fn()
const mockRefetch = jest.fn()

let mockUser: { id: string; role: string } | null = null
let mockFetchData: unknown = null

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}))

jest.mock('@/contexts/auth-context', () => ({
  useAuth: () => ({ user: mockUser }),
}))

jest.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}))

jest.mock('@/hooks/use-fetch', () => ({
  clearFetchCache: jest.fn(),
  useFetch: () => ({
    data: mockFetchData,
    loading: false,
    error: null,
    showSkeleton: false,
    refetch: mockRefetch,
  }),
}))

jest.mock('@/lib/api-client', () => {
  class ApiError extends Error {
    status: number
    constructor(message: string, status: number) {
      super(message)
      this.name = 'ApiError'
      this.status = status
    }
  }
  return {
    ApiError,
    apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  }
})

jest.mock('@/components/report-button', () => ({
  ReportButton: () => null,
}))

jest.mock('@/components/markdown-renderer', () => ({
  MarkdownRenderer: ({ content }: { content: string }) => <div>{content}</div>,
}))

jest.mock('@/components/comments/use-comment-actions', () => ({
  useCommentActions: () => ({
    isEditing: false,
    editText: '',
    setEditText: jest.fn(),
    saving: false,
    handleEdit: jest.fn(),
    deleteOpen: false,
    setDeleteOpen: jest.fn(),
    requestDelete: jest.fn(),
    confirmDelete: jest.fn(),
    startEditing: jest.fn(),
    cancelEditing: jest.fn(),
  }),
}))

function ratingData(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      rating: 0,
      ratingCount: 0,
      viewerRating: null,
      viewerReviewId: null,
      ...overrides,
    },
  }
}

function renderBar() {
  return render(
    <RateReviewBar
      slug="c3-test-mod"
      name="C3 Test Mod"
      rating={0}
      ratingCount={0}
      onReadReviews={jest.fn()}
    />,
  )
}

beforeEach(() => {
  jest.clearAllMocks()
  mockUser = null
  mockFetchData = ratingData()
})

afterEach(() => cleanup())

describe('RateReviewBar', () => {
  it('shows stars and the no-ratings state', () => {
    renderBar()
    expect(screen.getAllByRole('radio')).toHaveLength(5)
    expect(screen.getByText('لا توجد تقييمات بعد')).toBeTruthy()
  })

  it('sends guests to login when they click a star', () => {
    renderBar()
    fireEvent.click(screen.getByLabelText('قيّم 4 نجوم'))
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'تسجيل الدخول مطلوب' }))
    expect(mockPush).toHaveBeenCalledWith('/login')
    expect(mockApiFetch).not.toHaveBeenCalled()
  })

  it('updates optimistically and rolls back on failure', async () => {
    mockUser = { id: 'user-a', role: 'member' }
    let rejectSave: (err: Error) => void = () => {}
    mockApiFetch.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectSave = reject
      }),
    )
    renderBar()
    const star4 = screen.getByLabelText('قيّم 4 نجوم')
    fireEvent.click(star4)
    await waitFor(() => expect(star4.getAttribute('aria-checked')).toBe('true'))
    rejectSave(new Error('network'))
    await waitFor(() => expect(star4.getAttribute('aria-checked')).toBe('false'))
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'تعذر حفظ التقييم' }))
  })

  it('clears hover preview on leave and after a failed save', async () => {
    mockUser = { id: 'u1', role: 'member' }
    mockFetchData = { rating: 2, ratingCount: 1, viewerRating: null, viewerReviewId: null }
    mockApiFetch.mockRejectedValueOnce(new Error('boom'))
    const { container } = renderBar()
    const star5 = screen.getByLabelText('قيّم 5 نجوم')
    const group = screen.getByRole('radiogroup')

    fireEvent.mouseEnter(star5)
    expect(container.querySelectorAll('.fill-primary')).toHaveLength(5)
    fireEvent.mouseLeave(group)
    expect(container.querySelectorAll('.fill-primary')).toHaveLength(0)

    fireEvent.mouseEnter(star5)
    fireEvent.click(star5)
    await waitFor(() => expect(star5.getAttribute('aria-checked')).toBe('false'))
    expect(container.querySelectorAll('.fill-primary')).toHaveLength(0)
  })

  it('submits an optional review with the existing stars', async () => {
    mockUser = { id: 'user-a', role: 'member' }
    mockFetchData = ratingData({ rating: 4, ratingCount: 1, viewerRating: 4 })
    mockApiFetch.mockResolvedValue({
      data: { rating: 4, ratingCount: 1, viewerRating: 4, viewerReviewId: 'review-1' },
    })
    renderBar()
    fireEvent.click(screen.getByText('أضف مراجعة'))
    expect(screen.getByText('0 / 2000')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('اكتب مراجعتك عن التعريب...'), {
      target: { value: 'مراجعة جيدة' },
    })
    fireEvent.click(screen.getByText('إرسال المراجعة'))
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalled())
    expect(mockApiFetch.mock.calls[0][1].body).toContain('مراجعة جيدة')
    await waitFor(() =>
      expect(screen.queryByPlaceholderText('اكتب مراجعتك عن التعريب...')).toBeNull(),
    )
  })

  it('supports arrow-key focus movement in the radiogroup', async () => {
    mockUser = { id: 'user-a', role: 'member' }
    mockApiFetch.mockResolvedValue({
      data: { rating: 2, ratingCount: 1, viewerRating: 2, viewerReviewId: null },
    })
    renderBar()
    const star1 = screen.getByLabelText('قيّم نجمة واحدة')
    const star2 = screen.getByLabelText('قيّم نجمتين')
    star1.focus()
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(star2)
    fireEvent.click(document.activeElement as HTMLElement)
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalled())
  })
})

describe('CommentCard rating badge', () => {
  it('renders the rating badge when a comment has a rating', () => {
    const comment: ModCommentType = {
      id: 'comment-1',
      modId: 'mod-1',
      userId: 'user-b',
      guestName: '',
      guestAvatar: null,
      parentId: null,
      text: 'مراجعة ممتازة',
      likes: 0,
      isPinned: false,
      isEdited: false,
      depth: 0,
      canReply: true,
      rating: 4,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      user: { id: 'user-b', username: 'reviewer', avatarUrl: null },
      replyCount: 0,
    }

    render(
      <CommentCard
        comment={comment}
        depth={0}
        likedIds={new Set()}
        replyingTo={null}
        replyText=""
        setReplyText={jest.fn()}
        currentUser={null}
        onLike={jest.fn()}
        onReply={jest.fn()}
        onSubmitReply={jest.fn()}
        onCancelReply={jest.fn()}
        onRefresh={jest.fn()}
        replyRef={{ current: null }}
      />,
    )

    expect(screen.getByLabelText('تقييم المراجعة 4 من 5')).toBeTruthy()
    expect(screen.getByText('4/5')).toBeTruthy()
  })
})
