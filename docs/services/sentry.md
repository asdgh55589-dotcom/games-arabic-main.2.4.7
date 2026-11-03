# Sentry (Error Tracking)

## What it's used for
Error/perf tracking via `@sentry/nextjs` v10 across browser, server and edge. Empty DSNs ->
fully disabled (no-op) - safe local default.

## Where it is used in the code
- Configs: `sentry.client.config.ts`, `sentry.server.config.ts`, `sentry.edge.config.ts`
- Boot: `instrumentation.ts` loads server config (node runtime) + installs process-level
  handlers (`handleUnhandledRejection` / `handleUncaughtException`, never process.exit)
- `next.config.ts` - wrapped by `withSentryConfig(...)` using `SENTRY_ORG`/`SENTRY_PROJECT`
  for source-map upload; `sourcemaps.deleteSourcemapsAfterUpload: true`
  (NOTE: `hideSourceMaps` does not exist in v10)
- Shared reporting API: `src/lib/error-reporting.ts` -> `reportError(err, context)` - used for
  pipeline failures (OTLP/telegram/etc.), route 500s logging, not user messages

## Env var NAMES
- `NEXT_PUBLIC_SENTRY_DSN` (empty -> no browser events)
- `SENTRY_DSN` (empty -> no server/edge events)
- `SENTRY_ORG` / `SENTRY_PROJECT` (source-map upload; optional)

## Correct usage patterns
- Route handlers: log via `reportError` + generic client message; never leak raw `err.message`.
- Keep `@sentry/nextjs` in `serverExternalPackages` (next.config.ts pinned); do not add it to
  `optimizePackageImports` (Turbopack conflict).

## Pitfalls / limits / error handling
- `reportError` must never throw after itself (uses try/catch around relies).
- Instrumentation global handlers run ONLY if installed once (globalThis guard).

## Testing / mocking locally
- Leave DSNs empty locally; `src/lib/error-reporting.ts` no-ops. Tests assert the seam exists
  rather than network calls.

## Official docs
https://docs.sentry.io/platforms/javascript/guides/nextjs/
