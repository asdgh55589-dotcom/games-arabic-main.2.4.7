# Documentation Index

Welcome to the Games Arabic project documentation. Root **AGENTS.md** routes agents here; this
index lists every doc, classified. Descriptions are one-liners - trust code first, ask the
owner if something contradicts it. Last full sweep (inventory + icons): 2026-11.

Classifications: **CURRENT** = matches today's code (still verify against the code).
**LEGACY** = bannered "> LEGACY / MAY BE OUTDATED" - never instructions. **HISTORICAL** =
record of a past action/report, not behavior. Code wins over everything.

## Agent docs - backend (`docs/backend/`)

| Doc | What it covers |
|---|---|
| backend/README.md | Server architecture: src map, API surface, layering, runtime rules |
| backend/api-conventions.md | Response envelope (RFC 7807 problem details), zod validation, guards, rate limits, OpenAPI/Scalar |
| backend/database.md | Prisma 6 + Neon URLs, singleton client, counter baselines + thumbsdown semantics, migrations |
| backend/auth.md | Supabase OAuth + sessions, roles, Edge role cookie, MFA/TOTP, session ledger, API keys, Discord policy |
| SECURITY.md | Security model, CSRF, rate limits, upload/SSRF rules, cron secrets, rotation checklist, incident steps |
| backend/notifications.md | Clean-Architecture notification system: domain/application/infrastructure, channels, templates |
| backend/cron-jobs.md | All `/api/cron/*` endpoints + `ScheduledJob` work + CRON_SECRET |
| backend/uploads-media.md | Upload pipeline: FreeImage/Cloudinary/Internet Archive, quotas, image health |

## Agent docs - frontend (`docs/frontend/`)

| Doc | What it covers |
|---|---|
| frontend/README.md | App Router map, views, AppShell, providers, RTL Arabic-first |
| frontend/data-fetching.md | `useFetch` contract, contexts, SSE stream, polling hooks, no-zustand/no-react-query rule |
| frontend/components.md | shadcn/ui primitives, component org, hooks catalog, forms/editors |
| frontend/routing-seo.md | File routes, legacy `?view=` 301 redirects, sitemap/robots, structured data |
| frontend/styling.md | Tailwind 4, CSS variables, RTL, Cairo/Geist fonts, theming, image config |

## Agent docs - external services (`docs/services/`, one file per service)

| Doc | Service |
|---|---|
| services/neon-postgres.md | Neon PostgreSQL (runtime DB via Prisma) |
| services/supabase-auth.md | Supabase Auth (OAuth/identity; Discord policy + Storage-not-used note) |
| services/upstash-redis.md | Upstash Redis (rate limits, ban/token caches) |
| services/telegram-bot.md | Telegram Bot API (login, notifications, channel publishing) |
| services/brevo.md | Brevo - primary transactional email (retry/circuit/daily-cap verified) |
| services/emitlo.md | Emitlo - fallback email provider |
| services/meilisearch.md | Meilisearch search (Prisma fallback when unset) |
| services/gemini.md | Google Gemini (mod-text structuring/polishing) |
| services/cloudinary.md | Cloudinary (user avatars/banners only) |
| services/freeimage.md | FreeImage.host (mod cover/screenshot images) |
| services/internet-archive.md | Internet Archive S3 gateway (mod files; upload fail-closed) |
| services/s3-backups.md | Weekly backup dumps to S3-compatible bucket (e.g. R2) |
| services/posthog.md | PostHog product analytics (consent-gated) |
| services/clarity.md | Microsoft Clarity session replay (consent-gated) |
| services/sentry.md | Sentry error tracking (client/server/edge) |
| services/openobserve-otlp.md | OpenObserve via OTLP (logs + metrics) |
| services/yt-dlp.md | yt-dlp binary (video metadata ingestion) |
| services/cloudflare-image-proxy.md | Cloudflare Worker edge cache for images (`workers/image-proxy`) |

## Deployment, testing, env vars (root agent docs)

| Doc | What it covers |
|---|---|
| DEPLOYMENT-CURRENT.md | VERIFIED deployment guide (Vercel build script + migration guards, Docker incl. caveat, Caddy, health, CI) |
| TESTING.md | Jest layout, scoping, seams, non-UT quality tools, no-discord guard-test note |
| ENV-VARS.md | Every env var NAME grouped by area (values only ever in .env files) |

## Feature docs (current, verified against code)

| Doc | What it covers |
|---|---|
| media-management/README.md | Index for the consolidated `/admin/media/*` hub docs |
| media-management/PHASE2-CONSOLIDATION.md | Route mapping (301s verified: next.config.ts), components, role gating of the hub |
| media-management/MULTI-DEST-FLOW.md | Multi-destination Telegram publishing: routing, data flow, retry, rate limiting |

These supersede the legacy `docs/SOCIAL-HUB.md` path list (that doc's `/admin/social/*`
`/admin/publish/*` paths now 301-redirect to `/admin/media/*`, per next.config.ts).

## Operations & runbooks (current ops, verify values against the host)

