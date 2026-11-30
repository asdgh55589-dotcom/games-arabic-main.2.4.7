# OTLP / OpenObserve (Logs + Metrics)

## What it's used for
Optional self-hosted telemetry landing zone. When `OTEL_EXPORTER_OTLP_ENDPOINT` is set,
logs + metrics exporters ship data every 60s (node runtime only). Unset -> local logging only.

## Where it is used in the code
- `src/lib/observability/otlp.ts` - `initOtlp()` / `shutdownOtlp()`; extra headers env parsing
- `instrumentation.ts` - initializes on boot (fail-open), SIGTERM/SIGINT graceful shutdown
- SDKs: `@opentelemetry/sdk-node`, `sdk-logs/`/`sdk-metrics` + otlp-http exporters
- Route tracking helper: `src/lib/observability/middleware.ts` (`trackRoute` used by proxy.ts)

## Env var NAMES
- `OTEL_EXPORTER_OTLP_ENDPOINT` (e.g. your OpenObserve `/api/default` ingest URI)
- `OTEL_EXPORTER_OTLP_HEADERS` (comma-separated `k=v`, e.g. `Authorization=Bearer <token>`)

## Correct usage patterns
- Init only on the node runtime (`NEXT_RUNTIME` check in instrumentation).
- Parse headers with the existing splitter; malformed pairs are ignored (don't crash on bad input).

## Pitfalls / limits / error handling
- Fail-open everywhere: exporters must never break the app (init guarded by try/catch).
- Edge runtime is unsupported (skip export there).
- Never send secret tokens in logs - only the header env carries auth.

## Testing / mocking locally
- Point locally at an OpenObserve docker instance or other OTLP-compatible endpoint.
- With the env unset, nothing initializes; tests cover the fail-open paths.

## Official docs
https://opentelemetry.io/docs/languages/js/exporters/ (OpenObserve: https://openobserve.ai/docs/)
