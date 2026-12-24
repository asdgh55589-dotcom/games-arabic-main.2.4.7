# Data Fetching & Client State

## The one fetch primitive: useFetch (src/hooks/use-fetch.ts)

```ts
const { data, loading, error, showSkeleton } = useFetch<Shape>(
  url | null,        // null = don't fetch
  deps,              // refetch deps
  { staleMs },       // optional SWR-style cache window
)
```

- Module-level response cache per URL; seeded remounts avoid skeleton flash.
- `clearFetchCache(url?)` - invalidation seam (also used by tests).
- AbortController cleanup + delayed-skeleton behavior built in.
- Internally `fetch`es the app's own API routes and reads the `{ data }` envelope - see
  `docs/backend/api-conventions.md`.

## Contexts (src/contexts/)

| Context | Purpose |
|---|---|
| `auth-context.tsx` | Session user, login state, role helpers |
| `bookmarks-context.tsx` | Bookmark list for the user |
| `settings-context.tsx` | Site settings (grep for keys before creating new ones) |

## Realtime & polling

- **SSE:** `src/app/api/realtime/stream/route.ts` serves `text/event-stream`; consumed via
  `src/hooks/use-realtime-sync.ts`.
- **Polling:** `src/hooks/use-notification-polling.ts` for notification list upkeep.

## Explicit NON-goals (verified across src/)

- **No zustand, no @tanstack/react-query** - neither is imported anywhere nor declared in
  `package.json` (older docs claim otherwise; they are wrong). Do not introduce either without
  asking the owner; use `useFetch` + contexts.

## Related libs (declared, used in views)

`react-hook-form` + `zod` (+ `@hookform/resolvers`) for forms; `date-fns`; `@tanstack/react-table`
for data grids (tables != state manager); `ofetch` if used by lower-level api helpers
(`src/lib/api-client.ts`).

## Testing notes

Component/data tests live in `src/__tests__/` (Jest + Testing Library, jsdom). Mock `useFetch`
or put fixtures behind it instead of mocking global fetch when possible -
`clearFetchCache()` resets the cache between tests.

## Direct fetch inventory (2026-12-18 remediation Batch 4)

`fetch(` appears in components/views ~243 times (447 across all src at
audit time). Migration rule, progressive, no big-bang rewrite:
- GET data for rendering -> `useFetch` (envelope, cache, abort, skeleton).
- Mutations from event handlers -> `apiFetch` (`src/lib/api-client.ts`),
  which throws `ApiError` with the server envelope message; callers keep
  their existing toast/error UI unchanged.
- Keep raw `fetch` only for: streaming/SSE, FormData uploads with progress,
  keepalive beacons, and non-JSON responses.
Batch 4 migrated `leave-team-button.tsx` as the reference slice; remaining
sites migrate when their file is touched for other approved work.

## Mod ratings

`RateReviewBar` reads `GET /api/mods/[slug]/rating` via `useFetch` (average, count,
viewer rating/review id) and mutates via `apiFetch`: `POST` the same route
(`{ stars }`, or `{ stars, review }` for the optional written review) and
`DELETE /api/mods/[slug]/rating/review` to remove only the review. Changing stars
sends no review text, so an existing review is kept and never marked edited.
