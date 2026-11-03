# Google Gemini (AI text tools)

## What it's used for
Server-side AI helpers for creator mod text: `mode: 'structure'` maps pasted raw mod text to
the structured form fields, `mode: 'polish'` improves arbitrary pasted text.

## Where it is used in the code
- `src/app/api/ai/structure/route.ts` - the ONLY route (POST `/api/ai/structure`)
- Prompt/response schemas: `src/lib/ai/pc-structure-prompt.ts`, `src/lib/ai/polish-prompt.ts`
- SDK: `@google/generative-ai` (`GoogleGenerativeAI`), server-only

## Env var NAMES
- `GEMINI_API_KEY` (unset -> the route is unavailable; guarded in the handler)

## Correct usage patterns
- Always gate on `requireCreatorStudio` guards + `rateLimitMiddleware` (per user) - the route
  sets this up; copies must too.
- Use structured-output (response schema) from the prompt modules - no free-form prompting.
- The key must never reach the client bundle (`serverExternalPackages` prevents accidental
  bundling of Gemini in most cases, but the real rule is: no client import).

## Pitfalls / limits / error handling
- Requests are rate-limited per user; failure returns a `fail()` envelope, not raw errors -
  preserve that for UX.
- Long pastes must respect the limits encoded in the prompt modules; don't bypass by
  raising limits silently.
- The model names live in the prompt modules (`PC_STRUCTURE_MODEL`, `POLISH_MODEL`) - change
  them there only (single source).

## Testing / mocking locally
- Tests mock `@google/generative-ai` (the client's model call) rather than hitting the API.
- Missing-key path is directly unit-testable (route returns unavailable).

## Official docs
https://ai.google.dev/docs
