# CI workflow

`.github/workflows/ci.yml` is the general quality gate. It runs on pull
requests to `main` (docs-only pull requests are skipped via `paths-ignore`
for `docs/**` and `*.md`) and on pushes to `main`. It does not build,
deploy, or use secrets; production deploys stay with Vercel.
`.github/workflows/notifications.yml` remains the separate gate for
notification paths.

## What it runs

1. `actions/checkout@v4` with `fetch-depth: 0`, then Bun pinned to `1.4.4`
   via `oven-sh/setup-bun@v2`.
2. `bun install --frozen-lockfile`
3. `bunx prisma generate` with a dummy localhost `DATABASE_URL` (same
   pattern as `notifications.yml`; generate does not connect to a DB).
4. Changed-files computation: for a pull request, diff against the
   merge-base with the base branch; for a push, diff against the previous
   tip of `main` (`github.event.before`, falling back to `HEAD^`).
5. `bun run typecheck`
6. Read-only `bunx biome check` on changed `src/**/*.ts(x)` files only
   (skipped when there are none), so pre-existing debt in untouched files
   does not block unrelated changes.
7. `npx jest --ci --passWithNoTests --findRelatedTests` on the changed
   `src` files plus any changed test files (skipped when there are none).

The job has `contents: read` permissions, a 20-minute timeout, and
concurrency cancellation per ref.

## Required status checks (owner action)

Adding this workflow does not by itself block merging. To make it a
required check, the repository owner must enable it on GitHub, for example
under Settings > Branches > branch protection rule for `main` >
"Require status checks to pass before merging", and select the `ci` check
after it has run at least once.

Note: because docs-only pull requests skip this workflow, a required `ci`
check would never report on such a pull request and could block it from
merging. Account for that before making the check required.

## Branch and PR workflow

- One branch per task, created from a fresh `origin/main` (`git fetch`
  first); working tree clean before starting.
- Commit with specific paths; push the branch (never push `main`, never
  force push); open a PR to `main` describing scope, verification, and
  what could break.
- Wait for `ci` on the PR. Docs-only PRs skip `ci` (paths-ignore); the
  Vercel check may fail with an account-level error unrelated to the PR.
- Low-risk changes may merge once checks pass when the task says so.
  Risky or behavior-changing PRs are merged by the owner after review -
  agents open them and stop. Never merge PR #78 without explicit owner
  approval.
- Security rules for all of the above: `docs/SECURITY.md`.
