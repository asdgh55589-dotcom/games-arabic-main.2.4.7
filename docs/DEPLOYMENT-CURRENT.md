# Deployment (CURRENT - verified 2026-11)

The legacy `docs/DEPLOYMENT.md` is bannered (some entries stale, e.g. "Email: Emitlo").
This file states verified current behavior only.

**Production target: Vercel (`scripts/vercel-build.ts`).** The Docker and Caddy paths below
are NOT used in production. Known issue if Docker is ever revived: the image lacks
`.next/static` (classification BUG, details in the Docker section). Do not spend effort on
the Docker path unless the owner explicitly decides to use Docker.

## Build & run (local/standalone)

- `bun install` runs `scripts/postinstall-prisma-generate.mjs` (postinstall): it runs
  `prisma generate` with one retry. If the Prisma engine download fails for a network
  reason, the install still succeeds with a loud warning and the client is NOT generated;
  run the explicit generation command before starting the app: `bun run db:generate`.
  Non-network generation failures (e.g. schema errors) still fail the install.
  `bun run build`, CI, and the Vercel build each generate explicitly and fail hard.
  Supported installation/build paths are local Linux, CI, and Vercel. Windows
  compatibility is not currently supported or verified and is not a Batch A acceptance
  requirement: the postinstall script spawns `node_modules/.bin/prisma` directly, and on
  Windows that path is a `.cmd` shim, which Node cannot execute via `spawnSync` without a
  shell. That Windows `.cmd` execution concern remains a documented limitation for future
  consideration; it is not fixed or tested.
- `bun run build` = `prisma generate && next build` - runs NO migrations; migrations are NOT part of this script (verified: package.json).
- Build-time database behavior (Batch A): `next build` sets `NEXT_PHASE=phase-production-build`
  itself; `src/lib/build-phase.ts` uses only that signal (no user env switch, so production
  runtime can never be gated). During build: connection-pool warm-up and the reconnect handler
  are skipped, Prisma error-log noise from fail-open build queries is suppressed, and
  games/series detail pages are not prerendered from DB queries (generated on first request,
  ISR-cached). The sitemap still queries at build for SEO correctness and fails open to
  static entries only if the DB is unreachable, regenerating in full on the next hourly ISR
  revalidation. Normal runtime DB behavior is unchanged.
- `output: 'standalone'` (next.config.ts). To fully bake a runnable folder:
  `bun run build:standalone` (copies `.next/static` + `public` into `.next/standalone/`).
- Start: `bun .next/standalone/server.js` (package.json `start` sets `NODE_ENV=production`).

## Vercel

- `vercel.json`:
  - `buildCommand`: `npx tsx scripts/vercel-build.ts`
  - `installCommand`: `bun install --frozen-lockfile`
- `scripts/vercel-build.ts` behavior (verified):
  - On `VERCEL_ENV=production` it runs `npx prisma migrate deploy` BEFORE the app build -
    guarded: refuses a pooled `-pooler` DIRECT_URL, requires `DATABASE_URL`+`DIRECT_URL`
    to resolve to the SAME Neon database, prints neither URL. Escape hatch:
    `SKIP_PRISMA_MIGRATE=1` skips migrations (rollback mode). Previews share the DB and skip steps accordingly.
  - Then `npx prisma generate` + `npx next build`.

## Docker (Dockerfile) - NOT used in production

Owner decision (2026-11): production runs on Vercel. The Docker/Caddy path is kept as
documentation only; fix its known issue ONLY if the owner decides to use Docker.

- Base `oven/bun:1-alpine`; deps layer installs with `bun install --frozen-lockfile`.
  Known limitation (pre-existing, non-production): the deps stage copies only
  `package.json` + `bun.lock`, so it lacks `scripts/postinstall-prisma-generate.mjs`,
  the Prisma schema, and a guaranteed `node` binary; the postinstall Prisma generation
  therefore cannot succeed in that stage as written (the bare `prisma generate`
  postinstall before Batch A had the same schema-absence problem). This is distinct from
  the supported production installation/build paths (local Linux, CI, Vercel), which
  generate explicitly and fail hard. Docker remediation is out of scope unless the owner
  decides to use Docker.
