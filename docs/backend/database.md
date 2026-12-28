# Database - Prisma 6 + Neon PostgreSQL

## Facts (verified from code)

- Schema: `prisma/schema.prisma` - `provider = "postgresql"`, `generator prisma-client-js`.
- **97 models** (counted 2026-11; older docs say 53/81 - stale). Core entities: `User`,
  `Game`, `Mod` (+ ModVersion/ModFile/ModFileLink/ModComment/ModRating/ModView/...),
  `Series`, `Team` (+ memberships/invites/points), `Section` (dynamic homepage), `News`,
  `Ticket`, `Report`, `Notification*` family, `SocialPost*` publishing family, `ScheduledJob`,
  `IpBan`, `OAuthAccount`, `Session`, `AuditLog`, `ApiKey`, `UploadAsset`, quota family
  (`QuotaPolicy`, `QuotaOverride`, `UploadUsageDaily`, `CreatorStorage`).
- Singleton client: `src/lib/db.ts` (globalThis-cached `PrismaClient`) - import `db` from
  `@/lib/db`; never instantiate Prisma yourself.
- Written reviews are root `ModComment` rows linked by the nullable unique FK
  `ModComment.ratingId -> ModRating.id` (`ON DELETE SET NULL`, migration
  `prisma/migrations/20261128000000_rating_review_link/migration.sql`). `ModRating.comment` is
  legacy and is not written by public routes. The public comments list exposes an optional
  `rating` field; ordinary comments keep it null. Rating aggregates are recomputed by
  `src/lib/ratings.ts` (`recomputeModRatings`) shared with the admin ratings route.
- Public comments list (`listVisibleComments`, `src/lib/comments/repository.ts`,
  perf/batch2-comments): ordering and pagination live in the DB, not JS.
  Roots are ordered pinned-first, then the sort key (`newest`/`oldest`
  `createdAt`, `popular` `likes` then `createdAt`), then `id` as the final
  tiebreaker (tie order is now deterministic; it was unspecified before).
  The cursor is a lexicographic keyset condition on that same order with
  `take = limit + 1`; an invalid/deleted/hidden/other-mod cursor returns
  the first page, as before. `total`/`totalRoots` are parallel counts and
  direct visible reply counts come from one `groupBy` over the page roots,
  so a first page is 4 queries transferring at most `(limit + 1) + limit`
  rows however large the thread is (cursor page: +1 bounded cursor lookup).
  No schema/index change: the DB still sorts/scans existing indexes, so
  verify query plans on production-sized data before assuming index help.

## Environment split (Neon)

| Var | Use |
|---|---|
| `DATABASE_URL` | **Pooled** Neon endpoint (host contains `-pooler`) - the ONLY one used at runtime |
| `DIRECT_URL` | **Direct** (non-pooled) endpoint - used by the schema's `directUrl` for migrations, backups, pg_dump |

Connection URL rules (enforced in `src/lib/db.ts` `ensureSslmode`):
- `sslmode=require` mandatory. Prisma 6 rejects `verify-full`/`verify-ca`;
  `disable`/`allow`/`prefer` are not accepted.
- Injected defaults if missing: `connection_limit=5`, `pool_timeout=15`,
  `connect_timeout=15`, `socket_timeout=30` (fail fast instead of hanging; P2024 instead of deadlock).
- `statement_timeout` is intentionally NOT set in the URL - enforce it at the DB role level.
- Never use Neon port 6543, never add `pgbouncer=true`, never add `channel_binding=require`
  (Prisma throws P1001 with it).

## Migrations

- History: `prisma/migrations/` (28 migrations as of 2026-11).
- Commands: `bun run db:push` (dev sync), `db:migrate` (`migrate dev`), `db:reset`,
  `db:migrate:prod` (`migrate deploy` - the standalone-production step, never run at app runtime;
  the local `bun run build` script only runs `prisma generate`).
- Vercel exception (verified in `scripts/vercel-build.ts`): on production Vercel builds the
  build script itself runs `npx prisma migrate deploy` (with `DIRECT_URL` guards: refuses
  pooled hosts and mismatched DATABASE/DIRECT targets; `SKIP_PRISMA_MIGRATE=1` skips it),
  then `prisma generate` + `next build`.
- Helper binaries: `bun run verify:pg` (scripts/verify-pg-version.sh - backups need the
  PostgreSQL 17 client). Historical runbooks: `docs/migrations-alignment-runbook.md`,
  `docs/prod-migration-sync.md`; ops: `docs/NEON-SETUP.md`.

