# API Conventions

Applies to every `src/app/api/**/route.ts`. This file describes only what the code actually does;
cross-check `docs/API-STANDARDIZATION.md` for a longer (older) walkthrough.

## Response envelope - src/lib/api-response.ts

Helpers: `ok(data)`, `okPaginated(data, pagination)`, `fail(code, message, status?)`,
`notFound()`, `internalError(...)`, `validationFail(...)`, `rateLimited(...)` (used by callers
such as `src/app/api/youtube/metadata/route.ts`).

- Success: `{ data: T }` (optionally `{ data, pagination }` where pagination =
  `{ page, limit, total, totalPages }`).
- Errors carry BOTH layers (strict Phase-1 contract):
  - `error: { code, message, details? }` + `requestId` + `timestamp` (backward-compatible)
  - `problem`: RFC 7807 ProblemDetails `{ type, title, status, detail, instance? }`
- **Security rule:** on 500s NEVER pass raw `err.message` into `fail()`/`internalError()`.
  Log server-side (`logger` or `reportError`) and return a generic client-safe message.

## Validation - zod

- Central schemas: `src/lib/schemas.ts` (~50 schema exports) + per-domain files in `src/lib/schemas/`.
- Validate request bodies/queries early; return `validationFail(...)` (400) on shape errors.
- Reference doc: `docs/ZOD-SCHEMAS.md`.

## Auth guards - src/lib/auth.ts

Exact exported guards:
`requireAuth()`, `requireOwner()`, `requireAdmin()`, `requireModerator()`, `requireCreator()`,
`requireCreatorStudio(...)`, `requireManager()`, `requireOnboarded()`, `getOptionalSession()`.

- Role hierarchy (single source: `src/lib/roles.ts`): `member < creator < publisher < moderator < admin < manager < owner`.
- Machine-to-machine: `authenticateApiKey()` from `src/lib/api-key-auth.ts` (ApiKey model, hashed).

## Cross-cutting middleware used inside routes

| Concern | Where | Notes |
|---|---|---|
| Rate limiting | `src/lib/rate-limit.ts` (`rateLimit`, `rateLimitMiddleware`, `rateLimitHeaders`) | Redis-backed, in-memory fallback; identifier hashed |
| CSRF | `src/lib/csrf.ts` (`validateCsrf`) | Origin/Referer checks vs Host + `ALLOWED_ORIGINS`/`NEXT_PUBLIC_*` - enforced in `src/proxy.ts` ONLY for unsafe `/api/creator/*`; other cookie mutations rely on `SameSite=Lax` only; Bearer presence passes the Edge check but `getSession` fails closed if invalid (Batch 4); GET/HEAD/OPTIONS exempt. See `docs/SECURITY.md` known gaps |
| IP bans | `src/lib/ip-ban.ts` (server), `src/lib/ip-ban-cache.ts` (Edge, fail-open) | Only sensitive write paths are checked |
| Idempotency | `src/lib/idempotency.ts` (`checkIdempotency`, `cacheIdempotentResponse`, `idempotentReplay`) | 24h TTL, Redis (`ga:` prefix) |
| Versioning | `src/lib/api-versioning.ts` | `X-API-Version` header, `v1`/`v2`, `versionedResponse()` |
| HATEOAS links | `src/lib/hateoas.ts` | Link builders for resource responses |
| Exports | `src/lib/export/` | `exceljs` / `json2csv` for admin XLSX/CSV downloads |

## OpenAPI / API docs

- Schemas are registered with `@asteasolutions/zod-to-openapi` - registry: `src/lib/openapi/registry.ts`.
- JSON spec: `src/app/api/openapi/route.ts`. UI page: `src/app/api/docs/route.ts`
  (`@scalar/nextjs-api-reference`). When adding routes, add zod + registry entries so the
  reference stays truthful.

## Rules of thumb

1. Route files stay thin: parse -> guard -> validate -> call lib modules -> respond via envelope.
2. No business logic directly hit from UI: views use internal APIs; admin APIs use
   `requireModerator+`; creator studio APIs use `requireCreatorStudio`.
3. Mutating routes: validate zod, honor rate limits, prefer idempotency keys where supported.
4. Response code strings (e.g. `NOT_FOUND`, `VALIDATION_FAILED`) follow existing spellings in
   sibling routes - do not invent new codes when a fitting one exists.
