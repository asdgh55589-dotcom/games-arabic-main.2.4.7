# Technical debt remediation — status and owner decisions

Branch `chore/technical-debt-remediation` (local, not merged). Visual
redesign is postponed until these batches are reviewed. Audit source:
2026-12-18 technical debt & architecture audit.

## Batches landed on the branch

1. Safe cleanup: HTML prototypes, tracked tsbuildinfo, dead
   `tailwind.config.ts`, 28 verified dead files, 12 unused dependencies,
   Sonner call sites migrated to the mounted Radix toaster, legacy root
   docs archived under `docs/legacy/` (content preserved).
2. Backend/security: EICAR signature rejection on creator uploads +
   caller enforcement, zod validation on `POST /api/notifications`,
   ClamAV gap documented in `docs/SECURITY.md` (no scanner exists;
   owner decision: remote scanning API or explicit risk acceptance).
3. Code quality: typed `authErrorStatus` helper; `catch (err: any)`
   removed from quotas/sessions/profile routes (api-route `any` 73 -> 60).
4. Data/fetching: direct-fetch inventory + migration rule in
   `docs/frontend/data-fetching.md`; reference slice migrated to
   `apiFetch`. Remaining sites migrate when touched; no big-bang rewrite.
5. This document: remaining decisions below. No risky removals.

## Conservative defaults applied (owner decisions still needed)

- `components/official-ui/` second shadcn kit: KEPT untouched. Unify or
  remove only in the postponed UI architecture phase. Its dependencies
  (individual @radix-ui packages, vaul, sonner) therefore remain.
- Unwired features KEPT: `src/lib/achievements.ts`, `src/lib/export/`
  (csv/excel), `src/lib/terminology.ts`, `src/hooks/use-reduced-motion.ts`.
  Decision per feature: wire it, or delete with its tests.
- Deprecated admin pages (`admin/{publish,social}/**`, sidebar
  «صفحات قديمة»): KEPT until routes/redirects/permissions/replacements
  are reviewed.
- `/preview/swiss-home`: KEPT until external usage is checked.
- Test-only modules (13, ~688 LOC): KEPT; deleting them means deleting
  their tests and deciding the intended coverage first.
- Unused exports (341 by knip): mostly structural (shadcn barrels,
  rich-text contract). No churn; trim per-symbol when touched.

## Seed systems — canonical recommendation

Three overlapping systems exist: wired template seeds
(`seed:templates`, `seed:email-templates` package scripts),
`prisma/seed-{content,expanded,special-roles,tier-rules}.ts`, and
`scripts/seed{,-full,-teams-series}.ts` (the last is known-broken
against the current schema, Team.ownerId unique).
Recommendation: canonical = `prisma/seed-*.ts` invoked via package
scripts; `seed-expanded.ts` is the demo/preview dataset (used for the
isolated preview database). Preserve `scripts/seed*` until the owner
confirms no ops routine uses them, then delete in one reviewed change.
Note: `tsx` was an unlisted binary fetched at runtime by seed/meili
scripts and the Vercel build; owner approved adding it to
devDependencies for reproducibility (2026-12-21), done in a separate
commit. Legacy seed scripts remain preserved per above.

## Remaining verified debt (not done, by design)

- CSRF/tv enforcement phases 2-4 (log-only window running; see
  `docs/SECURITY.md`).
- 150 mutating routes without a zod/schema reference (many validate
  manually); add zod per-route when touched, with regression tests.
- Dual desktop/mobile trees, mod form x2, tables x3, consent x2:
  UI-phase work, postponed with the redesign.
- `any` burn-down continues (api 60, non-test src ~370).

## Batch 2 (chore/technical-debt-remediation-batch-2)

### Dependency integrity review of Batch 1 (PR #102)

Reviewed `package.json` + `bun.lock` diff `bc9be559..741db745` and ran
knip `--dependencies`. Findings, no dependency removed in this batch:

- Direct removals (12) and `tsx` devDependency addition are as documented
  above; frozen-lockfile install, CI, and the Vercel build passed on #102.
