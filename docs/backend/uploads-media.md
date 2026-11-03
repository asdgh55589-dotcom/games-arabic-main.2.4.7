# Uploads & Media Storage

Three storage backends with a strict division of labor (verified in `src/lib/cloudinary.ts` header):
**mods images -> FreeImage; user avatars/banners -> Cloudinary; mod files -> Internet Archive.**

## Routes (src/app/api/storage/)

| Route | Backend | Notes |
|---|---|---|
| `upload-image` | FreeImage (mod images) / Cloudinary (avatars/banners) | Returns `{ url, originalUrl, wrappedUrl }`; `wrappedUrl` = image-worker URL (`IMG_WORKER_DOMAIN`) when configured |
| `upload-file` | FAIL-CLOSED (planned IA) | Currently returns 503 `COMING_SOON` - even when `IA_ENABLED=true` the flow is kept unreachable until the R2-buffer design is implemented; today mod files are external direct links (`ModFileLink`) only. See `src/app/api/storage/upload-file/route.ts` header |
| `upload-url` | metadata validation of external links | Used for external file links (`ModFileLink`) |
| `delete-image` | provider delete | Cloudinary delete is idempotent (`deleteFromCloudinary`) |
| `ia/**` | IA adapter (kept for the future) | `sign/relay/complete`: `sign` (query-presigned) is DEPRECATED and proven dead (403 InvalidAccessKeyId); `relay` (server-streamed SigV4 PUT) is the live candidate; see `src/app/api/storage/ia/README.md` |

## Provider modules (SERVER-ONLY)

- `src/lib/freeimage.ts` - server relay to `freeimage.host/api/1/upload`; tolerant response
  parser (fixtures-tested); circuit breaker: opens after 5 failures/60s for 60s. 60MB per
  image enforced server-side.
- `src/lib/cloudinary.ts` - ONLY avatars/banners. Fail-closed via `CLOUDINARY_ENABLED`
  (default false; must prove staging first). Quota engine for creator roles; non-creators get
  a 50MB lifetime cap (`CreatorStorage`). `getCloudinaryUsage()` returns -1 sentinels on any
  failure - UI must render the Arabic UNAVAILABLE label (see src/lib/cloudinary.ts), never zeros.
- `src/lib/ia.ts` + `src/lib/ia-stream.ts` - AWS SDK SigV4 against `s3.us.archive.org`;
  `IA_ENABLED` kill-switch (default false). NOTE: `/api/storage/upload-file` stays fail-closed
  (`COMING_SOON`) even with the switch on - the adapter routes (`ia/sign`, `ia/relay`,
  `ia/complete`) are kept for the future R2-buffer flow.

## Quota & accounting

`checkUploadQuota` + `recordUploadUsage` (Phase-2 engine; providers counted: `freeimage`, `ia`)
with `QuotaPolicy` / `QuotaOverride` / `UploadUsageDaily` / `CreatorStorage` models.
Avatar-byte persistence for Cloudinary is a known follow-up gap (see notes in `cloudinary.ts`).

## Health & housekeeping

- `image-health-check.ts` + cron `image-health` + `BrokenImage`/`ImageHealthLog`.
- `scripts/cleanup-orphan-images.ts`; Lighthouse-capable image pipeline (`sharp` is external in builds).

## Client side

Uppy (`@uppy/*`, optimized in bundle) inside creator mod form `src/components/creator/mod-form/files.tsx`;
crop via `react-easy-crop` (`src/components/crop-modal.tsx`); details drawer
`src/components/file-details-drawer.tsx`. Upload UI toggles IA availability via
`NEXT_PUBLIC_IA_ENABLED` / `NEXT_PUBLIC_IA_UPLOAD_MODE` (public mirrors of the server kill-switches).

## Edge fast-path

Cloudflare Worker `workers/image-proxy` caches image URLs at the edge (SSRF allowlist, 25s
timeout, <=70MB). Deploy/ops: `docs/WORKER-DEPLOY.md`; details:
`docs/services/cloudflare-image-proxy.md`.

## Rules

1. Never send provider keys to the client (server relays only).
2. Mod-code paths must NOT import the Cloudinary module and vice versa.
3. Changing upload flow -> update this file + the relevant `docs/services/*.md` in the same task.
