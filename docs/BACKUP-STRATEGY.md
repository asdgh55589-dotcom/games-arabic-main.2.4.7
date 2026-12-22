# Backup Strategy

> Neon is the live primary database. Create `pg_trgm` and `pgcrypto` **before**
> restoring a dump (`20261023000000_add_neon_extensions`); production has no
> GIN indexes and 98 public base tables.

> Last updated: 2026-12-22

## §1 Overview

Defense-in-depth backup architecture with two independent recovery layers:

| Layer | Method | RPO | RTO | Scope |
|-------|--------|-----|-----|-------|
| **Primary** | Neon restore history / point-in-time branch | 5 min | < 30 min | Full database, point-in-time |
| **Secondary** | Weekly pg_dump | ~7 days | ~1 hour | Full schema + data snapshot |

Neon point-in-time recovery (PITR) provides continuous protection inside the project. pg_dump provides
offline, portable snapshots for disaster recovery when Neon itself is
unreachable.

## §2 Neon restore history (PITR)

**Configure in:** Neon Console → Project → Settings → **History retention**

- **Retention:** plan-dependent; keep at least 7 days (increase for compliance)
- **RPO:** 5 minutes (continuous history)
- **RTO:** < 30 minutes (restore branch + validation)

### Restore Procedure

1. Open Neon Console → project → **Branches** → **Restore**
2. Choose **Restore to a point in time** and select a timestamp inside the
   retention window
3. Name the restore branch `incident-YYYYMMDD-HHmm`
4. Wait for the branch to become ready
5. Validate row counts and spot-check `User`, `Mod`, and `ModFile`
6. Promote the restored branch to primary
7. Update `DATABASE_URL` / `DIRECT_URL` if the endpoint name changed
8. Run `npx prisma migrate status` to verify schema consistency
9. Smoke test critical flows

**Reference:** See [NEON-SETUP.md](./NEON-SETUP.md) §8 for the full incident
checklist and rollback procedure.

## §3 Weekly pg_dump

### Script

- **Location:** `scripts/weekly-backup.sh`
- **Schedule:** Every Sunday at 01:00 UTC (via external cron or CI)
- **Format:** `pg_dump --format=custom --no-owner --no-privileges --schema=public`
- **Output:** `backups/weekly/db-YYYYMMDD-HHmmss.dump`

### Features

- `--dry-run` flag prints commands without executing
- Reads `DIRECT_URL` only and rejects pooled (`-pooler`) endpoints; never falls back to `DATABASE_URL`
- SHA256 checksum + manifest JSON for integrity verification
- Colored terminal output (green=pass, red=fail)

### S3 Upload

When `BACKUP_S3_ENDPOINT` and `BACKUP_S3_BUCKET` are set, the script uploads the dump and manifest with `aws s3 cp` (SigV4). Credentials come from `BACKUP_S3_ACCESS_KEY`/`BACKUP_S3_SECRET_KEY` or the AWS credential chain. S3-compatible storage (MinIO, R2, etc.) is supported.

### Retention

- **Local:** Keep last 4 weekly dumps (older deleted automatically)
- **S3:** No automatic lifecycle — configure bucket lifecycle policy separately

## §4 Retention Matrix

| Backup Type | Retention | Storage | Access |
|-------------|-----------|---------|--------|
| Neon restore history | 7 days minimum (plan-dependent) | Neon managed | Neon Console / API |
| Weekly pg_dump | 4 dumps (~28 days) | Local `backups/weekly/` + optional S3 | Script / SSH / S3 console |
| Monthly archive | Manual | Long-term S3 / offline | Manual download + verify |

### Monthly Archive (Manual)

On the first Sunday of each month, after the weekly backup:

1. Copy the weekly dump to a long-term archive location
2. Name format: `archive/monthly-YYYYMM.dump`
3. Retain for 12 months minimum
4. Verify SHA256 against manifest

## §5 Restore Drill

Perform monthly to verify backup integrity and restore capability.

### Procedure

1. **Select backup:** Choose a recent weekly dump (not the latest — test an older one)
2. **Verify integrity:** `sha256sum -c <manifest>` to confirm checksum
3. **Restore to staging:**
   ```bash
   pg_restore --no-owner --no-privileges --schema=public -d <staging_db> <dump_file>
   ```
