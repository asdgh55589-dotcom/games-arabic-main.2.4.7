# Brevo (Transactional Email - primary)

## What it's used for
Primary transactional email transport (verification, notifications digests, password emails...)
behind the shared provider contract `src/lib/email/provider.ts`.

## Where it is used in the code
- `src/lib/email/brevo.ts` - provider adapter (POST https://api.brevo.com/v3/smtp/email,
  `api-key` header)
- `src/lib/email/index.ts` - transport selector (Brevo first when `BREVO_API_KEY` exists)
- Sender verification at boot: `instrumentation.ts` -> `verifyBrevoSender()` (fail-open, pages
  Sentry on misconfiguration)
- Storage of the daily-cap counter is Redis via `src/lib/redis.ts`

## Env var NAMES
- `BREVO_API_KEY`
- `BREVO_SENDER_EMAIL` (must match a Brevo-verified sender)
- `BREVO_SENDER_NAME`
- `BREVO_REPLY_TO` (optional)
- `EMAIL_PROVIDER` (`auto` keeps Brevo preferred when present)

## Correct usage patterns
- Callers always go through `src/lib/email/index.ts` `.send()` on `EmailMessage` - do NOT
  fetch Brevo from routes/utils directly.
- Sender identity comes from `BREVO_SENDER_*`; caller-supplied `from` is not forwarded.
- Logs mask recipients (`first2***@domain`); keys never logged.

## Pitfalls / limits / error handling
Verified against `src/lib/email/brevo.ts` (constants at the top of the file):
- Free tier 300/day: `DAILY_LIMIT = 300`, warn at `DAILY_WARN_AT = 250`; counter is a Redis
  key `brevo:daily:<UTC-date>` via `redisIncr` (24h TTL). If Redis is unavailable the check
  FAILS OPEN (`allowed: true`) - the provider-side quota remains the backstop (NOT a memory
  fallback; earlier wording corrected). Refusal returns `{ ok: false, reason: 'daily-limit' }`.
- Retry policy (in `send()`): attempt 1 + exactly 1 retry after `RETRY_DELAY_MS = 2000` on
  5xx or timeout ONLY; 4xx/429 never retried (`reasonForStatus`: 402/429 -> rate-limited).
  Per-attempt HTTP timeout is `TIMEOUT_MS = 10s` (AbortController).
- Circuit breaker: opens after `MAX_CONSECUTIVE_FAILURES = 3`, `CIRCUIT_OPEN_MS = 5min`
  half-open trial; success resets it. `resetBrevoCircuit()` is the test seam.
- `send()` never throws - every path returns `EmailResult` (fail-open).

## Testing / mocking locally
- No key -> provider resolves to `none`/console-in-dev path; tests cover the contract, not Brevo.
- To test against the sandbox locally, still use mocks/fake transport from the provider contract.

## Official docs
https://developers.brevo.com/ (SMTP API v3 endpoint reference).