- Transitive re-resolution after removing direct Radix packages: the
  copies still required by `components/official-ui/` moved within their
  parents' semver ranges (react-aspect-ratio 1.1.8->1.1.15,
  react-context-menu 2.2.16->2.3.7, react-hover-card 1.1.15->1.1.23,
  react-menubar 1.1.16->1.1.24, react-navigation-menu 1.2.14->1.2.22,
  react-popover 1.1.15->1.1.23, react-scroll-area 1.2.10->1.2.18).
  These are patch/minor bumps of UI primitives used only by the kept
  official-ui kit; no API surface used by app code changed. Risk is
  visual/behavioral inside official-ui components, which is why the UI
  phase (not this batch) owns any pinning or unification decision.
- `esbuild` (+ platform packages) entered as a transitive dependency of
  the new `tsx` devDependency; dev/build tooling only, not runtime.
- Removing `@opentelemetry/sdk-node` dropped its grpc/protobuf exporter
  tree; `@opentelemetry/instrumentation` re-resolved 0.222.0->0.220.0 to
  match the remaining sdk-logs/sdk-metrics/http-exporter set. No code
  imported sdk-node (verified in Batch 1).
- knip reports 11 "unused" dependencies; every one is a false positive:
  the Radix/sonner/vaul entries are imported by
  `src/components/official-ui/*`, `@uppy/locales` by the creator
  uploaders, and `sharp` is the Next.js image-optimization runtime
  dependency (serverExternalPackages). Removing any of them would break
  kept code, so none was removed. Dev false positives: `tailwindcss`
  and `tw-animate-css` (CSS-first Tailwind 4), `pino-pretty` (dev log
  transport by name).

### Batch 2 changes implemented

- Types: `src/lib/counters.ts` `db: any` replaced with per-function
  minimal structural delegate types; endorse route transaction client
  and counter-update data typed (`Prisma.TransactionClient`,
  `Prisma.ModUpdateInput`, counter-column union); cron-ledger catch
  narrowed; admin sessions `where` typed. Typing exposed a real bug:
  `recordNewsClick` passed `referrer` to `NewsClick.create`, a field
  that does not exist in the schema, so Prisma would throw at runtime;
  removed (no schema change). `recordAdClick` now stores the referrer
  its schema column exists for. API-route `any` 60 -> 53.
- Validation: zod schemas for `PUT /api/admin/quotas` and
  `PUT /api/admin/badges/settings`, preserving coercion, bounds,
  messages, field-error precedence, auth, and response envelope.
- Duplication/performance: admin audit/comments/endorsements/sessions
  list routes migrated to shared `parsePagination`; non-numeric
  page/limit now fall back to defaults instead of propagating NaN into
  Prisma skip/take. Remaining inline pagination sites migrate when
  touched.
- No UI/CSS/visual changes, no schema/migration changes, no production
  env or database changes in this batch.

## Batch 3 (chore/technical-debt-remediation-batch-3)