- Builder runs `bun run build` (= `prisma generate && next build` - verified from
  package.json). **Migrations are NOT run inside the image**; the Dockerfile comment and
  package.json agree the production migration step is `db:migrate:prod`
  (`prisma migrate deploy`) executed separately at deploy time with `DATABASE_URL` +
  `DIRECT_URL`.
- Runtime: `postgresql17-client` installed (backups need pg_dump/pg_restore - name may rotate
  with Alpine versions, see Dockerfile comment); non-root `nextjs` user; `/app/backups` dir;
  `PORT=3000`, `HOSTNAME=0.0.0.0`; `HEALTHCHECK` curls `http://127.0.0.1:3000/api/health`
  (fail on non-200); `CMD bun server.js`.
- CAVEAT (classified BUG, evidence below): the final image contains `public/` but NOT
  `.next/static`, so `/_next/static/*` assets would 404 at runtime. Chain of evidence:
  - package.json `build` = `prisma generate && next build` - it performs NO copying of
    `.next/static` or `public` into `.next/standalone` (that copy lives in `build:standalone`).
  - The Dockerfile builder runs `bun run build` (line 20), then copies
    `COPY --from=builder /app/.next/standalone ./` (line 41) and
    `COPY --from=builder /app/public ./public` (line 42). No COPY line ever adds
    `.next/static`.
  - Next 16.3.5 standalone output does not auto-copy client assets:
    `writeStandaloneDirectory` (node_modules/next/dist/build/index.js) copies only traced
    files, `requiredServerFiles` contents, build manifests, middleware and `.env` files;
    `copyTracedFiles` (node_modules/next/dist/build/utils.js:971-1155) has no
    `.next/static` or `public` copy either.
  - At runtime the standalone server serves `/_next/static/*` from the filesystem path
    `<distDir>/static` (node_modules/next/dist/server/lib/router-utils/filesystem.js:167,
    `nextStaticFolderPath = path.join(distDir, 'static')`); with `output: 'standalone'` a
    missing static dir is silently tolerated and the served asset list stays empty, so every
    client asset request 404s. `public/` IS read from `<dir>/public` and the COPY line 42
    provides it.
  - Classification is from code/config only; no image was built. Fix options (owner call,
    NOT applied): run `bun run build:standalone` in the builder instead of `bun run build`,
    or add `COPY --from=builder /app/.next/static /app/.next/static`.
- Secrets are NEVER baked into the image - pass at runtime (`--env-file .env`).

## Caddy (reverse proxy) - NOT used in production

- `Caddyfile`: listener `:81` -> `reverse_proxy localhost:3000` forwarding `Host`,
  `X-Forwarded-For/Proto`, `X-Real-IP`.

## Health endpoints

- `src/app/api/health/route.ts` (basic), `src/app/api/health/redis/route.ts`,
  `src/app/api/health/detailed/route.ts` (admin-gated).

## CI

- `.github/workflows/notifications.yml` (verified): triggers only on notification-area paths
  (PR + push to main) or manual dispatch. Steps: `bun install --frozen-lockfile` ->
  `bunx prisma generate` (needs only a placeholder `DATABASE_URL`, client generation does not
  connect) -> scoped `npx jest --ci --silent` over the notifications paths ->
  `bun run typecheck` -> `bunx biome check` on the notification-area files changed by the PR
  only (explicitly NOT a global gate; notifications formatting debt is tracked separately).

## Pre-flight / ops scripts (owner-run)

`scripts/preflight.sh`, `scripts/deploy.sh` (checks -> migrate deploy -> build -> smoke -> report),
`scripts/watchdog.sh`, `scripts/verify-pg-version.sh` (`bun run verify:pg`),
`scripts/backup-restore-drill.sh`, `scripts/weekly-backup.sh`. Deploy-readiness checklist:
`docs/staging-checklist.md`, launch gates: `docs/PRODUCTION-LAUNCH.md` (bannered legacy -
verify items), Neon ops: `docs/NEON-SETUP.md`.

## Env vars

Names grouped by area: `docs/ENV-VARS.md`. Full descriptions/defaults: `.env.example`.
