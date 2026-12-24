/**
 * @jest-environment jsdom
 */
// Fresh Swiss ratings UI: real-data stars, gates, review editor, badge.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CommentCard } from '@/components/comments/comment-card'
import { RateReviewBar } from '@/components/rate-review-bar'

const mockUser = jest.fn()
const mockToast = jest.fn()
const mockPush = jest.fn()
const mockUseFetch = jest.fn()
const mockApiFetch = jest.fn()

jest.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: mockUser() }) }))
jest.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }))
jest.mock('@/hooks/use-fetch', () => ({ useFetch: (...args: unknown[]) => mockUseFetch(...args) }))
jest.mock('@/lib/api-client', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
  ApiError: class ApiError extends Error {
    status: number
    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  },
}))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: mockPush }) }))
jest.mock('@/components/comments/comment-header', () => ({
  CommentHeader: () => <div>header</div>,
}))
jest.mock('@/components/comments/comment-toolbar', () => ({ CommentToolbar: () => null }))
jest.mock('@/components/comments/comment-edit-box', () => ({ CommentEditBox: () => null }))
jest.mock('@/components/comments/reply-box', () => ({ ReplyBox: () => null }))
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
jest.mock('@/components/markdown-renderer', () => ({
  MarkdownRenderer: ({ content }: { content: string }) => <span>{content}</span>,
}))
jest.mock('@/components/report-button', () => ({ ReportButton: () => null }))

const member = { id: 'user-1', role: 'member', username: 'member' }

function barProps(overrides: Record<string, unknown> = {}) {
  return {
    slug: 'test-mod',
    name: 'تعريب تجريبي',
    rating: 0,
    ratingCount: 0,
    authorId: 'author-1',
    workflowStatus: 'PUBLISHED',
    onReadReviews: jest.fn(),
    ...overrides,
  }
}

function serverState(data: Record<string, unknown> | null) {
  mockUseFetch.mockReturnValue({ data: data ? { data } : null, loading: false, error: null })
}

beforeEach(() => {
  jest.clearAllMocks()
  mockUser.mockReturnValue(member)
  serverState({ rating: 0, ratingCount: 0, viewerRating: null, viewerReviewId: null })
})

