# Neon PostgreSQL

## What it's used for
The app's only runtime database - all data (users, mods, games, teams, notifications, ...)
live here behind Prisma 6. Provider is plain `postgresql` (schema `datasource db`).

## Where it is used in the code
- `prisma/schema.prisma` (`url = env("DATABASE_URL")`, `directUrl = env("DIRECT_URL")`)
- `src/lib/db.ts` - singleton client (`db`), URL normalization (`ensureSslmode`)
- `src/lib/backup.ts`, `src/app/api/cron/weekly-backup/route.ts` - pg_dump/restore
- `scripts/vercel-build.ts` - pooled-vs-direct consistency check at build

## Env var NAMES (values never here)
- `DATABASE_URL` - pooled endpoint (host contains `-pooler`), runtime only
- `DIRECT_URL` - direct endpoint, migrations/backups/pg_dump only
- `PG_DUMP_BIN` / `PG_RESTORE_BIN` - client binary overrides (PostgreSQL 17 required)

## Correct usage patterns
- Import `db` from `@/lib/db` - never instantiate `PrismaClient` elsewhere.
- `ensureSslmode()` enforces `sslmode=require` and injects
  `connection_limit=5, pool_timeout=15, connect_timeout=15, socket_timeout=30`.
- Prisma client generation runs on `bun install` (postinstall) and `bun run build`.
- Migrations: `db:migrate` / `db:migrate:prod` (`migrate deploy`) - direct URL only. See
  `docs/backend/database.md`.

## Pitfalls / limits / error handling
- Pool size 5 per process (matches .env.example guidance) - long transactions block other
  connections (`P2024` on pool exhaustion rather than hang).
- `sslmode=verify-full|verify-ca` -> Prisma 6 refuses; `disable|allow|prefer` not accepted.
- `channel_binding=require` -> P1001. Port 6543 forbidden (keep 5432). `pgbouncer=true` only if
  prepared-statement errors appear.
- Backups need pg 17 client binaries (`bun run verify:pg` checks).

## Testing / mocking locally
- Local Postgres fully works: point both URLs at `localhost:5432` in `.env` (no pooler locally).
- Unit tests in `src/__tests__/` should mock `@/lib/db` or use factories; CI (`notifications.yml`)
  uses a dummy URL for `prisma generate` (schema-only, no connection).

## Official docs
https://neon.com/docs/intro (also `docs/NEON-SETUP.md` for project-specific ops).
