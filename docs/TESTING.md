# Testing (Jest)

Facts verified from `jest.config.ts` and the test tree (2026-11).

## Layout

| Item | Value |
|---|---|
| Runner | Jest 30, `preset: 'ts-jest'` |
| Default environment | `node` (per-file switch: `@jest-environment jsdom` docblock for DOM/component tests - 25 files use it) |
| Module mapping | `^@/(.*)$` -> `<rootDir>/src/$1` |
| Main directory | `src/__tests__/` - 260 test files (342 including nested `__tests__` folders across `src/*`, `__mocks__`) |
| Ignored paths | `.next/`, `.worktrees/`, `node_modules/` |
| Component tests | `@testing-library/react` (+ `jest-dom`); global mocks under `__mocks__/` |

## How to run

```bash
npx jest src/__tests__/someFile.test.ts    # ALWAYS scope - the full suite is huge
npx jest src/__tests__/dir                 # a folder
npx jest src/__tests__/notifications       # group by prefix (CI does this)
```

There is no `bun run test` script - jest runs via npx. Never point jest at prisma
migrations or the live DB.

## Conventions

1. Mock server seams, not internals: `@/lib/db` (Prisma), `@/lib/redis`, provider modules
   (`brevoProvider` etc.). `resetBrevoCircuit()` / `clearFetchCache()` / `resetCloudinaryCircuitBreaker()`
   are documented test seams (see `docs/services/*.md`).
2. `useFetch` tests: use the in-memory path (no env vars set) and `clearFetchCache()` between cases.
3. Fixtures over network: FreeImage parser fixtures (`src/lib/freeimage.ts`) are the example to copy.
4. Notification code has a dedicated CI gate: `.github/workflows/notifications.yml` runs scoped
   jest paths + `bun run typecheck` + `biome check` on changed files only.
5. Rating suites (2026-11): `src/__tests__/ratings-helper.test.ts`,
   `src/__tests__/rating-schema.test.ts`, plus route suites under
   `src/app/api/mods/[slug]/rating/__tests__/`, `src/app/api/mods/[slug]/rating/review/__tests__/`
   and `src/app/api/admin/mods/[id]/ratings/__tests__/`, plus the fresh UI suite
   `src/__tests__/ratings-ui.test.tsx`. For the bracketed Next.js directories,
   use `npx jest --runTestsByPath <exact paths> --runInBand` (as positional regexes, `[slug]` and
   `[id]` are character classes and will not match).
5. A repo policy test exists: `src/__tests__/no-discord.test.ts` - do not "fix" it; it is a
   deliberate guard (see `docs/backend/auth.md`). Owner decision 2026-11 (final): the route is
   allowlisted with an exact path match (`ALLOWED_PATHS` set in the test) and the test passes.
   Agents must still not edit or weaken the test on their own unless the owner asks.

## Non-UT quality tools

- `bun run typecheck` (tsc; tsconfig excludes `.worktrees/` and caches build info under `node_modules/.cache/`), `bun run lint` (biome lint), `biome check` scoped to the files you changed (read-only), scoped jest, `bun run knip` (unused exports). The repo-wide `bun run check` has known formatting debt tracked separately, so do not require it to pass.
- Lighthouse CI: `lighthouserc.js` via `bun run lhci`. Load testing: `scripts/load-test.ts` (autocannon).

Team points levels/ledger behavior is covered by
`src/__tests__/economy-points-batch2.test.ts` (LEVEL_TABLE thresholds, award
validation and 10000 cap, ledger/balance consistency, progress clamp).
Tier gating (autoTier/pendingApprovalTier, rating-count floor, pending
endpoint auth, manual PATCH/410, cron idempotency) is covered by
`src/__tests__/economy-tier-engine-batch2.test.ts`,
`src/__tests__/cron-promote-tiers-batch2.test.ts`, and
`src/__tests__/admin-tier-pending-q4.test.ts`.