## Counter baselines invariant (important - do not drift)

Verified in code (`src/lib/stats-reconcile.ts`, `POSITIVE_ENDORSEMENT_VALUES` and the C-SEMANTICS
header; SQL implementation: `prisma/migrations/20261021000000_stats_baseline_and_dedup/migration.sql`) -
displayed counters are `BASELINE (seeded) + REAL (COUNT of detail rows)`:

- `Mod.views = viewsBaseline + COUNT(ModView WHERE modId)`
- `Mod.downloads = downloadsBaseline + COUNT(DownloadClick WHERE modId)`
- `Mod.endorsements = endorsementsBaseline + COUNT(Endorsement WHERE modId AND value IN ('fire','sparkle','thumbsup'))`
- Game/Series aggregates sum the baselines of their PUBLISHED mods.

`thumbsdown` handling (verified in code, four reactions live in the DB vocab:
`fire` | `sparkle` | `thumbsup` | `thumbsdown`):
- NOT an endorsement anywhere: `POSITIVE_ENDORSEMENT_VALUES = ['fire','sparkle','thumbsup']`
  (`src/lib/stats-reconcile.ts:26`); `POSITIVE_REACTIONS` set in the endorse route
  (`src/app/api/mods/[slug]/endorse/route.ts:37`).
- Stored/updated as `Mod.reactionThumbsDown` only (`REACTION_FIELDS` map in the endorse
  route, same file, line 24).
- Excluded from likes figures: `src/app/api/admin/endorsements/route.ts` (`likes` excludes it,
  line 37) and `src/app/api/creator/analytics/route.ts` (`value: { not: 'thumbsdown' }`, line 102).
- Shown as a separate negative counter: `src/app/api/creator/likes/route.ts`
  (`NEGATIVE_REACTION`, line 12).
- Legacy vocab: the migration renames old `down` rows to `thumbsdown` (migration line 54) so
  the negative count survives, but it never counted toward endorsements.
- The invariant is repaired by `src/lib/stats-reconcile.ts` (cron `/api/cron/reconcile-stats`)
  and `src/lib/game-helpers.ts` (`syncGameCounts`), plus the admin endpoint
  `/api/admin/reconcile-endorsements` and the endorse route. When touching counter logic,
  preserve baseline semantics or displayed numbers will move.

## Backups & seeds

- Weekly backup: `src/lib/backup.ts` + `src/app/api/cron/weekly-backup/route.ts`
  (`BACKUP_DIR`, optional S3 upload - see `docs/services/s3-backups.md`).
- Seeds: `prisma/seed-content.ts`, `seed-expanded.ts`, `seed-special-roles.ts`,
  `seed-tier-rules.ts`, `seed-email-templates.ts`, `seed-notification-templates.ts`
  (`bun run seed:templates`), plus `scripts/seed.ts`, `scripts/seed-full.ts`,
  `scripts/seed-teams-series.ts`, `scripts/seed-meilisearch.ts`.

## Edge/other constraints

- No Prisma in `src/proxy.ts` or any Edge bundle (build breaks).
- `@prisma/client` is in `serverExternalPackages` (next.config.ts) - do not move it into
  `optimizePackageImports` (Turbopack FATAL).
- Older DB doc `docs/DATABASE.md` predates the current schema - verify against
  `prisma/schema.prisma` first.

## Team points and levels

- Single source: `LEVEL_TABLE` in `src/lib/points.ts` (levels 1-6, minPoints
  0/500/1500/3000/5000/8000). `calculateLevel`, `getLevelInfo`, and progress all
  derive from it. Level is derived from points at read time (`getTeamPoints`);
  the stored `TeamPoints.level` column is refreshed on award/deduct and is
  never trusted when it disagrees. Progress is clamped to 0-100; level 6 is 100.
- `awardPoints` rejects amounts <= 0, non-finite, or > 10000
  (`InvalidPointsAmountError`). `deductPoints` floors the balance at 0 and
  records the actual deducted amount in `PointsTransaction`, so the ledger sum
  matches the balance change. Both write balance + ledger in one `$transaction`
  with atomic increment/decrement/upsert semantics.
- Awarding is not wired to any production caller yet (achievements are the
  intended source; see `src/lib/achievements.ts`).
