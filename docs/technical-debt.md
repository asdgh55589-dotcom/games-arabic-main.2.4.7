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
