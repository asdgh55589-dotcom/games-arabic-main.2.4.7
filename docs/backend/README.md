# Backend

Server side of Games Arabic. Public catalog + admin + creator flows are all served by this
monolithic app - there is no separate backend service.

## Where backend code lives

| Location | What it is |
|---|---|
| `src/app/api/**/route.ts` | All HTTP API routes (Route Handlers). 378 route files in 41 groups (admin, auth, mods, storage, cron, realtime, ...) |
| `src/app/api/route.ts` | API index/health entry route |
| `src/lib/**` | Server-side modules (~120+): auth, api-response, rate-limit, redis, db, providers (email/telegram/storage), cron helpers, OpenAPI registry ... |
| `src/domain`, `src/application`, `src/infrastructure` | Notification Clean Architecture (see [notifications.md](./notifications.md)) |
| `src/proxy.ts` | Next 16 middleware (Edge) - see the Edge constraint below |
| `instrumentation.ts` | Next 16 boot hook: Sentry server config, process error handlers, Telegram webhook registration, Brevo sender verification, OTLP init (all fail-open) |
| `scripts/**` | Seeds, DB checks, load tests, vercel build glue |
| `workers/image-proxy` | Cloudflare Worker (edge image cache) - separate deploy, see `docs/WORKER-DEPLOY.md` |

## Runtime rules (non-negotiable)

- **Edge vs Node:** `src/proxy.ts` runs in the Edge runtime - NO Prisma, no Node-only imports.
  Everything there must fail-open with timeouts (Redis caches, Supabase session refresh).
- **Heavier server deps** (`@prisma/client`, `bcryptjs`, `exceljs`, `cloudinary`, `handlebars`,
  `@sentry/nextjs`, `@aws-sdk/client-s3`, `sharp`) are pinned in `serverExternalPackages`
  (next.config.ts). They must NEVER also appear in `experimental.optimizePackageImports` -
  Turbopack panics on the overlap (build FATAL).
- **Single response envelope + guards:** read [api-conventions.md](./api-conventions.md) before
  touching any route.
- **Migrations never run at request time.** `db:migrate:prod` (`prisma migrate deploy`) is a
  separate deploy step; the build only runs `prisma generate`.

## Convention docs (read before touching an area)

- [api-conventions.md](./api-conventions.md) - envelope (`ok`/`fail`), RFC 7807 problem details, zod, guards, rate limits, OpenAPI
- [database.md](./database.md) - Prisma + Neon connection rules, baseline counters, migrations
- [auth.md](./auth.md) - sessions, roles, Edge role cookie, MFA, session ledger, API keys
- [notifications.md](./notifications.md) - notification use-cases, channels, templates, cron
- [cron-jobs.md](./cron-jobs.md) - every `/api/cron/*` route + `ScheduledJob` machinery
- [uploads-media.md](./uploads-media.md) - image/file upload pipeline, provider split, quotas

External services (Redis, email, storage, search, analytics...): one file each in
`docs/services/` - see the index in `docs/README.md`.

## Observability

- `src/lib/logger.ts` - pino (JSON); `LOG_LEVEL` env; pretty only in dev.
- Errors -> `src/lib/error-reporting.ts` `reportError` -> Sentry when
  `SENTRY_DSN`/`NEXT_PUBLIC_SENTRY_DSN` are set (no-op otherwise). Never throw after logging.
- OTLP logs+metrics (e.g. OpenObserve) when `OTEL_EXPORTER_OTLP_ENDPOINT` is set - node runtime only.
- Lighthouse CI config: `lighthouserc.js` (`bun run lhci`).
- CI quality gate for notifications: `.github/workflows/notifications.yml` (scoped jest + tsc + biome on changed files).

## Deployment

`output: 'standalone'`; run `bun .next/standalone/server.js`. Options: Vercel
(`vercel.json` -> `scripts/vercel-build.ts`), Docker (Dockerfile, Bun alpine + postgresql17-client),
Caddy reverse proxy (Caddyfile). See `docs/DEPLOYMENT-CURRENT.md`. Migrations are a separate deploy step.
