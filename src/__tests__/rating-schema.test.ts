/** Public rating request validation. */

import { COMMENTS_CONFIG } from '@/lib/comments-config'
import { CreateRatingSchema } from '@/lib/schemas'

describe('CreateRatingSchema', () => {
  it('accepts stars 1..5 and trims an optional review', () => {
    expect(CreateRatingSchema.parse({ stars: 1 })).toEqual({ stars: 1 })
    expect(CreateRatingSchema.parse({ stars: 5, review: '  جيد  ' })).toEqual({
      stars: 5,
      review: 'جيد',
    })
    expect(CreateRatingSchema.parse({ stars: 3, review: '   ' })).toEqual({
      stars: 3,
      review: '',
    })
  })

  it('rejects out-of-range or non-integer stars', () => {
    expect(CreateRatingSchema.safeParse({ stars: 0 }).success).toBe(false)
    expect(CreateRatingSchema.safeParse({ stars: 6 }).success).toBe(false)
    expect(CreateRatingSchema.safeParse({ stars: 3.5 }).success).toBe(false)
    expect(CreateRatingSchema.safeParse({}).success).toBe(false)
  })

  it('enforces the shared comment length limit on reviews', () => {
    expect(
      CreateRatingSchema.safeParse({ stars: 4, review: 'x'.repeat(COMMENTS_CONFIG.maxLength) })
        .success,
    ).toBe(true)
    expect(
      CreateRatingSchema.safeParse({ stars: 4, review: 'x'.repeat(COMMENTS_CONFIG.maxLength + 1) })
        .success,
    ).toBe(false)
  })
})
