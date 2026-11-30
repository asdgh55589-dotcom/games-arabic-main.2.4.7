# Telegram Bot API

## What it's used for
Deep-link login (identity), account notifications, channel publishing of posts & images,
and scheduled social publishing (Social Hub).

## Where it is used in the code
- `src/lib/telegram/client.ts` - current `TelegramClient`; `src/lib/telegram-bot.ts` is a
  deprecated backward-compatible wrapper (prefer the client for new code)
- Notifications: `src/lib/telegram-notifications.ts`, routing via `src/lib/notifications/`
- Login: `src/app/api/auth/telegram/**`, `src/lib/telegram-verify.ts`,
  bridge `src/app/api/auth/telegram-bridge`
- Webhook: `src/lib/telegram-webhook-setup.ts` (registered at boot via `instrumentation.ts`,
  production only, fail-open); verification via `X-Telegram-Bot-Api-Secret-Token` (fail-closed)
- Channel posts: `src/lib/telegram-bot.ts` + Social Hub `src/app/admin/media/**`
  (`docs/SOCIAL-HUB.md`); display name server-only: `src/lib/telegram-widget.ts`

## Env var NAMES
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHANNEL_ID`
- `TELEGRAM_WEBHOOK_SECRET`
- `TELEGRAM_BOT_NAME` (server-only display)
- `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` (public; login button hidden when unset)
- `NEXT_PUBLIC_APP_URL` / `SITE_URL` - webhook registration target

## Correct usage patterns
- Send via `TelegramClient` with HTML parse mode; never put tokens in `NEXT_PUBLIC_*`.
- Webhook route validates the secret header before processing anything.
- Per-route rate limits exist (Phase 2 hardening) - reuse `rateLimit`.

## Pitfalls / limits / error handling
- Bot API: ~30 msgs/sec globally per bot; send sequentially, never thread-parallel bursts.
- Without a token, notification routing degrades to email-only (fail-open); auth is unaffected.
- `NEXT_PUBLIC_*` leaks are forbidden: the bot name never ships to the client bundle.

## Testing / mocking locally
- Without `TELEGRAM_BOT_TOKEN` everything code-paths degrade gracefully - tests rely on that.
- For webhook tests, craft signed posts with the secret header; mocks for `TelegramClient`
  return `{ ok: true }`-style envelopes as in fixtures.

## Official docs
https://core.telegram.org/bots/api
