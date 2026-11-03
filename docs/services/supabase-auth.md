# Supabase Auth

## What it's used for
Identity provider: OAuth (Google) and unifying login flows. Users sync from Supabase into
Neon (`User` + `OAuthAccount`) at the callback; app data is NOT in Supabase.

**Discord: auth planned, NOT implemented (owner decision 2026-11, final).**

- Discord login: planned, not implemented. No Discord OAuth code, env vars, Supabase
  provider config, or auth UI unless the owner explicitly asks in the task.
- Discord as a team-contact link type: exists and is intentional
  (`src/app/api/creator/team/contacts/[id]/route.ts`; Prisma fields `User.discordUrl`
  line 106, `CreatorRequest.discordHandle` line 217, `Team.discordUrl` line 762 of
  `prisma/schema.prisma`) - it is a URL category for TeamContactLink entries, not auth.
- no-discord.test.ts currently fails on HEAD because it does not allowlist that route.
  Owner decision: allowlist that one file in the test. Pending as a separate task. Agents
  must not edit the test on their own.

Older docs (`README.md`, `docs/AUTH_SETUP.md`, `docs/AUTHENTICATION.md`, root
`ARCHITECTURE.md`) mentioning Discord OAuth are stale - bannered legacy, do not use them.

**Supabase Storage is NOT used** by app code (no `storage.from()` usage in src - verified via
grep; storage hosts only linger in next.config.ts `remotePatterns`).

## Where it is used in the code
- `src/lib/supabase/client.ts` (browser SDK), `server.ts` (server client + service-role),
  `middleware.ts` (`updateSession` - runs inside `src/proxy.ts` for every route)
- `src/lib/auth.ts` - session read/join with Neon
- `src/app/api/auth/callback/route.ts` - OAuth callback + user sync (Google + email verified)
- Telegram login (deep link) is implemented natively via the bot API
  (`src/app/api/auth/telegram/**`, `src/lib/telegram-verify.ts`) and resends through
  `src/app/api/auth/telegram-bridge`.

## Env var NAMES
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (SERVER-ONLY - bypasses RLS; never expose to browser)

## Correct usage patterns
- Browser: `createClient()` from `src/lib/supabase/client.ts`; server: `server.ts` variants -
  pick the right one per runtime; the Edge proxy wrapper must stay fail-open with timeouts.
- New OAuth identity sync must run through the callback's upsert path (one place).

## Pitfalls / limits / error handling
- The service-role key full-privileges: treat as a server-only secret; masked in logs only.
- `updateSession` runs for ALL routes - keep it cheap (admin needs only the signed role cookie).
- Do not re-add Discord OAuth. `src/__tests__/no-discord.test.ts` currently fails on HEAD
  because it does not allowlist the intentional team-contacts route (see above);
  allowlisting is a pending owner task - agents must not edit that test on their own.

## Testing / mocking locally
- Needs a real Supabase project for callback flows. For unit tests, mock
  `@/lib/supabase/server` / `client`; never hit Supabase from tests.
- Session-ledger/token-version pieces are testable without Supabase (JWT secret only).

## Official docs
https://supabase.com/docs/guides/auth (+ `docs/AUTH-SYSTEM.md`, `docs/AUTH_SETUP.md`).
