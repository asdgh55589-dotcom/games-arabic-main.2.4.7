# PostHog (Product Analytics - consent-gated)

## What it's used for
Product analytics on BOTH runtimes. Nothing captures until consent exists; `getConsent()`
gates initialization (see `docs/frontend/data-fetching.md` providers note).

## Where it is used in the code
- `src/lib/analytics/posthog.ts` + `src/components/posthog-provider.tsx` - browser SDK
  (`posthog-js`): init with conservative flags (`capture_pageview: false`,
  `capture_pageleave: false`, `autocapture: false`); in `loaded`, `getConsent() === 'denied'`
  opts the client out so no events are captured
- `src/lib/analytics/posthog-server.ts` - server capture (`posthog-node`)
- Consent plumbing: `src/lib/consent.ts` + `src/components/consent-banner.tsx`

## Env var NAMES
- `NEXT_PUBLIC_POSTHOG_KEY` (+ `NEXT_PUBLIC_POSTHOG_HOST`) - browser; unset -> provider never initializes
- `POSTHOG_API_KEY` (+ `POSTHOG_HOST`) - server; unset -> no server capture

## Correct usage patterns
- Capture AFTER consent; keep default flags conservative (pageviews off).
- Server events via the node client only with key present; never cross-import the two.

## Pitfalls / limits / error handling
- Init is idempotent (`initialized` guard) - do not call twice.
- Consent must be checked at capture-time (users may deny later).
- Default host is app.posthog.com; EU projects set the host env.

## Testing / mocking locally
- Unset keys in tests; mock `posthog-js`/`posthog-node` modules.

## Official docs
https://posthog.com/docs
