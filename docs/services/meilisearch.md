# Meilisearch

## What it's used for
Primary search for mods/games/etc. When unconfigured, every search path falls back to Prisma
`LIKE`-style queries - feature parity target, graceful degradation everywhere.

## Where it is used in the code
- `src/lib/meilisearch/client.ts` - singleton `meili` client (null -> fallback) +
  `isMeiliEnabled()` + `meiliHealth()` (2s timeout race)
- Search routes under `src/app/api/search/`
- Index maintenance: `scripts/setup-meilisearch-indexes.ts` (`bun run meili:setup`),
  `scripts/seed-meilisearch.ts` (`bun run meili:seed`)

## Env var NAMES
- `MEILISEARCH_HOST`
- `MEILISEARCH_MASTER_KEY` (SERVER-ONLY)

## Correct usage patterns
- Check `isMeiliEnabled()` first; on falsy use the Prisma fallback in the same code path
  (both return the same envelope shape).
- Keep queries optimistic + bounded (the health check races a 2s timer as reference pattern).
- Setup/seed scripts are idempotent for local resets.

## Pitfalls / limits / error handling
- No host/key -> silently Prisma-mode (don't assert Meili in tests unless configured).
- Typo-tolerance and Arabic handling: described in `docs/MEILISEARCH_SETUP.md` (local setup)
  - if results mismatch, re-check index settings from the scripts' setup, not by ad-hoc edits.

## Testing / mocking locally
- Local run: docker + `MEILISEARCH_HOST=http://localhost:7700` (+ master key) then
  `bun run meili:setup && bun run meili:seed`.
- Unit tests mock the singleton (`meili`) and assert the fallback path.

## Official docs
https://www.meilisearch.com/docs
