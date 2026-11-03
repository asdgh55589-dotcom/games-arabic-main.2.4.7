# Internet Archive (mod files, S3 gateway)

## What it's used for
Storage for mod files via IA's S3-compatible API. Item = `IA_IDENTIFIER`; uploads land in a
declared collection. Upload modes (per `src/lib/ia.ts` + `src/app/api/storage/ia/README.md`):
- QUERY-presigned PUT: PROVEN DEAD against live IA (403 InvalidAccessKeyId) - `signIaPut()`
  is DEPRECATED reference-only.
- Header-based SigV4 direct PUT: UNTESTED candidate (server signs an Authorization header
  set; browser echoes it on a raw PUT). Not yet staging-proven.
- Server relay: `POST /api/storage/ia/relay` (server-streamed SigV4 PUT) - the live candidate.

## Where it is used in the code
- `src/lib/ia.ts` - `getIaConfig()`, `isIaConfigured()`, `isIaEnabled()`, `getIaClient()`
  (AWS SDK `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`, official SigV4 only),
  `signIaPut()` (DEPRECATED - proven dead), `parseIaUrl`/`iaStorageKey` helpers
- `src/lib/ia-stream.ts` - relay streaming
- Routes: `src/app/api/storage/upload-file` (FAIL-CLOSED `COMING_SOON` 503 ALWAYS - even with
  `IA_ENABLED=true`; the R2-buffer flow is planned, not wired) and the adapter kept for
  future use: `src/app/api/storage/ia/sign` (always 501 `DEPRECATED` when enabled; 503
  `COMING_SOON` when disabled), `relay` (live candidate; 503 `COMING_SOON` when disabled),
  `complete`; local guide `src/app/api/storage/ia/README.md`
- Client state: `src/components/creator/mod-form/files.tsx`
  (`NEXT_PUBLIC_IA_ENABLED`, `NEXT_PUBLIC_IA_UPLOAD_MODE`)

## Env var NAMES
- `IA_ENABLED` (kill-switch, default "false" - fail-closed)
- `IA_ACCESS_KEY` / `IA_SECRET_KEY` (SERVER-ONLY, from archive.org S3 console)
- `IA_IDENTIFIER` (account's `ia######` item id - variable names are fixed per getIaConfig; do not rename)
- `IA_COLLECTION` (default "opensource") | `IA_S3_ENDPOINT` (default https://s3.us.archive.org) |
  `IA_S3_REGION` (default "us-east-1")
- `NEXT_PUBLIC_IA_ENABLED` / `NEXT_PUBLIC_IA_UPLOAD_MODE` (`direct` | `relay`, public mirrors)

## Correct usage patterns
- All IA routes fail closed unless `IA_ENABLED === 'true'` (placeholder detection included) -
  and the unified `upload-file` endpoint fails closed REGARDLESS (planned R2-buffer flow).
- Sign with the official SDK (SigV4) - no hand-rolled signatures; headers, not query params
  (query-presigned URLs are proven dead: 403 InvalidAccessKeyId - see the object-key design in
  `buildIaKey()` and the `signIaPut()` deprecation note in `src/lib/ia.ts`).
- Quota accounting counts IA bytes via `recordUploadUsage` (providers: `freeimage` | `ia`).

## Pitfalls / limits / error handling
- Staging-first rule: enable only after one real upload passes (`docs/ia-setup.md`,
  `docs/staging-checklist.md`); per `src/lib/ia.ts`, if both direct-header and relay fail in
  staging, the owner-approved fallback is the R2-buffer architecture.
- IA can be slow/rate-limited - the relay path keeps browsers out of CORS/retry loops.
- `IA_COMING_SOON_MESSAGE` guards the unconfigured UI state.

## Testing / mocking locally
- Keep `IA_ENABLED` off; `src/__tests__/` mock `getIaClient`/SDK commands. Staging drills use
  real keys in staging env only (`docs/ia-setup.md`).

## Official docs
https://archive.org/developers/ias3.html