| Doc | Description |
|---|---|
| NEON-SETUP.md | Neon operations (PostgreSQL 17, connection rules, incident rollback) |
| BACKUP-STRATEGY.md | Backup strategy (pg_trgm/pgcrypto first, no GIN indexes) |
| staging-checklist.md | Staging deploy-readiness checklist (single source of truth) |
| recovery-policy.md | Recovery policy (Phase 4B) |
| notifications-runbook.md | Notifications operations runbook (P5) |
| WORKER-DEPLOY.md | Image proxy worker deployment guide |
| ia-setup.md | Internet Archive setup guide (staging-first rule) |
| CRON-JOBS.md | Cron endpoints walkthrough (dated 2026-10-18 - cross-check docs/backend/cron-jobs.md) |

## Reference docs (current, verify against code)

| Doc | Description |
|---|---|
| ZOD-SCHEMAS.md | Centralized zod schemas (single source: `src/lib/schemas.ts` + `src/lib/schemas/`) |
| NOTIFICATION_ARCHITECTURE.md | Notification Clean Architecture overview |
| NOTIFICATION_TYPES.md | Notification types reference |
| MEILISEARCH_SETUP.md | Local Meilisearch setup (Arabic guide) |

## Code-adjacent READMEs (current, local guides)

| Doc | Description |
|---|---|
| src/app/api/storage/ia/README.md | IA upload adapter modes (query-presigned dead, relay live) |
| src/app/preview/swiss-home/README.md | Preview feature local guide |
| prisma/migrations/README.md | Migration folder conventions |
| workers/image-proxy/README.md | Worker local guide (wrangler dev) |

## Legacy (do not trust - bannered)

Rule (root AGENTS.md): code wins, then current `docs/`, never these files. Do not edit legacy
files to become truth - fix `docs/` instead. `AGENT.md` (singular) is only a pointer file,
NOT an instruction file.

### Root legacy docs

| Doc | Why |
|---|---|
| README.md | Stale details (147 handlers/53 models etc.; claims React Query/Zustand) |
| AGENT.md | Pointer file - canonical instructions live in AGENTS.md |
| legacy/ARCHITECTURE.md | Claims Discord OAuth + Telegram OAuth (removed/changed) |
| legacy/TECHNICAL.md | Older snapshot of the stack (Discord, counts) |
| legacy/ROLLBACK.md | Stale claim: migrations run inside `bun run build` (they do not) |

### docs/ legacy files (bannered)

| Doc | Why |
|---|---|
| API-STANDARDIZATION.md | Older API walkthrough - current: docs/backend/api-conventions.md |
| AUTH-SYSTEM.md | Older snapshot; also claims Discord provider (removed) |
| AUTH_SETUP.md | "Google OAuth + Better Auth" - Better Auth was never executed |
| AUTHENTICATION.md | Mentions removed Discord OAuth - current: docs/backend/auth.md |
| DATABASE.md | Older DB snapshot (counts stale) - current: docs/backend/database.md |
| DEVELOPMENT-GUIDE.md | Older dev guide (stale stack claims) |
| DEPLOYMENT.md | Stale bits (e.g. "Email: Emitlo"; Discord provider steps) - use DEPLOYMENT-CURRENT.md |
| FRONTEND-ARCHITECTURE.md | Claims Zustand/React Query - not in the project; current: docs/frontend/* |
| PRODUCTION-LAUNCH.md | Stale bits (build chain, "Resend", IA multipart) - current: staging-checklist.md |
| ROUTING-ARCHITECTURE.md | Older routing doc - current: docs/frontend/routing-seo.md |
| SOCIAL-HUB.md | Paths superseded by /admin/media/* hub; stale migrate-in-build claim; feature docs: media-management/ |
| ADMIN-AUTH.md | Superseded admin-auth overview - current: docs/backend/auth.md |
| TELEGRAM-AUTH.md | Older Telegram deep-link auth doc - current: docs/backend/auth.md |

## Historical records (kept for provenance; never instructions)

| Doc | Description |
|---|---|
| CHANGELOG.md | HISTORICAL changelog/ADRs (bannered as historical record) |
| migrations-alignment-runbook.md | One-time migrations alignment runbook (self-marked: do not execute) |
| prod-migration-sync.md | One-time production baseline squash (self-marked historical) |
| phase4-creator-program-staging.md | Phase 4 staging checklist snapshot (docs only, was never executed) |
| creator-dashboard-audit.md | Creator dashboard audit report (2026-09-16) |
| legacy/FINAL-REPORT.md | Completion report of the media Phase 2 consolidation |
| admin-bug-pr.md (root) | Research log: admin dashboard/creator panel bug exploration (branch feature/research-admin-dashboard) |
| creator-bug-findings.md (root) | Findings log of the same research task (Arabic) |

## Root docs

| Doc | Description |
|---|---|
| AGENTS.md | Agent router - READ ME FIRST (AGENT.md is only a legacy pointer) |
| .env.example | Every env var name + where it is read - the env source of truth |
| vercel.json | Build/install commands for Vercel (`npx tsx scripts/vercel-build.ts` / `bun install --frozen-lockfile`) |
| jest.config.ts | Test configuration (see docs/TESTING.md) |

All docs are English-only working files here; a few reference docs include Arabic snippets
because the product strings themselves are Arabic. `.worktrees/*` copies are separate branch
checkouts and are intentionally excluded from this index.