describe('RateReviewBar (fresh Swiss rebuild)', () => {
  it('shows unfilled stars and no-ratings state with no recommend pill at zero', () => {
    const { container } = render(<RateReviewBar {...barProps()} />)
    expect(screen.getByText('لا تقييم بعد')).toBeTruthy()
    expect(screen.queryByText(/يوصي به/)).toBeNull()
    expect(container.querySelectorAll('.fill-primary')).toHaveLength(0)
    expect(screen.getByRole('radio', { name: 'قيّم بـ خمس نجوم' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'قيّم بـ نجمة واحدة' })).toBeTruthy()
  })

  it('fills stars from the real average only', () => {
    serverState({ rating: 4, ratingCount: 6, viewerRating: null, viewerReviewId: null })
    const { container } = render(<RateReviewBar {...barProps({ rating: 4, ratingCount: 6 })} />)
    expect(container.querySelectorAll('.fill-primary')).toHaveLength(4)
    expect(screen.getByText(/4\/5/)).toBeTruthy()
  })

  it('sends guests to login without calling the API', () => {
    mockUser.mockReturnValue(null)
    render(<RateReviewBar {...barProps()} />)
    fireEvent.click(screen.getByRole('radio', { name: 'قيّم بـ أربع نجوم' }))
    expect(mockPush).toHaveBeenCalledWith('/login')
    expect(mockApiFetch).not.toHaveBeenCalled()
  })

  it('blocks the author and hides the radiogroup when unpublished', () => {
    mockUser.mockReturnValue({ id: 'author-1', role: 'creator', username: 'author' })
    const { rerender } = render(<RateReviewBar {...barProps()} />)
    expect(screen.getByText('لا يمكنك تقييم تعريبك الخاص')).toBeTruthy()
    expect(
      (screen.getByRole('radio', { name: 'قيّم بـ خمس نجوم' }) as HTMLButtonElement).disabled,
    ).toBe(true)

    mockUser.mockReturnValue(member)
    rerender(<RateReviewBar {...barProps({ workflowStatus: 'SCHEDULED' })} />)
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.getByText('التقييم متاح بعد النشر')).toBeTruthy()
  })

  it('posts stars only (no review text) and rolls back on failure', async () => {
    serverState({ rating: 4, ratingCount: 4, viewerRating: 4, viewerReviewId: 'review-1' })
    mockApiFetch.mockRejectedValueOnce(new Error('boom'))
    render(<RateReviewBar {...barProps({ rating: 4, ratingCount: 4 })} />)
    fireEvent.click(screen.getByRole('radio', { name: 'قيّم بـ نجمتان' }))
    await waitFor(() => expect(mockToast).toHaveBeenCalled())
    expect(mockApiFetch).toHaveBeenCalledWith(
      '/api/mods/test-mod/rating',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ stars: 2 }) }),
    )
    // Rolled back to the viewer's previous 4-star rating.
    expect(
      screen.getByRole('radio', { name: 'قيّم بـ أربع نجوم' }).getAttribute('aria-checked'),
    ).toBe('true')
  })

  it('submits an optional review with counter and deletes only the review', async () => {
    serverState({ rating: 5, ratingCount: 1, viewerRating: 5, viewerReviewId: 'review-1' })
    mockApiFetch
      .mockResolvedValueOnce({
        data: { stars: 5, rating: 5, ratingCount: 1, viewerRating: 5, viewerReviewId: 'review-1' },
      })
      .mockResolvedValueOnce({ data: { success: true, viewerReviewId: null } })
    render(<RateReviewBar {...barProps({ rating: 5, ratingCount: 1 })} />)

    fireEvent.click(screen.getByRole('button', { name: 'عدّل مراجعتك' }))
    const box = screen.getByLabelText('مراجعتك (اختيارية)') as HTMLTextAreaElement
    expect(box.maxLength).toBe(2000)
    fireEvent.change(box, { target: { value: 'مراجعة جديدة' } })
    expect(screen.getByText(/12\/2000|١٢/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'حفظ المراجعة' }))
    await waitFor(() =>
      expect(mockApiFetch).toHaveBeenCalledWith(
        '/api/mods/test-mod/rating',
        expect.objectContaining({
          body: JSON.stringify({ stars: 5, review: 'مراجعة جديدة' }),
        }),
      ),
    )

    fireEvent.click(screen.getByRole('button', { name: 'عدّل مراجعتك' }))
    fireEvent.click(screen.getByRole('button', { name: 'حذف المراجعة' }))
    await waitFor(() =>
      expect(mockApiFetch).toHaveBeenCalledWith('/api/mods/test-mod/rating/review', {
        method: 'DELETE',
      }),
    )
    // Rating stays after review deletion.
    expect(
      screen.getByRole('radio', { name: 'قيّم بـ خمس نجوم' }).getAttribute('aria-checked'),
    ).toBe('true')
  })
})

describe('CommentCard review badge', () => {
  const baseComment = {
    id: 'c1',
    modId: 'm1',
    userId: 'user-1',
    text: 'نص المراجعة',
    likes: 3,
    dislikes: 0,
    isPinned: false,
    isHidden: false,
    isEdited: false,
    depth: 0,
    canReply: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    user: { id: 'user-1', username: 'member', avatarUrl: null },
  }

  function renderCard(rating: number | null) {
    return render(
      <CommentCard
        comment={{ ...baseComment, rating } as never}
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
  }

  it('renders the star badge only for review comments, thumbs-up only', () => {
    const { container, rerender } = renderCard(4)
    expect(screen.getByLabelText('تقييم المراجعة 4 من 5')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'إعجاب بالتعليق' })).toBeTruthy()
    expect(container.querySelector('.lucide-thumbs-down')).toBeNull()

    rerender(
      <CommentCard
        comment={{ ...baseComment, rating: null } as never}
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
    expect(screen.queryByLabelText(/تقييم المراجعة/)).toBeNull()
  })
})
