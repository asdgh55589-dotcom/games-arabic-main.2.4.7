# Auth - sessions, roles, admin protection

## Providers & entry points (verified file paths)

| Flow | Code |
|---|---|
| OAuth callback (Google + email provider) | `src/app/api/auth/callback/route.ts` (syncs Supabase user -> Neon `User` + `OAuthAccount`) |
| Supabase clients | `src/lib/supabase/client.ts` (browser), `server.ts` (server, incl. service-role), `middleware.ts` (`updateSession` - runs in the Edge proxy) |
| Telegram deep-link login | `src/app/api/auth/telegram/**`, `src/lib/telegram-verify.ts`, bridge: `src/app/api/auth/telegram-bridge` |
| Identifier login (username/email) | `src/app/api/auth/login`, `src/app/api/auth/login-identifier` |
| Owner first-run setup | `src/app/api/admin/setup` (`OWNER_USERNAME`, `OWNER_EMAIL`, `OWNER_PASSWORD` envs) |
| Password lifecycle | `setup-password`, `change-password`, `reset-password`, `recover` (bcrypt via `bcryptjs`) |
| Email verification | `send-verification-email`, `verify-email`, `verify-email-address` |
| Session ledger (logout-everywhere) | `session-ledger`, `register-ledger`, `ledger-check` (+ `heal-role`) |

`ledger-check` is an internal proxy-only liveness endpoint: the ledger token is accepted only from the httpOnly `ga_session_ledger` cookie header, never from a URL query parameter (Batch 7).
| MFA / TOTP | `src/app/api/auth/mfa/**`, `src/lib/mfa-token.ts`, `src/lib/totp.ts` (`otplib`); enforcement via `MFA_ENFORCED` in the proxy |
| Logout | `src/app/api/auth/logout` |

## Discord - auth: planned, NOT implemented. Contact-link type: intentional.

Owner decision (2026-11, final):

- Discord login: planned, not implemented. Discord OAuth does NOT exist in this project
  (the earlier "vaporization" - commit b994bb6, audit D.2 - removed it deliberately).
- Discord as a team-contact link type: exists and is intentional
  (`src/app/api/creator/team/contacts/[id]/route.ts` - `CONTACT_LINK_TYPES` + `URL_TYPES`;
  Prisma fields `User.discordUrl` line 106, `CreatorRequest.discordHandle` line 217,
  `Team.discordUrl` line 762 of `prisma/schema.prisma`). `discord` there is only a URL
  category for TeamContactLink entries, validated as `https?://` and sanitized - not auth.
- no-discord.test.ts: fixed per owner decision - the route is allowlisted with an exact
  path match (`ALLOWED_PATHS` set) and the test passes. Agents must still not edit or
  weaken the test on their own unless the owner asks.

Chronology (verified from git blame): guard test created 2026-09-12 (b994bb6); route's
`discord` contact-link type added later, 2026-10-24 (174bc51, team role permissions).

Live identity options: Google OAuth + email + Telegram deep link only.

## JWT + role cookie (Edge)

- `JWT_SECRET` (>=32 chars; enforced by `getJWTSecret()` in `src/lib/auth.ts` AND at module
  load in `src/proxy.ts`) signs: the session cookie, the admin-role cookie, MFA/TOTP tokens.
  Rotation guide: `docs/AUTH-SYSTEM.md#jwt-secret-rotation`.
- Admin pages (`/admin/**`) and admin APIs (`/api/admin/**`) are protected in
  `src/proxy.ts` by a signed role cookie `ga_admin_role` - verified with `jose` `jwtVerify`,
  no DB call in Edge. Claims vocabulary: `src/lib/admin-pages.ts`
  (`ADMIN_PAGES_FLAT`, `isPathAllowedByPagesClaim`, `expandLegacyClaims`).
- It also refreshes Supabase sessions for regular routes (`updateSession`) and gates onboarding
  (`getOnboardingGate` from `src/lib/onboarding.ts`).

## Roles - single source: src/lib/roles.ts

`ROLE_ORDER`: `member < creator < publisher < moderator < admin < manager < owner`.
`CREATOR_ROLES` = creator..owner (creator-studio gate). Guards in `src/lib/auth.ts`
(`requireAuth`, `requireModerator`, `requireAdmin`, `requireCreatorStudio`, ...) all derive
from this module - never hand-roll role literals.

## Edge caches (fail-open with timeouts)

- `src/lib/token-version-cache.ts` - `tokenVersion` check against Redis (1s budget, fail-open;
  invalidated by password change / logout-all).
- `src/lib/ip-ban-cache.ts` - IP-ban gate; **strict** variant for Edge write paths,
  fail-open elsewhere. Bans are written server-side via `src/lib/ip-ban.ts`.
- `src/lib/login-defense.ts`, `mfa-defense.ts` - brute-force defenses (Redis-backed).
- `src/lib/csrf.ts` `validateCsrf` - origin checks (`ALLOWED_ORIGINS`,
  `NEXT_PUBLIC_SITE_URL`/`APP_URL`); enforced in the proxy ONLY for unsafe
  methods on `/api/creator/*`. Other cookie-authenticated mutations rely on
  `SameSite=Lax` alone, and any Bearer header passes the Edge CSRF check on presence, but `getSession` fails closed on a present-but-invalid Authorization header (Batch 4). A role cookie with no `tv` claim is accepted everywhere
  (stale `tv` is rejected); see `docs/SECURITY.md` known gaps and rollout.

## API keys (machine-to-machine)

`src/lib/api-key-auth.ts` -> `authenticateApiKey()` against the `ApiKey` model (hashed).
Use for non-user access (e.g. bot/automation routes); do not reuse user-session guards.

## Rate-limit client IP (proxy trust)

`src/lib/rate-limit.ts` derives the client IP from the `x-forwarded-for`
header (first entry), falling back to `x-real-ip`. Those headers are only
trustworthy because production runs behind Vercel's proxy, which sets/overwrites
them; a client cannot spoof them through Vercel. If the app is ever exposed
directly (no trusted proxy in front), these headers become attacker-controlled
and IP-based rate limits / bans must be reworked to use the socket address.
Logic intentionally unchanged (S2 Part 1e documents the assumption only).

## Deep-dive docs

`docs/AUTH-SYSTEM.md` (rotation, tokenVersion details, IP bans),
`docs/AUTHENTICATION.md` + `docs/TELEGRAM-AUTH.md` (legacy overviews),
`docs/ADMIN-AUTH.md` (legacy).

## Rules

1. Never import Prisma into `src/proxy.ts` (Edge).
2. Never log tokens/keys/emails (mask recipients).
3. Prefer existing guards over custom role checks; prefer `isStaff`/role tables over literals.
4. Changing cookie/JWT semantics -> update `docs/AUTH-SYSTEM.md` + this file in the same task.

## Admin session revoke + profile update validation (Batch 8)

- `POST /api/admin/sessions` revoke-all requires boolean `all: true`;
  `all: "false"` is a 422 and revokes nothing (truthiness previously deleted
  every active session). `token`/`sessionId` are bounded strings (512).
- `PUT /api/users/[username]/profile` runs a bounded zod schema after the
  ownership check (shared username rules, name/bio/URL caps, visibility
  enum, real boolean `hideJoinDate`, http(s)/relative avatar/banner only).
  Details and compatibility risks: `docs/SECURITY.md` (Batch 8).