Baseline: main `81041fb0` (PRs #102/#103/#104 merged).

- Types: Telegram client `any` 51 -> 0 via unknown/record domain types and a
  generic `TelegramResponse<T>`; API boundaries typed (`authErrorStatus`,
  Prisma where/update inputs, unknown narrowing in download-settings and
  YouTube metadata). Non-test `any` word count 444 -> 370; API 82 -> 59
  (word count includes comments; Batch 2 baseline used a narrower count).
- Validation: audited 377 route files / 235 mutating files; files without a
  zod reference 148 -> 144. Added zod to notifications bulk delete (bounded
  ids, abuse cap), search/UTM tracking (contract-preserving), and admin
  saved searches. Remaining routes validate manually or need per-route
  contract review; do not bulk-convert blindly.
- Pagination: 14 list routes migrated to shared `parsePagination`
  (reports, tickets, scheduler, activity-log, news, creator comments/mods/
  requests, admin mod-requests/notifications/tier-history, top-mods, user
  activity/full-profile), preserving defaults/caps; previously unbounded
  tickets/scheduler/tier-history/news now cap limit at 100 and invalid
  values fall back instead of NaN. One manual site remains
  (creator team activity, spec-specific limit semantics).
- Security audit (no enforcement change in this batch): HIGH - CSRF
  enforcement still creator-only with unverified Bearer exemption and
  tv-missing cookies accepted (log-only `csrf_would_block`/`tv_missing`
  window governs phases 2-4 in docs/SECURITY.md); MEDIUM - no real malware
  scanning (EICAR only, `scanned: false`, owner decision: no paid scanner
  yet); MEDIUM - 144 mutating files without zod reference (many manual
  validation, review per route); LOW - unbounded bulk/tracking inputs fixed
  above. Auth guards, upload MIME/magic-byte/quota gates, SSRF guard, and
  cron secret checks verified present in code.
- Dependencies: knip again reports the same 11 unused + 3 dev; all verified
  false positives in Batch 2 (official-ui, @uppy/locales, sharp runtime,
  CSS-first Tailwind, pino-pretty). None removed, no broad upgrades.
- No UI/CSS/visual changes, no schema/migration changes, no production
  env or database changes in this batch.

## Batch 5 (2026-12-22)
Fresh API audit: 377 route files, 520 handlers (GET 225, POST 172, PUT 32, PATCH 32, DELETE 59), 235 mutating files, 63 files referencing zod (61 mutating), 174 mutating files without a zod reference (many use manual validation; per-route review continues). High-risk fixes: maintenance PUT bounded boolean/title/message + parallel upserts; admin role PUT bounded string role (malformed JSON no longer 500s); files bulk-delete zod ids, dedupe, single findMany replacing up to 50 findUnique calls (N+1). Oversized modules: docs/mod-form-docs 1647 lines, social/publish-multi 893, template-lifecycle 855 — split only with behavior tests, not in this batch. Security: CSRF telemetry review 2026-12-25 and tv_missing 7-day zero condition unchanged, no enforcement activated.

## Batch 6 (2026-12-22, branch chore/technical-debt-remediation-batch-6, base f31e5ded)

Comprehensive final audit + only verified low-risk fixes. No UI, schema,
dependency, removal, production-env, or CSRF/tv enforcement changes.

### Implemented in this batch

1. **P2 settings leak (fixed):** `GET /api/settings/bootstrap` returned
   ALL `siteSetting` rows unfiltered to any authenticated user, bypassing
   `filterPublicSettings` (used by public `GET /api/settings`). Now applies
   the same allowlist. Consumer check: the sole caller
   (`src/views/settings.tsx`) reads `profile`/`notifications` only and
   never reads `payload.settings`, so no consumer loses data. Regression
   test in `src/__tests__/batch6-validation.test.ts`.
2. **Docs truth:** `docs/SECURITY.md` CSRF Bearer bullet described the
   pre-Batch-4 fall-through to cookie auth; corrected to the verified
   current behavior (Edge passes Bearer on presence, `getSession` fails
   closed on a present-but-invalid Authorization header since Batch 4).
   This audit report is the other half of the docs item.
3. **Zod cluster — admin special-roles:** `POST /api/admin/special-roles`
   and `PUT /api/admin/special-roles/[key]` previously passed body fields
   straight to Prisma with no validation (wrong types/malformed JSON =
   500). Shared schemas in `src/app/api/admin/special-roles/schema.ts`
   preserve the contract exactly (POST defaults Star/#6b7280/'', empty
   `nameEn` allowed, unknown fields ignored; PUT partial update, absent
   fields untouched, empty strings stored); malformed payloads now
   return 422 `VALIDATION_ERROR` and write nothing. Tests cover valid,
   malformed-JSON, wrong-type, missing-required and oversized cases.
4. **Broadcast template hoist (smallest evidenced DB fix):**
   `sendNotification` fetched the same in_app `notificationTemplate`
   (`findFirst`) and compiled both Handlebars templates once PER
   RECIPIENT. `loadNotificationContentRenderer` now fetches+compiles
   once per batch (lazily, on first actual send, so all-skipped/
   deduplicated batches still do no template query) and renders
   per-recipient variables; missing/failed template still falls back
   per recipient. `renderNotificationContent` keeps its signature for
   the drain path. Tests assert one `findFirst` for 3 recipients with
   personalized titles, and one fetch + fallback when no template.
   The dashboard two-aggregate merge was the alternative; the hoist was
   chosen because it removes an N+1 on the P1 broadcast path, while the
   dashboard merge only saves one already-parallel query.

### Audit findings, prioritized (VERIFIED = re-checked in code this batch; ASSUMED = audit-supplied, not independently re-proven here)

| Pri | Finding | Verdict |
|---|---|---|
| P1 | Broadcast notifications still write per recipient (notification + job + log creates in a loop, `src/lib/notifications/service.ts`); template N+1 fixed above, write fan-out remained at audit time — addressed in perf/batch2-broadcast (chunked bulk writes, parity tests) | VERIFIED (loop read in code) |
| P1 | Comments list loads ALL root ids then sorts/paginates in JS (`src/lib/comments/repository.ts` `listVisibleComments`: unbounded root-index `findMany`, `orderRoots` JS sort, cursor = findIndex) — addressed in perf/batch2-comments (DB orderBy + lexicographic keyset cursor, pinned-first preserved, one `groupBy` for reply counts; no schema/index change, see `docs/backend/database.md`) | VERIFIED |
| P1 | Analytics routes aggregate in JS over fetched rows (`src/app/api/admin/analytics/*`) instead of DB `groupBy`/aggregate | ASSUMED (routes exist; per-route row volumes not re-measured) |
| P1 | `syncModRelations` (`src/lib/mod-relations.ts`, called from creator mods create/update) can diverge from the mod row it syncs (separate writes, no single transaction guarantee reviewed) | ASSUMED (call sites verified; divergence mode not reproduced) |
| P1 | Query fan-out hotspots remain (homepage fan-out is cached per `src/lib/home-cache.ts`; admin dashboard fires 12 parallel queries incl. two separate `mod.aggregate` sums that could merge into one) | VERIFIED for dashboard; ASSUMED elsewhere |
| P1 | Cron `promote-tiers` (`src/app/api/cron/promote-tiers`) cost/scan shape not re-audited this batch | ASSUMED |
| P2 | CSRF Origin enforcement still creator-only (`src/proxy.ts`); other cookie mutations rely on `SameSite=Lax`. Log-only `csrf_would_block` window governs phase 2 | VERIFIED — enforcement verdict **PENDING 2026-12-25 log review**; NOT activated in this batch |
| P2 | tv-less role cookies still accepted everywhere (stale tv rejected); `tv_missing` log-only window governs phase 4 | VERIFIED — enforcement verdict **PENDING 2026-12-25 / 7-day-zero check**; NOT activated in this batch |
| P2 | Upload malware scanning gap: `scanUploadForViruses` rejects only the EICAR test signature, returns `scanned: false`; no ClamAV/remote scanner (owner decision 2026-12-21: no paid scanner yet) | VERIFIED (`src/lib/upload-validation.ts`, `docs/SECURITY.md`) |
| P2 | Internet Archive relay has no stub/fallback when IA is unconfigured/down | ASSUMED |
| P2 | `POST /api/storage/upload-image`: declared-MIME allowlist only (no magic-byte check), 60MB cap, whole file buffered before FreeImage upload | VERIFIED |
| P2 | Weak/no validation clusters remain beyond special-roles: admin scheduler, tickets, tier-rules etc. (manual validation of varying strength) | ASSUMED (special-roles was the verified instance fixed here) |
| P3 | API surface: 377 route files, 526 handlers (520 `export async function` + 5 `export const GET` + 1 re-exported POST), 296 mutating handlers / 236 mutating files | VERIFIED (recounted this batch) |
| P3 | Validation coverage: zod `safeParse` in 99 mutating handlers (audit count); manual validation strong 106 / weak 79 / none 7 (audit classification) | ASSUMED (classification not re-derived; safeParse occurrences spot-counted at 109 incl. non-mutating) |
| P3 | Auth guards on 277/296 mutating handlers; the rest by-design (cron secret, webhooks, public tracking/auth entry points) | ASSUMED |
| P3 | knip "unused" reports are false positives (official-ui kit, `@uppy/locales`, `sharp` runtime, CSS-first Tailwind, `pino-pretty`); unused-but-kept features stay per earlier owner defaults | VERIFIED in Batch 2/3, unchanged |
| P3 | `any` burn-down: ~306 remaining (audit count; method-dependent — spot counts this batch: 266 typed-`any` patterns / 353 word occurrences, non-test) | ASSUMED |
| P3 | Endpoint smoke test behind deployment SSO could not be run from this environment; preview behavior of merged batches is therefore not smoke-verified here | ASSUMED (SSO smoke) |

### Remaining order of work (next batches, owner-gated where noted)

1. 2026-12-25: review `csrf_would_block` + `tv_missing` telemetry;
   only then decide CSRF phase 2 (admin) / tv phase 4 enforcement.
2. ~~Comments root ordering/cursor into SQL~~ done in perf/batch2-comments
   (keyset pagination + `groupBy` reply counts, behavior/perf tests);
   residual: no new index, so confirm DB query plans at production scale.
3. ~~Broadcast write batching~~ done in perf/batch2-broadcast (createMany +
   job/log fan-out, dedup/preference parity tests); analytics JS aggregation per route.
4. Next zod clusters one at a time (scheduler, tickets, tier-rules),
   contract-preserving with malformed-422 tests, as done here.
5. Upload hardening decision: magic bytes on upload-image; scanner
   provisioning or explicit risk acceptance (owner).
6. `syncModRelations` transactional review; cron promote-tiers scan;
   dashboard aggregate merge (trivial, ride along with any dashboard
   touch). No dependency removals — knip list is false positives.

### PR #108 focused security review (2026-12-22)

19 mutating handlers with no named auth guard, route by route:
intentionally public tracking (rate-limited, bot/dedup):
`POST /api/ads/[id]/click`, `POST /api/mods/[slug]/comment-click`,
`POST /api/mods/[slug]/view`, `POST /api/news/[id]/click`,
`POST /api/news/[id]/view`; public beacons/entry points:
`POST /api/telemetry/edge-error` (rate/size capped, secret-stripped),
`POST /api/auth/send-verification-email` (rate-limited; residual
enumeration/spam oracle — generic response recommended);
disabled 410 stubs: `POST /api/auth/login-identifier`,
`POST /api/auth/register-ledger`, `POST /api/auth/telegram`,
`POST /api/auth/telegram/callback`, `POST /api/mods/[slug]/download`;
protected by another mechanism: `POST /api/admin/setup` (proxy staff gate
+ owner-exists refusal + env-only credentials; bootstrap effectively
unreachable unauthenticated — do not exempt from proxy),
`POST /api/auth/reset-password` and `POST /api/auth/verify-email`
(single-use hashed tokens), `POST /api/auth/telegram/webhook`
(timing-safe webhook secret, fail-closed), `POST /api/creator-requests`
(`resolveUserWithHeal` -> requireAuth + member/onboarding checks);
**genuinely missing authorization (fixed in this review):**
`POST /api/youtube/metadata` + alias `POST /api/video/metadata` let anyone
spawn yt-dlp/write cache while only admin/creator mod forms call them —
now `requireCreatorStudio`. Also fixed: platform-view arbitrary-slug row
pollution (known-key allowlist), youtube malformed-JSON/unbounded URL,
creator-requests wrong-type/unbounded fields, admin scheduler
invalid-date/status.

Validation re-derived: 99 zod, 112 body-consuming without zod =
7 none / 76 weak / 29 strong-manual (84 param-only handlers excluded).
The 7 none (all moderator/admin-guarded; corruption/500 risk, not
unauthorized writes): `PUT admin/ads/[id]`,
`POST admin/mods/[id]/generate-post`, `POST admin/reports/[id]/reject`,
`PUT admin/series/[id]`, `PUT admin/tier-rules/[tier]`,
`POST admin/users/[id]/tier/revoke`, `POST admin/users/inactive/alert`
(negative daysThreshold = unbounded user scan + giant alert email).
Weak P1 priorities next: profile username/avatar/banner, admin sessions
`all` truthiness (deletes all sessions), notifications/send broadcast
bounds, teams/mods bulk array caps, tickets status/assignee enums,
video-cache fail-open wipe, upload-image magic bytes.
Public `siteSetting` allowlist verified key-by-key: all 19 keys public
(branding/SEO/analytics-ID/social); internal keys excluded; exact list
pinned by test. Residual: `GET /api/admin/settings` all rows to
moderator+ (pre-existing, outside PR).

Final verification follow-up (2026-12-22): `send-verification-email` now
returns the identical generic `200 {accepted:true}` (accepted, not sent —
delivery is not claimed) whether Supabase resend succeeds, errors (e.g.
unregistered address), or throws; only malformed email (422) and rate
limit (429) differ, neither of which depends on registration state. Caps:
5 per 10 min per IP plus 3 per hour per recipient (hashed identifier, so
rotating IPs cannot flood one inbox; attempts count for any address).
Upstream failures are logged (`verification_email_resend_failed`) and
reported to Sentry via reportError (deduped, no email attached). A 400ms
minimum response floor blunts timing differences. Residual: upstream
latency above the floor can still vary, so a timing side channel is
reduced, not excluded; limiter fail-open on Redis/memory errors remains.
All 7 previously-unvalidated routes now have bounded zod schemas
(422 before any write/scan), covered by
`batch6-seven-routes-validation.test.ts`.

## Batch 8 (security/batch8-api-hardening, base 2b5b9609)

Implemented the four weak-P1 validation items named in the PR #108 review
that were in scope for this batch; teams/mods bulk caps, tickets enums, and
upload-image magic bytes remain open.

- `DELETE /api/admin/video-cache`: explicit `{all:true}` or bounded
  `{urls:[...]}` (200 x 2048) only; missing/malformed/ambiguous bodies are
  422 with no delete/audit instead of the previous fail-open full wipe.
  No in-repo client exists; body-less external callers must migrate.
- `POST /api/admin/sessions`: `all` must be a real boolean, so
  `{"all":"false"}` no longer revokes every session; token/sessionId are
  bounded strings. Valid revoke shapes and the missing-selector 400 are
  unchanged.
- `PUT /api/users/[username]/profile`: bounded zod schema (shared username
  rules, 100-char names, 500-char bio, 2048-char URLs, visibility enum,
  boolean `hideJoinDate`, http(s)/relative avatar/banner). Existing
  null/empty semantics and social-URL sanitization are preserved; coerced
  types and unsafe/over-long values now 422 before any write.
- `POST /api/admin/notifications/send`: title/message/type/channels/
  target/role bounds and a 500-id cap for explicit recipients, validated
  before lookup/send/audit with the existing Arabic 422 contract.
  Residual by design: `all`/`role` broadcasts stay recipient-uncapped and
  the per-recipient fan-out was chunked/bulk-written in perf/batch2-broadcast (500-recipient chunks, one transaction per chunk; see docs/backend/notifications.md).
- Regression coverage: `src/__tests__/batch8-validation.test.ts` (valid
  payloads preserved; rejected bodies reach no destructive DB call, profile
  write, recipient lookup, send, or audit), plus the two pre-existing tests
  that pinned the old body-less video-cache wipe and malformed-JSON 500.
- No UI/design, schema/migration, dependency, production env, or database
  changes in this batch.
