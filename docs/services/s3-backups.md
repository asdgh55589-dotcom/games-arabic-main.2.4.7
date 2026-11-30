# S3-Compatible Backups (AWS SDK)

## What it's used for
Optional weekly remote upload of pg dumps (Neon) to any S3-compatible endpoint
(AWS S3, Cloudflare R2 "auto" region, MinIO...) via `@aws-sdk/client-s3` (SigV4).
Local dumps always land in `BACKUP_DIR/weekly` first and retention prunes them.

## Where it is used in the code
- `src/lib/backup.ts` - dump/restore + signer helpers (region default `"auto"` for R2)
- `src/app/api/cron/weekly-backup/route.ts` - cron entry (CRON_SECRET-authenticated)
- Related: `docs/BACKUP-STRATEGY.md`, `scripts/backup-restore-drill.sh`, `scripts/weekly-backup.sh`,
  `bun run verify:pg` (pg 17 binaries requirement)

## Env var NAMES
- `BACKUP_DIR` (default `<cwd>/backups`)
- `BACKUP_S3_ENDPOINT` (unset -> remote upload skipped, local dump kept)
- `BACKUP_S3_BUCKET` (default "backups")
- `BACKUP_S3_ACCESS_KEY` / `BACKUP_S3_SECRET_KEY` (SERVER-ONLY)
- `BACKUP_S3_REGION` (default "auto" - set "auto" for R2)
- `BACKUP_RETENTION_COUNT` (default 4)
- `PG_DUMP_BIN` / `PG_RESTORE_BIN` (PostgreSQL 17 required)
- Auth for the cron route: `CRON_SECRET`

## Correct usage patterns
- Secrets stay server-side; keys are never logged (masked errors only).
- Missing keys -> skip upload, keep local - expected behavior, not an error.
- R2-style endpoints: use the R2 storage host as endpoint (e.g. `https://<account>.r2.cloudflarestorage.com`),
  keep region "auto".

## Pitfalls / limits / error handling
- pg client version mismatch is the classic failure - run `bun run verify:pg` before drills.
- The route must return an envelope error on failure; failed uploads should alert via
  `reportError` (Sentry) rather than throwing.

## Testing / mocking locally
- Point at MinIO/R2 dev bucket or simply unset `BACKUP_S3_*` for local-run coverage of the
  local-only path. SDK commands are mockable in `src/__tests__/`.

## Official docs
https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/clients/client-s3/
