# yt-dlp (Video Metadata)

## What it's used for
Fetching video metadata (title, duration, thumbnails...) for mod videos - not a hosted API:
a local binary spawned per request. YouTube/Vimeo URLs reuse oEmbed first
(`src/lib/oembed.ts`); yt-dlp covers the rest.

## Where it is used in the code
- `src/app/api/youtube/metadata/route.ts` - POST route using `child_process.spawn`
- Cache: `VideoMetadataCache` model (fresh 24h, TTL 7d, stale-while-revalidate via `after()`)
- Uploads UI consumes this when creators attach videos

## Env var NAMES
- `YT_DLP_PATH` (optional; default `yt-dlp` on PATH)

## Correct usage patterns
- Always consult the cache table before invoking the binary.
- Spawn as needed; kill timeouts; parse stdout defensively.
- Use `after()` from `next/server` to refresh stale entries without blocking the response.

## Pitfalls / limits / error handling
- YouTube may rate-limit or block server IPs - expect transient failures; the route returns
  an Arabic UX error via `fail()` envelope (never raw stderr).
- The binary must exist on the runtime host (Dockerfile/Caddy hosts need it installed
  manually - not in the default image).

## Testing / mocking locally
- Install yt-dlp (`pip install yt-dlp`) locally; point `YT_DLP_PATH`.
- For unit tests, stub the spawn/CACHE and test the envelope semantics.

## Official docs
https://github.com/yt-dlp/yt-dlp
