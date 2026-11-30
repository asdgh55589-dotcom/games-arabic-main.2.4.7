# Cloudinary

## What it's used for
EXCLUSIVELY user avatars/banners. `src/lib/cloudinary.ts` states the canonical rule plainly:
mods (cover/banner/screenshots) -> FreeImage, NEVER Cloudinary; avatars/banners -> Cloudinary
module only. Also exposes admin usage stats + avatar quota checks.

## Where it is used in the code
- `src/lib/cloudinary.ts` - the adapter (upload/delete/verify/usage/sentinel contract)
- Upload orchestration: `src/app/api/storage/upload-image/route.ts` (picks provider by intent)
- Image-health accounting reads usage via `src/lib/image-health-check.ts`
  (`getHealthStatus()` field shapes stay byte-compatible)

## Env var NAMES
- `CLOUDINARY_ENABLED` (kill-switch, default "false" - fail-closed)
- `CLOUDINARY_CLOUD_NAME`
- `CLOUDINARY_API_KEY` (SERVER-ONLY)
- `CLOUDINARY_API_SECRET` (SERVER-ONLY)

## Correct usage patterns
- Exposed API (keep exact names - SA-1 codes target them):
  `uploadToCloudinary(buffer, { folder, transform?, publicId? })`,
  `deleteFromCloudinary(publicId)` (idempotent: 404 -> `{ ok: true }`),
  `verifyCloudinaryConfig()` (throws Arabic error when unset),
  `isCloudinaryEnabled()`, `getCloudinaryUsage()`, `checkAvatarQuota(userId, bytes)`,
  `resetCloudinaryCircuitBreaker()` (test seam).
- Failure handling: `getCloudinaryUsage()` returns `{ usage: -1, limit: -1, percentUsed: -1 }`
  on ANY failure (sentinel contract). UI must render the Arabic UNAVAILABLE label (see src/lib/cloudinary.ts) - never zeros, never negatives.
- Circuit breaker exists; reset via test seam in tests.

## Pitfalls / limits / error handling
- Enabled only when `CLOUDINARY_ENABLED === 'true'` AND all three config vars set
  (placeholder/empty values count as unconfigured).
- Quota acceptance tracked by the Phase-2 engine byte-counter - but avatar bytes via
  `recordUploadUsage` are a known follow-up gap (it accepts only `freeimage`/`ia` providers).
- Never import this module from mod-image paths.

## Testing / mocking locally
- Keep `CLOUDINARY_ENABLED` unset locally; unit tests rely on the fail-closed behavior and
  the `resetCloudinaryCircuitBreaker()` seam.
- Fixtures cover the -1 sentinel contract (`src/__tests__/`).

## Official docs
https://cloudinary.com/documentation
