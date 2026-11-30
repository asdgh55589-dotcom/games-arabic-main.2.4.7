# Cloudflare Image Proxy (Edge Cache Worker)

## What it's used for
Edge cache in front of FreeImage/image URLs to cut upstream latency and traffic. Runs as a
separate Cloudflare Worker (`workers/image-proxy`), deployed by the owner; the main app just
rewrites URLs when configured.

## Where it is used in the code
- Worker source (verified): `workers/image-proxy/src/index.js` (+ `workers/image-proxy/wrangler.toml`
  and local README)
- Rewriting: `src/lib/image-worker.ts` (uses `IMG_WORKER_DOMAIN`; unset -> app falls back to
  original image URLs - zero-downtime rollout). It is the SINGLE SOURCE of the pure URL logic
  (`decodeWrappedImagePath`, `isAllowedUpstreamHost`) - the worker imports it directly.
- Contract from upload routes: `{ url, originalUrl, wrappedUrl }` (see
  `src/app/api/storage/upload-image`)
- Deployment guide: `docs/WORKER-DEPLOY.md`

## Env var NAMES (app side; worker has its own in wrangler.toml)
- `IMG_WORKER_DOMAIN` (custom domain routed to the worker, e.g. `img.gamesarabic.com`;
  also allowlisted in next.config.ts `remotePatterns`)

## How it works (VERIFIED in workers/image-proxy/src/index.js)
- Only `GET`/`HEAD` are accepted (`405` otherwise).
- `GET https://<worker>/img/<base64url-of-upstream-url>`: bad path/URL -> 400; non-http(s) -> 400.
- Allowlist-only upstream hosts (`iili.io`, `freeimage.host` + optional `env.ALLOWED_UPSTREAM_HOSTS`)
  - anything else -> `403` (SSRF guard).
- Cache HIT from `caches.default` -> serve immediately with `X-Cache: HIT` (ETag passthrough).
- MISS -> fetch upstream with `AbortSignal.timeout(25s)`, non-ok -> 502, `content-type` must
  start with `image/` (else 502), `content-length` <= 70MB (`MAX_UPSTREAM_BYTES`; FreeImage cap
  is 64MB); serve with `Cache-Control: public, max-age=31536000, immutable`, `X-Cache: MISS`,
  `set-cookie` deleted; the edge write happens via `ctx.waitUntil(cache.put(response.clone()))`
  so the client never waits for the store.

## Pitfalls / limits / error handling
- Only allowlisted upstreams are cached - adding hosts means editing the worker allowlist + redeploying.
- Don't wrap dynamic/authenticated URLs; only cacheable public images.
- The app must keep functioning when the domain is unset (fallback = original URLs).

## Testing / mocking locally
- `wrangler dev` in `workers/image-proxy/` for the worker; app-side tests assert URL
  rewriting only (network-free).

## Official docs
https://developers.cloudflare.com/workers/ (cache API patterns in the worker README).
