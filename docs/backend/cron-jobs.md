# Cron & Scheduled Work

## /api/cron/* endpoints (verified listing of src/app/api/cron/)

| Route | Purpose |
|---|---|
| `weekly-backup` | pg_dump via `src/lib/backup.ts`; local `BACKUP_DIR` + optional S3 upload (see `docs/services/s3-backups.md`) |
| `backup-cleanup` | Prunes old dumps (`BACKUP_RETENTION_COUNT`) |
| `image-health` | Broken-image sweep using `src/lib/image-health-check.ts` (`ImageHealthLog`, `BrokenImage` models) |
| `notification-cleanup` | Removes stale notification data |
| `notification-drain` | Drains the notification dead-letter/batch queues |
| `reconcile-stats` | Repairs counter baselines (`src/lib/stats-reconcile.ts`) |
| `promote-tiers` | Tier progression (`TierRule`, `TierHistory` models) |
| `publish-digest` | Digest notifications |
| `social-publish` | Publishes scheduled `SocialPost*` items to Telegram |
| `template-publish` | Publishes scheduled notification templates (`src/lib/template-lifecycle.ts`) |

## Auth & wiring

- Shared secret: `CRON_SECRET` enforced via `src/lib/cron-auth.ts` - unset -> unauthenticated
  calls are rejected. Call it from any external scheduler with the secret.
- Telemetry for these runs is expected by the scheduler; failures should be logged
  (`reportError`) and the route should return an envelope error (never throw raw).

## Scheduled jobs inside the app

- `ScheduledJob` model + `src/lib/scheduler.ts` handle internal scheduling (e.g. template
  publishing, social posts, digest scheduling). Admin screens:
  `/api/admin/scheduler`, `/api/admin/scheduled-publish`, `/api/admin/schedule-projects`.
- Reference doc: `docs/CRON-JOBS.md` (legacy walkthrough - verify against this table).

## promote-tiers behavior and scheduling

- `vercel.json` has NO `crons` schedule (verified: it contains only
  `buildCommand` and `installCommand`). `promote-tiers` therefore needs an
  external scheduler calling it with `CRON_SECRET`. Whether that external
  scheduler is actually configured is UNVERIFIED and must be confirmed by
  the owner.
- Auto-promotion upgrades a user to `autoTier` (highest qualifying tier that
  does not require admin approval) and never into a gated tier and never
  downgrades. A qualifying gated tier is reported as `pendingApprovalTier`
  (tier-progress API and `GET /api/admin/tiers/pending`) for manual approval
  via `PATCH /api/admin/users/[id]/tier`.
- Tier average rating only counts published mods with `ratingCount >= 5`
  (`MIN_RATING_COUNT_FOR_TIER_AVERAGE` in `src/lib/tier-engine.ts`); with no
  qualifying mods the average is 0.
