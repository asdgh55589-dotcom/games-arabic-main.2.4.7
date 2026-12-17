'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { clearFetchCache, useFetch } from '@/hooks/use-fetch'
import { apiFetch } from '@/lib/api-client'

export interface ModRatingState {
  rating: number
  ratingCount: number
  viewerRating: number | null
  viewerReviewId: string | null
}

interface RatingResponse {
  data: ModRatingState
}

interface SaveRatingResponse {
  data: ModRatingState & { stars?: number }
}

function optimisticState(current: ModRatingState, stars: number): ModRatingState {
  const previousViewerRating = current.viewerRating
  const previousTotal = current.rating * current.ratingCount
  const nextCount = previousViewerRating === null ? current.ratingCount + 1 : current.ratingCount
  const nextTotal =
    previousViewerRating === null
      ? previousTotal + stars
      : previousTotal - previousViewerRating + stars

  return {
    ...current,
    rating: nextCount > 0 ? nextTotal / nextCount : 0,
    ratingCount: nextCount,
    viewerRating: stars,
  }
}

/**
 * Viewer-specific rating state for a mod detail page.
 *
 * The mod payload provides the public average for the first paint. This hook
 * then reconciles with the dedicated rating GET so per-user data never enters
 * the cached mod response. Writes are optimistic and roll back on failure.
 */
export function useModRating(
  slug: string,
  initial: Pick<ModRatingState, 'rating' | 'ratingCount'>,
) {
  const url = slug ? `/api/mods/${slug}/rating` : null
  const { data, loading, error, refetch } = useFetch<RatingResponse>(url, [slug], {
    staleMs: 30_000,
  })
  const [state, setState] = useState<ModRatingState>({
    rating: initial.rating,
    ratingCount: initial.ratingCount,
    viewerRating: null,
    viewerReviewId: null,
  })
  const [saving, setSaving] = useState(false)
  const stateRef = useRef(state)
  stateRef.current = state

  useEffect(() => {
    setState({
      rating: initial.rating,
      ratingCount: initial.ratingCount,
      viewerRating: null,
      viewerReviewId: null,
    })
  }, [slug, initial.rating, initial.ratingCount])

  useEffect(() => {
    if (data?.data) setState(data.data)
  }, [data])

  const saveRating = useCallback(
    async (stars: number, review?: string) => {
      if (!url || saving) return stateRef.current
      const snapshot = stateRef.current
      const trimmedReview = review?.trim()
      setSaving(true)
      setState(optimisticState(snapshot, stars))
      try {
        const result = await apiFetch<SaveRatingResponse>(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            stars,
            ...(trimmedReview ? { review: trimmedReview } : {}),
          }),
        })
        const nextState: ModRatingState = {
          rating: result.data.rating,
          ratingCount: result.data.ratingCount,
          viewerRating: result.data.viewerRating,
          viewerReviewId: result.data.viewerReviewId,
        }
        setState(nextState)
        clearFetchCache(url)
        return nextState
      } catch (err) {
        setState(snapshot)
        throw err
      } finally {
        setSaving(false)
      }
    },
    [saving, url],
  )

  return {
    ...state,
    loading,
    error,
    saving,
    saveRating,
    refetch,
  }
}
