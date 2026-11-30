# Microsoft Clarity (Session Replay - consent-gated)

## What it's used for
Session replay/heatmaps. Script injection is deferred and consent-gated (never runs without stored consent).

## Where it is used in the code
- `src/components/clarity-script.tsx` - mounts in `src/app/layout.tsx`; injected only after
  first paint with the stored consent
- Consent: `src/lib/consent.ts` + `src/components/consent-banner.tsx`

## Env var NAMES
- `NEXT_PUBLIC_CLARITY_ID` (unset -> Clarity disabled entirely)

## Correct usage patterns
- Keep the script lazy/deferred (hardened per Phase 3: deferred Clarity).
- No server-side calls exist; it is a browser-only include.

## Pitfalls / limits / error handling
- GDPR/consent: loading without consent is a compliance bug - preserve the gate.
- Don't render the pixel manually; keep it inside ClarityScript.

## Testing / mocking locally
- Unset the id; script never renders. For consent tests, store consent then assert mount.

## Official docs
https://learn.microsoft.com/en-us/clarity/clarity-install-overview (docs for the tracking snippet).
