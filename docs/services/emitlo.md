# Emitlo (Transactional Email - fallback)

## What it's used for
Fallback email transport when Brevo is not configured (`EMAIL_PROVIDER=emitlo` or auto-detect
order in `src/lib/email/index.ts`).

## Where it is used in the code
- `src/lib/email/emitlo.ts` - provider adapter
- `src/lib/email/index.ts` - resolution order (Brevo -> Emitlo -> none/console)
- Notification pipeline uses it only via the shared contract ->
  `src/lib/notifications/email-service.ts`

## Env var NAMES
- `EMITLO_API_KEY`
- `EMITLO_API_URL` (default `https://api.emitlo.com`)
- `EMITLO_TIMEOUT_MS` (default 10000; non-numeric/non-positive falls back)
- `EMAIL_PROVIDER` (`emitlo` forces Emitlo)

## Correct usage patterns
- Docs-verified shape (note inside the adapter): POST `{EMITLO_API_URL}/api/v1/messages`,
  `Authorization: Bearer <key>`, JSON body `{ from_email, from_name?, to_email, to_name?,
  subject, body, reply_to?, attachments? }` -> HTTP 202 `{ status: "success", data: { message_id } }`.
- Multi-recipient sends fan out as sequential single-recipient POSTs (no batch endpoint used).
- Only the HTML `body` field is used (no plain-text fallback field).

## Pitfalls / limits / error handling
- Error envelope `{ status: "error", error: { code, message } }` with
  401 UNAUTHENTICATED / 403 FORBIDDEN / 404 / 409 / 422 (incl. size errors) /
  429 RATE_LIMITED (+ `Retry-After`) / 500.
- `send()` follows the fail-open `EmailResult` contract like the Brevo adapter.
- Timeout default 10s per request; adapter hardening mirrors Brevo's.

## Testing / mocking locally
- Unset key -> never called in `auto` mode. `EMAIL_PROVIDER=emitlo` + fake key -> network fails
  in dev but error paths are covered by unit tests around the adapter contract.

## Official docs
https://docs.emitlo.com/api/send-email/ (as documented in the code header, fetched 2026-09-12).
