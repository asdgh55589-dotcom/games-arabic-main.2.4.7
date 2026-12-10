# Environment Variables (names only - never values)

Authoritative source: `.env.example` (it documents every variable with its default and usage
sites - keep it in sync when adding vars). This file is the grouped INDEX; values live only
in `.env` / `.env.local` (never committed). Server-only secrets must never use `NEXT_PUBLIC_`.

## Database
`DATABASE_URL` (pooled, runtime) | `DIRECT_URL` (migrations/backups) | `PG_DUMP_BIN`, `PG_RESTORE_BIN`

## Auth / identity
`NEXT_PUBLIC_SUPABASE_URL` | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `SUPABASE_SERVICE_ROLE_KEY` (server-only) |
`JWT_SECRET` (min 32 chars, session + role cookie + MFA signing) | `MFA_ENFORCED` |
`OWNER_USERNAME` | `OWNER_EMAIL` | `OWNER_PASSWORD` | `OWNER_SECURITY_KEY` |
`COOKIE_DOMAIN`

## Telegram
`TELEGRAM_BOT_TOKEN` | `TELEGRAM_CHANNEL_ID` | `TELEGRAM_WEBHOOK_SECRET` |
`TELEGRAM_BOT_NAME` (server-only) | `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` (public)

## Redis
`UPSTASH_REDIS_REST_URL` | `UPSTASH_REDIS_REST_TOKEN` (legacy `REDIS_URL`/`REDIS_TOKEN` fallback)

## Observability
`OTEL_EXPORTER_OTLP_ENDPOINT` | `OTEL_EXPORTER_OTLP_HEADERS` | `LOG_LEVEL` |
`NEXT_PUBLIC_SENTRY_DSN` | `SENTRY_DSN` | `SENTRY_ORG` | `SENTRY_PROJECT`

## Analytics (consent-gated)
`NEXT_PUBLIC_POSTHOG_KEY` | `NEXT_PUBLIC_POSTHOG_HOST` | `POSTHOG_API_KEY` | `POSTHOG_HOST` |
`NEXT_PUBLIC_CLARITY_ID`

## Storage / media
`CLOUDINARY_ENABLED` (kill-switch) | `CLOUDINARY_CLOUD_NAME` | `CLOUDINARY_API_KEY` |
`CLOUDINARY_API_SECRET` (server-only) |
`FREEIMAGE_API_KEY` (server-only) |
`IA_ENABLED` | `IA_ACCESS_KEY` | `IA_SECRET_KEY` | `IA_IDENTIFIER` | `IA_COLLECTION` |
`IA_S3_ENDPOINT` | `IA_S3_REGION` | `NEXT_PUBLIC_IA_ENABLED` | `NEXT_PUBLIC_IA_UPLOAD_MODE` |
`IMG_WORKER_DOMAIN` (Cloudflare image proxy)

## Backups
`BACKUP_DIR` | `BACKUP_S3_ENDPOINT` | `BACKUP_S3_BUCKET` | `BACKUP_S3_ACCESS_KEY` |
`BACKUP_S3_SECRET_KEY` (server-only) | `BACKUP_S3_REGION` (default "auto", R2) |
`BACKUP_RETENTION_COUNT`

## Email
`EMAIL_PROVIDER` (auto | brevo | emitlo) | `BREVO_API_KEY` | `BREVO_SENDER_EMAIL` |
`BREVO_SENDER_NAME` | `BREVO_REPLY_TO` | `EMITLO_API_KEY` | `EMITLO_API_URL` |
`EMITLO_TIMEOUT_MS` | `EMAIL_FROM`

## Security
`ALLOWED_ORIGINS` | `CRON_SECRET` (protects `/api/cron/*`)

## AI / search
`GEMINI_API_KEY` (server-only) | `MEILISEARCH_HOST` | `MEILISEARCH_MASTER_KEY` (server-only)

## App / runtime
`NEXT_PUBLIC_SITE_URL` | `NEXT_PUBLIC_APP_URL` (alias override) | `ANALYZE` |
`YT_DLP_PATH` | `LOAD_TEST_URL`

## Seed scripts
`SEED_OWNER_PASSWORD` | `SEED_ADMIN_PASSWORD` | `SEED_MODERATOR_PASSWORD` (scripts/seed.ts) |
`SEED_TEST_USER_PASSWORD` (scripts/seed-full.ts) - required only when seeding; scripts fail fast when unset

## Framework-provided (do not set)
`NODE_ENV` | `NEXT_RUNTIME` | `PORT` / `HOSTNAME` (Docker/standalone runtime)

Rules: add new vars to `.env.example` (name, description, default, where read) AND the matching
`docs/services/*.md` in the same task. Nothing hardcoded in code; nothing inventable.
