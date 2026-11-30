# Upstash Redis

## What it's used for
Tiny-of rate limiting, IP-ban cache, token-version cache, auth/me + api response caches,
login/MFA defenses, Brevo daily-cap counter, idempotency keys. One REST client with `ga:`
namespacing and a bounded in-memory fallback.

## Where it is used in the code
- `src/lib/redis.ts` - single source: config, `redisKey()` (`ga:` prefix), TTL normalization
  (>=1s), atomic INCR+EXPIRE (Lua), circuit breaker (`src/lib/redis-circuit-breaker.ts`)
- Consumers: `src/lib/rate-limit.ts`, `src/lib/ip-ban-cache.ts` (Edge), `src/lib/token-version-cache.ts`,
  `src/lib/api-cache.ts`, `src/lib/idempotency.ts`, `src/lib/login-defense.ts`,
  `src/lib/mfa-defense.ts`, `src/lib/email/brevo.ts` (daily cap), realtime/notification caches

## Env var NAMES
- `UPSTASH_REDIS_REST_URL` (+ legacy fallback `REDIS_URL`)
- `UPSTASH_REDIS_REST_TOKEN` (+ legacy fallback `REDIS_TOKEN`)
- Unset -> in-memory fallback (bounded); feature parity is intentional fail-open.

## Correct usage patterns
- Always go through `src/lib/redis.ts` helpers (`redisIncr`, `redisKey`, strict/fail-open
  result helpers) - never create a second Redis client.
- Keys must pass through `redisKey()` for the `ga:` namespace.
- Edge contexts use the purpose-built caches (ip-ban/token-version) with 1s timeouts.

## Pitfalls / limits / error handling
- REST URL must be `https://` (insecure value -> client disabled + memory fallback).
- Fail-open semantics: normal paths degrade silently; security paths use the strict helpers
  (distinguish miss vs outage).
- Circuit breaker trips on repeated failures - do not retry at call sites.

## Testing / mocking locally
- Leave envs unset -> tests run on the in-memory fallback (deterministic).
- `src/__tests__/` mock `@/lib/redis` where strict behavior is asserted.

## Official docs
https://upstash.com/docs/redis/overview (REST API section).
