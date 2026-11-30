# FreeImage.host (mod images)

## What it's used for
Image host for mod images - covers, banners, screenshots. Server relay keeps the API key
off the browser. Response URLs can be wrapped by the Cloudflare image-proxy worker
(`{ url, originalUrl, wrappedUrl }` contract).

## Where it is used in the code
- `src/lib/freeimage.ts` - server relay to `https://freeimage.host/api/1/upload`
  (chevereto-compatible binary `source` + key/action/format; tolerant multi-shape parser,
  unit-tested with fixtures, no network)
- Upload route: `src/app/api/storage/upload-image/route.ts`
- Related cleanup: `scripts/cleanup-orphan-images.ts`, image-health cron

## Env var NAMES
- `FREEIMAGE_API_KEY` (SERVER-ONLY - never `NEXT_PUBLIC_*`)

## Correct usage patterns
- Call the relay from server code only; the 60MB per-image cap is enforced server-side.
- Circuit breaker inside the module: opens after 5 failures in a 60s window for 60s.
- Return shape: `{ url, originalUrl, wrappedUrl }`; `wrappedUrl` goes to the image worker
  (`IMG_WORKER_DOMAIN`) or falls back to the original URL (zero-downtime rollout).
- Hosts `freeimage.host` (+ `iili.io`) are allowlisted in next.config.ts `remotePatterns`
  for `next/image`.

## Pitfalls / limits / error handling
- Response shapes vary by API version - keep the tolerant parser; don't assume one field path.
- Backend outages degrade gracefully (circuit opens; route returns error envelope).

## Testing / mocking locally
- Unit tests run the parser against fixtures (no network). Round-trip tests can mock fetch.
- For end-to-end locally, point the relay at the real host with a test key.

## Official docs
https://freeimage.host/page/api?lang=en