4. **Apply migrations:** `npx prisma migrate deploy`
5. **Verify:**
   - `npx prisma migrate status` → "Database schema is up to date!"
   - `public` has 98 base tables and 0 GIN indexes
   - `pg_trgm` + `pgcrypto` extensions are present
   - Spot-check critical tables (users, mods, games)
   - Run application smoke tests against staging
6. **Document:** Record results in incident log with timestamp, backup file, duration, and any issues

### Success Criteria

- pg_restore exits 0
- Schema matches production (prisma migrate status clean)
- No data corruption in spot-checked tables

## §6 Monitoring

### Backup Failure Alerts

The weekly backup script exits non-zero on any failure. External monitoring should:

1. **Alert on exit code ≠ 0** from the cron job
2. **Alert on missing manifest** (backup ran but didn't produce a manifest)
3. **Alert on size anomaly** (dump < 1MB likely means empty/failed dump)

### Restore History Health

Verify the restore window weekly in the Neon Console:

- **Project → Settings → History retention** shows the expected window.
- Create and delete a throwaway restore branch from yesterday; if the branch
  cannot be created, history retention is shorter than expected.

A missing restore point or a retention window under 7 days is an incident:
extend retention or take an immediate off-site `pg_dump`.

### Backup Age Alert

Alert if no successful backup exists within 8 days (restore history) or 10 days
(pg_dump). This catches silent failures in both layers.

## §7 JSON fallback backup (admin-triggered, confidential)

`POST /api/admin/backup` (owner-only; no download/restore endpoint)
runs pg_dump first. Only when pg_dump fails does it fall back to a
JSON dump (`src/lib/backup.ts`, payload v1.3), marked `partial` —
data-only, no schema/enums/indexes/sequences/RLS, restore needs
`prisma migrate deploy` first, and the partial artifact is never
uploaded to S3/R2. **There is no automated restore path**: no
endpoint, no cron, no UI. JSON restore is an operator-run procedure
using `restoreJsonBackup` (`src/lib/backup.ts`) against a target the
operator chose, and the JSON artifact is not a third recovery layer
alongside §1's two — full-fidelity restore remains pg_dump/PITR.

**Confidential — not safe to share.** Allowlisted rows still contain
sensitive PII and private content (user emails, IP addresses, user
agents, tickets, reports, unpublished content) and reference-only
operational configuration, in plain gzip with no encryption. Handle
every JSON artifact exactly like a pg_dump: restricted access,
encryption at rest and in transit, short retention, audited access.

**Three data classes (Option A, owner decision — locked).** Every
schema model is classified exactly once in `src/lib/backup.ts`:

1. **Restore-eligible application data** (`data`): content and
   identity rows from `JSON_BACKUP_RESTORABLE_DELEGATES`, allowlisted
   scalar fields only (`JSON_BACKUP_FIELD_ALLOWLIST`), each value
   validated against its declared schema type — wrong types are
   dropped, never coerced.
2. **Reference-only operational configuration** (`referenceOnly`,
   marked `nonRestorable: true`): `siteSetting` (allowlisted keys
   only, incl. maintenance mode and `download.trustedHosts`),
   `quotaPolicy`, `tierRule`, `specialRole`, `notificationTemplate`,
   `homepageAd`, `section`, `achievement`, `teamPoints`,
   `pointsTransaction`, `uploadUsageDaily`, `creatorStorage`.
   Exported so an operator can see what the source was configured
   with; **restore never applies it**, even if a tampered artifact
   moves it into `data`. Quotas, tier thresholds, trusted hosts, and
   maintenance mode are re-decided in the target environment.
3. **Excluded** (`JSON_BACKUP_EXCLUDED_DELEGATES`): credential tables
   (`session`, `apiKey`, `passwordResetToken`,
   `emailVerificationToken`, `oAuthAccount`, `teamInvitation`,
   `socialTelegramBot`, `telegramDestination`, `staffPageAccess`),
   operational/security state (`auditLog`, `ipBan`, `scheduledJob`,
   `notificationJob`, `quotaOverride`, `userTrustScore`,
   `userAction`), and every other schema model not approved above.
   Unknown or renamed tables (including snake_case spellings),
   unknown top-level keys, unknown fields, free-form Json columns,
   and nested objects/arrays under an approved field are dropped,
   never passed through. A new schema column is not backed up until
   a reviewer deliberately adds it to the allowlist.

**Restore is insert-only and collision-safe** (`restoreJsonBackup`).
The artifact is sanitized first (`sanitizeJsonBackupPayload`;
oversized payloads are rejected, not trimmed), then rows are only
ever INSERTed (`createMany` + `skipDuplicates`) inside **one
transaction** — any failure rolls the whole restore back, so no
partial state is left behind, and the skip/insert report is returned
only after commit. Nothing is updated, upserted, merged, or resolved
by email matching: ID, email, and username collisions (against the
database or within the artifact) skip the incoming row and are
reported with a reason; rows whose required parent is unavailable
skip as `missing-parent`; optional foreign keys to unavailable
parents are nulled. Manual runbook: prepare the target with
`prisma migrate deploy`, preserve/re-provision the trusted Owner
out of band, run `restoreJsonBackup` once, then review its report —
every skip is a deliberate operator decision to resolve by hand, not
by re-running with different semantics.

Privilege is never restored from an artifact: `user` rows carry only
id/username/email/joinedAt (no role, specialRoles, tier, ban state,
or auth linkage), and team-membership role/status, creator-request
review state, team `ownerId`, and mod social-scheduling state are
stripped. Because restore is insert-only, a colliding artifact row
cannot overwrite or re-link the existing trusted Owner — it is
skipped and reported; a non-colliding imported user is a new member
by schema default (including via the email-match auth fallback).
Insert-only prevents promotion/overwrite, not insertion of new
member rows from an untrusted artifact, so only restore artifacts
from controlled custody. Roles are re-granted deliberately after
restore; sessions, API keys, reset links, and OAuth links do not
return — users sign in again and keys are re-issued.

Legacy artifacts: JSON backups created before Batch 7 DID include
session tokens, API keys, reset-token hashes, and OAuth rows (see
§8). Never import a raw artifact: `restoreJsonBackup` sanitizes
internally, moves any operational configuration to reference-only,
and imports insert-only; a sanitized payload fed to any other
importer (especially an upsert) is not restore-safe.

Artifact handling: local files land in `BACKUP_DIR` (default
`<cwd>/backups`, mode 0700, files 0600, `/backups/` gitignored) as
`db-backup-<timestamp>.sql.gz` — the same name shape as pg_dump
artifacts; the JSON ones carry `"partial": true` inside. Retention
pruning is `cleanupOldBackups` (cron `backup-cleanup`): daily 7 /
weekly 4 / monthly 12 windows. Completed pg_dump artifacts may
upload to the optional S3/R2 bucket (no automatic bucket lifecycle —
configure one; see §3). pg_dump artifacts contain the full database
including credentials and must be handled as secrets end to end.

## §8 Historical backups — inventory & remediation proposal (metadata only)

Status: **proposal awaiting owner approval.** Nothing in this section
has been executed: no artifact has been accessed, read, moved,
deleted, or rotated as part of writing it. It is derived only from
code/config/docs in this repo. The owner approves each step —
especially any deletion — before it happens.

### Where artifacts can exist (from code/config/docs)

| Location | Contents | Source |
|----------|----------|--------|
| `BACKUP_DIR` (default `<cwd>/backups`, `.env.example` example `/tmp/backups`) | `db-backup-<timestamp>.sql.gz`: completed pg_dump (full DB incl. credentials) or JSON-fallback partial. Pre-Batch-7 JSON partials contain session/API-key/reset/OAuth material and privileged `user.role` values. Retention pruning daily 7 / weekly 4 / monthly 12 (`cleanupOldBackups`, cron `backup-cleanup`). | `src/lib/backup.ts`, `src/app/api/cron/backup-cleanup/route.ts` |
| `backups/weekly/` (relative to the weekly script/cron working dir) | `db-YYYYMMDD-HHmmss.dump` (custom-format pg_dump, full DB) + `.manifest.json` (timestamp/filename/size/sha256). Keep last 4 locally (`BACKUP_RETENTION_COUNT`, default 4). | `scripts/weekly-backup.sh`, `src/app/api/cron/weekly-backup/route.ts`, §3 |
| Optional S3/R2 bucket (`BACKUP_S3_ENDPOINT`/`BACKUP_S3_BUCKET`, default bucket `backups`, optional `BACKUP_S3_KEY` prefix) | Completed pg_dump artifacts and weekly dumps/manifests. JSON partials are not uploaded by current code. No automatic bucket lifecycle. | `src/lib/backup.ts`, `scripts/weekly-backup.sh`, §3 |
| Neon PITR / restore history | Full database point-in-time branches, retention plan-dependent, at least 7 days per §2. | §2, Neon console (owner-only) |
| Manual monthly archives (§4) and any operator copies | Long-term S3/offline copies, 12-month retention guidance; locations known only to the operator. | §4 |
| Restore-drill / staging copies | Whatever §5 drills produced on staging; locations known only to the operator. | §5, `scripts/backup-restore-drill.sh` |

Date ranges cannot be stated from the repo alone: artifact timestamps
live in filenames/manifests/object metadata, which only the owner (or
an owner-approved inventory run) can list. The inventory step below
records, per artifact, **metadata only** — location, filename/object
key, timestamp, size, sha256/manifest where present, and type
(pg_dump vs JSON-partial, from the `"partial": true` marker or
manifest) — never contents, never secret values.

### Classification

Treat as **confidential secrets** until proven otherwise:

- every pg_dump artifact (any date — full DB, credentials included);
- every pre-Batch-7 JSON partial (credential tables + privileged
  roles were exported);
- every post-Batch-7 JSON partial (allowlisted, but still sensitive
  PII/private content and reference-only operational configuration,
  plain gzip). A sanitized/reference copy is still confidential and
  is not automatically restore-safe.

### Remediation proposal (owner approves each step)

1. **Inventory (metadata only).** List the locations above; record
   the metadata fields named there. Do not open, download, or print
   artifact contents. Note any location that cannot be checked
   (e.g. operator-only offline copies) as unverified, not absent.
2. **Access control.** Confirm each location is owner-only: local
   dirs 0700 / files 0600, bucket private with least-privilege
   credentials, no public links, Neon console access owner-only.
   Record who/what can read each location.
3. **Encryption.** Move retained artifacts to encrypted storage
   (bucket SSE or client-side encryption) with keys held separately
   from the artifacts; encrypt in transit for any transfer. Plain
   gzip/SQL on shared or synced storage does not meet this bar.
4. **Retention.** Apply the documented windows (local pruning above;
   weekly 4; monthly archives 12 months; Neon PITR per plan) and set
   a bucket lifecycle rule so S3/R2 copies expire instead of
   accumulating. Shorter is better for pre-Batch-7 JSON partials:
   they have no restore value that a sanitized copy restored through
   the insert-only, reference-only-excluding path (§7) does not.
5. **Audit.** Log artifact creation, upload, download, restore, and
   deletion (who/when/which artifact — metadata only), and review
   bucket/console access logs for reads outside known operations.
6. **Deletion (owner approval required, per artifact or per dated
   batch).** Delete pre-Batch-7 JSON partials once the owner confirms
   no restore need, or replace each with a `sanitizeJsonBackupPayload`
   output stored encrypted (a separate owner-approved phase involving
   artifact contents; the replacement remains confidential, and any
   later restore goes through the insert-only path in §7). Never delete the only copy of a needed
   restore point; verify a newer pg_dump/PITR point exists first.
7. **Rotation (only where exposure cannot be ruled out).** If the
   inventory/access review cannot rule out that a pre-Batch-7 JSON
   partial (or any pg_dump) was copied outside controlled storage,
   rotate/revoke what it contains: invalidate sessions, revoke and
   re-issue API keys, expire password-reset/email-verification
   tokens, review OAuth linkage, and re-check privileged roles. If
   controlled custody is established for every artifact, record that
   finding instead of rotating blindly. Rotation itself is an owner
   action; this proposal does not perform it.
8. **Restore discipline going forward.** Legacy/untrusted JSON is
   restored only through `restoreJsonBackup` — sanitized,
   reference-only operational configuration excluded, insert-only and
   collision-safe, no automated endpoint (§7); privileged accounts
   are preserved/re-provisioned out of band; pg_dump restores go to
   staging first (§5).

Open questions for the owner: actual `BACKUP_DIR` and bucket in
production, whether weekly/monthly jobs have run and where their
output lives, whether any artifact was ever copied to personal/
synced storage, and the retention/deletion decisions in steps 4–7.
