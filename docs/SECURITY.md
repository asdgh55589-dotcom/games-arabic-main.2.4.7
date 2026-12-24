# Security

Security model and rules for Games Arabic. Names only in this file - never
paste secret values here or anywhere in the repo.

## Auth model

- Supabase Auth (Google OAuth) for identity; a signed role cookie carries
  role + tokenVersion for server-side authorization. Details:
  `docs/backend/auth.md`.
- API routes use guards from `src/lib/auth.ts` (`requireAuth`,
  `requireModerator`, `requireAdmin`, `requireCreatorStudio`, ...). Never
  hand-roll role checks.
- MFA/TOTP for staff accounts; per-account lockout plus route-level rate
  limit on `auth/mfa/login`.
- Machine-to-machine access uses hashed API keys (`src/lib/api-key-auth.ts`),
  never user sessions.
- Internal proxy self-fetches carry the narrowest credential only (Batch 7):
  the session-ledger liveness check sends the `ga_session_ledger` token as
  that single cookie header to `/api/auth/ledger-check` — never in the URL
  query (query strings land in platform/access logs), and the route ignores
  any `?token=` value. The UTM tracking self-POST forwards only the
  `ga_admin_role` cookie its attribution consumer reads, never the browser's
  full Cookie header (Supabase session / ledger tokens stay out of the
  tracking endpoint).

## CSRF

- `src/lib/csrf.ts` `validateCsrf` checks Origin/Referer against the Host
  header (host only, scheme not compared) and `ALLOWED_ORIGINS` /
  `NEXT_PUBLIC_APP_URL` / `NEXT_PUBLIC_SITE_URL` / `APP_URL`. Today it is
  enforced in `src/proxy.ts` ONLY for unsafe methods on `/api/creator/*`
  (S4 audit: 46 of 296 unsafe handlers). All other cookie-authenticated
  mutations (admin, auth, profile, comments, notifications, storage, ...)
  have no Origin check; their only CSRF defense is `SameSite=Lax` on the
  role cookie.
- A Bearer credential passes the Edge CSRF check on presence alone
  (the Edge proxy cannot verify API keys), but since Batch 4
  `getSession` fails closed when an Authorization header is present
  but is not a valid API key — it no longer falls through to
  Supabase/cookie auth. The CSRF exemption is therefore bound to a
  verified credential for routes authenticating through
  `getSession`/the auth guards; a bogus Bearer credential plus a
  valid cookie gets no session. Cookie-only clients send no
  Authorization header and are unaffected. (This bullet previously
  described the pre-Batch-4 fall-through; corrected in Batch 6 after
  re-verifying `src/lib/csrf.ts` + `src/lib/auth.ts`.)
- Token-version (`tv`): a signed, unexpired role cookie with NO `tv` claim
  is accepted everywhere, including the strict admin gates in the proxy and
  both `getSession` paths, so session invalidation (logout elsewhere,
  password change, ban, demotion) does not kill it. A stale `tv` IS rejected
  on the main paths. Role cookies live 7 days, so any tv-less cookie expires
  naturally within 7 days of minting.

## Known gaps and rollout plan

From the S4 read-only design audit. No phase may reject a request that the
previous phase accepted until its own enforcement phase:

- Phase 0 - docs truth (this section): correct overstated CSRF/tv claims.
  Status: done (PR #98).
- Phase 1 - log-only measurement: proxy evaluates the proposed CSRF rule
  for uncovered unsafe `/api/*` requests and logs `csrf_would_block`;
  `tv_missing` events where a cookie is accepted without a `tv` claim;
  `setRoleCookie` tokenVersion becomes a required parameter. No rejection
  changes. Status: implemented in S5 phase 1 (log-only); measurement window
  runs from its production deploy.
- Phase 2 - CSRF enforcement for `/api/admin/*` unsafe methods, plus
  `getSession` fail-closed when an Authorization header is present but
  invalid. Status: Bearer fail-closed done in Batch 4
  (security/technical-remediation-batch-4); admin Origin enforcement NOT
  started - it remains gated on the 2026-12-25 log-window review
  (`csrf_would_block` zero for `/api/admin/*` for 7 days apart from
  reviewed exempt traffic). Staged plan: (a) review Dec 25 telemetry,
  classifying `origin_missing` / `origin_mismatch` / `referer_only` /
  `bearer_unverified` per route; (b) known legitimate non-browser clients
  to exempt or verify server-side before enforcing: API-key clients
  (verified in `getSession`), cron shared-secret routes including
  `/api/admin/scheduled-publish/check` (admin path, cron credential),
  telegram webhook/bridge (own secret/HMAC), internal proxy self-POSTs
  (telemetry/utm); (c) enforce Origin in proxy for `/api/admin/*` unsafe
  methods with that exemption list; (d) owner manually tests a few admin
  actions; (e) monitor `csrf_would_block`/403 rate for 7 days.
- Phase 3 - CSRF enforcement for the remaining cookie routes with an
  explicit exemption list (telegram webhook/bridge, cron, internal proxy
  self-POSTs); in-route check for the storage relay; convert the
  badges/recalculate GET mutation to POST. Status: not started.
- Phase 4 - tv enforcement: reject tv-missing cookies after the log-only
  window shows `tv_missing` at zero for 7 days. Status: not started;
  Batch 4 did not enforce (seven-day zero condition not yet verified -
  Dec 25 check). Legacy impact when enforced: holders of pre-Phase-1
  tv-less role cookies (7-day lifetime, so a shrinking population) get a
  one-time forced re-login; live Supabase sessions heal silently via
  heal-role; no API-client impact.
- Phase 5 - cleanup: drop the Referer fallback if logs show zero use,
  migrate cron GET jobs to POST, final docs wording. Status: not started.

## Reading the phase 1 measurement events

Events are structured log lines (proxy logger; pino in Node, console
fallback in Edge) visible in Vercel project logs / log drains. Search the
exact strings:

- `csrf_would_block` - one event per route+signal per minute per instance,
  fields: method, route pattern (ids replaced with `[id]`), signal
  (`origin_missing`, `origin_mismatch`, `referer_only`,
  `bearer_unverified`), requestId when present. Never cookies, tokens,
  full URLs, IPs, or user ids. Emitted only for unsafe `/api/*` requests
  not covered by `validateCsrf` and not exempt (telegram webhook/bridge,
  cron, internal proxy self-POSTs). Note: the Edge proxy cannot verify
  Bearer credentials, so legitimate API-key traffic appears as
  `bearer_unverified`; `referer_only` measures Referer-fallback reliance.
- `tv_missing` - fields: code path only (`proxy.getRoleFromCookie`,
  `getSession.supabase`, `getSession.role-cookie`, `auth-me.supabase`,
  `auth-me.role-cookie`), same rate limiting. Means a role cookie without
  a `tv` claim was accepted (log-only; nothing was rejected).

Decision rules: enforce CSRF for admin (phase 2) when `csrf_would_block`
for `/api/admin/*` routes is zero for 7 days apart from known exempt
traffic (`bearer_unverified` from known API-key clients and `referer_only`
are reviewed explicitly, not silently ignored). Enforce tv (phase 4) when
`tv_missing` is zero for 7 days.

## Destructive/admin input boundaries (Batch 8)

Four weak-validation routes now fail closed with zod before any destructive
write or broadcast fan-out (`src/__tests__/batch8-validation.test.ts`):

- `DELETE /api/admin/video-cache`: clearing the whole cache requires an
  explicit JSON body `{ "all": true }`; scoped deletes use
  `{ "urls": [...] }` (max 200 URLs, each 1-2048 chars, de-duplicated; an
  explicit empty list is a scoped no-op). No body, malformed JSON, `{}`,
  `all: false`, a non-boolean `all`, or `all` combined with `urls` returns
  422 and deletes/audits nothing. Previously every parse failure or missing
  `urls` fell through to `deleteMany({})` (fail-open wipe). Compatibility:
  there is no in-repo client for this route; any external caller that relied
  on a body-less DELETE to clear everything must now send `{ "all": true }`.
  Guest/non-admin guard failures return 401/403 (was 500 for guests).
- `POST /api/admin/sessions`: revoke-all requires the boolean `all: true`.
  `all: "false"` (and `"true"`/`1`) returns 422 and revokes nothing — the
  old truthiness check deleted every active session for `"false"`.
  `token`/`sessionId` must be strings of at most 512 chars. Valid
  `{all:true}`, `{token}`, `{sessionId}`, `{all:false, token}` and the
  missing-selector 400 response are unchanged; malformed JSON is now 422.
- `PUT /api/users/[username]/profile`: bounded zod schema after the
  ownership check. Username uses the shared `UsernameSchema` (3-30 chars,
  `[a-zA-Z0-9_-]`; empty/null still means "no change"), display/first/last
  name max 100, bio max 500, social/avatar/banner URLs max 2048,
  `profileVisibility` is the existing enum, and `hideJoinDate` must be a
  real boolean (`"false"` no longer coerces to `true`). Avatar/banner must
  be empty/null, a relative path, or an http(s) URL — `javascript:`,
  `data:` and protocol-relative URLs are rejected. Existing normalization
  is preserved: social URLs still pass through `sanitizeUrl` (unsafe schemes
  become null), accent color is trimmed, empty bio/social/accent become
  null, and empty/null names and images are stored as sent. Unknown fields
  are stripped as before. Compatibility: clients sending coerced types,
  over-long fields, or non-http(s) avatar/banner URLs now get 422 instead
  of a write or a 500; the settings UI already sends in-bounds values.
- `POST /api/admin/notifications/send`: title max 500 and message max 5000
  (trimmed, matching `POST /api/notifications`), `type` must be a known
  `NotificationType` (omitted/empty still defaults to `system_alert`),
  `channels` must be 1-3 known channels (omitted/empty still defaults to
  `in_app`; duplicates are de-duplicated), `target` is `all|role|users`,
  `role` must be a canonical role, and explicit `userIds` are capped at
  500 ids of 1-128 chars (de-duplicated). Rejected bodies return the
  existing Arabic 422 messages where they existed and never reach recipient
  lookup, `sendNotification`, or audit; malformed JSON is 422, not 500.
  Compatibility/residual: `all`/`role` broadcasts are deliberately not
  recipient-capped (a cap would silently change broadcast reach); the
  write fan-out is chunked/bulk-written inside `sendNotification`
  (perf/batch2-broadcast, see `docs/backend/notifications.md`).

## Rate limits

- `src/lib/rate-limit.ts` (Redis-backed, in-memory fallback, fail-open).
- Client IP comes from `x-forwarded-for` / `x-real-ip`, trustworthy only
  behind Vercel's proxy (see `docs/backend/auth.md`). If the app is ever
  exposed directly, rework IP derivation before relying on these limits.
- Auth, tracking/click/view, upload and admin-write routes carry limits;
  new public or write endpoints should too.

## Environment variables (names only)

Full list with descriptions: `.env.example` and `docs/ENV-VARS.md`.
Server-only secrets must never use the `NEXT_PUBLIC_` prefix. Never commit
`.env*` files (except `.env.example` with placeholders), key files
(`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa*`, `id_ed25519*`), credential
JSON, or `.npmrc` - `.gitignore`/`.dockerignore` enforce this.

## Upload rules

- Reject by Content-Length before parsing multipart (missing/oversized
  length -> 413); caps: upload-image 60MB, avatar 5MB, banner 60MB,
  creator/files multipart 10MB (large files use the streaming relay).
- Declared MIME, filename extension and magic bytes must agree
  (`src/lib/upload-validation.ts`); SVG is blocked for avatars/banners.
- Per-user rate limits and quota checks on every upload route.
- Never auto-create public storage buckets; never issue signed upload URLs
  without an extension/MIME allowlist and role check.

## Server-side fetching (SSRF)

- User-supplied URLs fetched server-side go through `src/lib/ssrf-guard.ts`:
  http/https only, no credentials, ports 80/443 only, DNS resolution with
  private/loopback/link-local/metadata/reserved ranges blocked, redirects
  re-validated per hop, timeout and response-size caps.

## Cron secrets

- `/api/cron/*` endpoints require the `CRON_SECRET` shared secret via
  `src/lib/cron-auth.ts`. Keep it set in production; rotate it like any
  other secret if exposure is suspected. Details: `docs/backend/cron-jobs.md`.

## Rotation checklist - secrets committed in git history

A real `.env` and seed-script password literals exist in git history
(S1 audit). Deleting them from the tree did not remove the values. If any
of these were ever live, rotate them in the provider dashboards (owner
action; never paste values in chat, issues, or PRs):

- [ ] `DATABASE_URL` / database password (Neon)
- [ ] `JWT_SECRET` (rotating invalidates existing sessions)
- [ ] `SUPABASE_SERVICE_ROLE_KEY`
- [ ] `SUPABASE_DB_URL`
- [ ] Seeded account passwords, if any environment was seeded with the old
      seed scripts (literals remain in history)
- [ ] Confirm Supabase RLS on all tables, storage bucket policies, and
      GitHub branch protection on `main`

History rewrite is a separate owner decision (force-push + re-clone),
mainly relevant if the repo is or becomes public. Rotation comes first
either way.

## On an incident

1. Contain: rotate/revoke the exposed secret or key first; disable the
   affected route/feature if abuse is ongoing.
2. Assess: check provider logs (Vercel, Supabase, Neon, Redis) and audit
   logs for what was accessed; do not delete evidence.
3. Eradicate: fix the root cause on a branch with tests; never hot-push
   to `main`.
4. Recover: redeploy via the normal PR flow, verify, then monitor.
5. Record: write what happened, what rotated, and what changed - names and
   dates only, no secret values.

## Suggested OpenCode permissions (not applied)

Suggestion only - `opencode.json` was deliberately not created or edited.
The syntax below must be verified against the installed OpenCode version
before use:

```json
{
  "permission": {
    "edit": "ask",
    "bash": {
      "*": "ask",
      "git status*": "allow",
      "git diff*": "allow",
      "git log*": "allow",
      "bun run typecheck": "allow",
      "npx jest*": "allow",
      "git push*": "ask",
      "gh pr merge*": "ask",
      "prisma migrate*": "deny",
      "prisma db push*": "deny",
      "prisma db reset*": "deny"
    },
    "webfetch": "ask"
  }
}
```

## Upload malware scanning (known gap)

Creator file uploads (`src/app/api/creator/files/route.ts`) pass MIME +
magic-byte gates (`src/lib/upload-validation.ts`). There is NO ClamAV or
remote malware scanner wired: Vercel serverless has no `clamd`, and no
scanning API is configured. `scanUploadForViruses` only rejects the EICAR
anti-malware test signature in the inspected head bytes and honestly
returns `scanned: false`. EICAR rejection is NOT equivalent to real
malware scanning and must not be presented as a completed security
feature. Do not claim uploads are virus-scanned. This is an explicitly
tracked security gap. Owner decision (2026-12-21): do not introduce a
paid external scanning service yet; revisit provisioning a remote
scanning API (or explicit risk acceptance) before marketing scanning
as a control.

## Backup artifacts

- pg_dump backups contain the full database, credentials included:
  treat every artifact (local `BACKUP_DIR`, weekly dumps, S3/R2
  bucket, Neon PITR) as a secret. `/api/admin/backup` is owner-only
  and has no download/restore endpoint; there is no automated JSON
  restore path — restore is the operator-run, insert-only procedure
  in `docs/BACKUP-STRATEGY.md` §7.
- The JSON fallback backup is **confidential, not safe to share**:
  export uses one explicit allowlist (approved tables, scalar fields,
  and SiteSetting keys in `src/lib/backup.ts`), so credential tables,
  privilege/role fields, and operational security state are excluded
  — but allowlisted rows still contain sensitive PII, private
  content, and reference-only operational configuration in plain
  gzip. Access-control, encrypt, retain briefly, and audit access,
  exactly like a pg_dump.
- **Operational configuration is never restorable (Option A):**
  site settings (incl. maintenance mode, download trusted hosts),
  quotas, tier thresholds, role/template/ad/section/achievement
  definitions, and points/usage/storage counters are exported
  reference-only (`referenceOnly`, `nonRestorable: true`) and the
  restore path never applies them, wherever an artifact places them.
- Privilege is never restored from an artifact, and restore is
  insert-only and collision-safe: nothing is updated, upserted, or
  email-matched, so a colliding row cannot overwrite or re-link the
  existing trusted Owner — it is skipped and reported, and every row
  referencing that blocked identity or any pre-existing user is
  skipped with it (never attributed to the existing account).
  Privilege-adjacent trust indicators (mod workflow/featured/
  official/quality/counters, team/series official, news
  visible/sticky, report action/fraud score, internal ticket
  messages, tier history to tier 0, ...) are reset/stripped on restore;
team achievements and interactions against pre-existing content do
not restore;
  content comes back unpublished and uncounted. Invalid rows skip
  individually with reasons, unique collisions are pre-checked, and
  restore-session ownership (`createManyAndReturn` returned rows,
  never ID existence) means restored records attach only to records
  inserted by the same restore — concurrent same-ID inserts are not
  adopted (self-referencing tables insert level by level against
  verified parents), pre-existing/cross-mod parents never attach,
  duplicate ids/uniques can never resurrect a blocked identity
  (order-aware seeding from invalid/collided/duplicate rows, claims
  compared trimmed, control/full-\p{Cf}/variation-selector-stripped,
  NFC-normalized (pre-existing lookups query NFC+NFD dual spellings
  so legacy NFD-stored identities still collide) with ISO/
  epoch-ms date components and decimal-stringified bigint ids;
  concurrent restores serialize on an advisory lock so case-variant
  identities cannot both insert) — and oversized payloads are
  rejected by the 64 MiB byte cap before parsing (object input
  deep-cloned measuring exact serialized bytes, container-capped).
  Roster/notification display text resets to neutral values and
  derived counters/baselines to zero.
  Imported non-colliding users are members by default; privileged
  accounts are preserved/re-provisioned out of band. Legacy or
  untrusted JSON is restored only through `restoreJsonBackup`,
  never raw and never through another importer. Details:
  `docs/BACKUP-STRATEGY.md` §7.
- Pre-Batch-7 JSON artifacts DID contain credential material and
  privileged roles. Their inventory/remediation is a metadata-only
  proposal awaiting owner approval (no artifact accessed, deleted,
  or rotated yet): `docs/BACKUP-STRATEGY.md` §8. Details: §7 there.
