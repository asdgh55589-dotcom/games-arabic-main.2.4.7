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
