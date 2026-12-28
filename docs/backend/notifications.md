# Notifications - Clean Architecture

The notification system is the one subsystem with real layering. Files verified 2026-11.

## Layers

| Layer | Path | Contents |
|---|---|---|
| Domain | `src/domain/` | entities, value-objects, ports, policies, events, rich-text |
| Application | `src/application/` | `use-cases/` (grouped: admin, mods, reports, social, tiers-roles + `factory.ts` -> `getUseCases()`), dto, event-bus, services |
| Infrastructure | `src/infrastructure/` | adapters, repositories, resilience (circuit breaker/retry/DLQ - `cockatiel`), templates (Handlebars), di, observability |

## Pipeline & channels - src/lib/notifications/

- `service.ts` (entry), `pipeline.ts`, `email-service.ts`, `emoji`/`handlers/`,
  `notification-router.ts` (channel routing: in-app DB + email + Telegram), dedupe windows,
  per-user preferences (`NotificationPreference`: quiet hours, per-type channel overrides).
- Telegram delivery: `src/lib/telegram-notifications.ts` (degrades to email-only when no
  bot token - fail-open; auth unaffected).
- Email uses the single provider contract `src/lib/email/index.ts`
  (Brevo -> Emitlo fallback -> console in dev; see `docs/services/brevo.md`, `emitlo.md`).

## Models

`Notification`, `NotificationPreference`, `NotificationTemplate` + `NotificationTemplateVersion`,
`NotificationBatch`, `NotificationJob`, `NotificationLog`. Types reference:
`docs/NOTIFICATION_TYPES.md`.

## Usage pattern

```ts
import { getUseCases } from '@/application/use-cases/factory'

const useCases = getUseCases()
await useCases.sendCommentReply.execute({ /* dto fields */ })
```
(from README, matches `src/application/use-cases/factory.ts`)

Routes must not call providers (Brevo/Emitlo/Telegram) directly - go through use-cases /
`src/lib/notifications/`.

## Templates

- Handlebars-based; admin CRUD + preview at `/admin/templates`
  (`src/app/api/admin/templates/**`, plus `/api/admin/scheduler` and scheduled-publish).
- Seeding: `bun run seed:templates` (`prisma/seed-notification-templates.ts`)
  and `bun run seed:email-templates` (`prisma/seed-email-templates.ts`).

## Operations

- Cron: `notification-cleanup`, `notification-drain`, `publish-digest`, `template-publish`
  (see [cron-jobs.md](./cron-jobs.md)); scheduler machinery: `src/lib/scheduler.ts`,
  `src/lib/template-lifecycle.ts`.
- Health dashboard: `src/app/admin/notifications/**` + `/api/admin/notifications-health`.
- Ops runbook: `docs/notifications-runbook.md`; CI gate: `.github/workflows/notifications.yml`
  (scoped jest + typecheck + biome on the touched notification files).

## User-facing surface

Polling hooks (`src/hooks/use-notification-polling.ts`), notification bell/dropdown components,
SSE endpoint `src/app/api/realtime/stream/route.ts` (single realtime source, see
`docs/frontend/data-fetching.md`).

## Admin send bounds (Batch 8)

`POST /api/admin/notifications/send` (manager+) validates with zod before
recipient lookup: title 1-500 and message 1-5000 chars after trimming,
known `NotificationType` (default `system_alert`), 1-3 known channels
(default `in_app`, de-duplicated), target `all|role|users`, canonical role,
and at most 500 explicit `userIds` (1-128 chars each, de-duplicated).
Invalid/malformed bodies return Arabic 422s and send/audit nothing.
`all`/`role` recipient counts are not capped by design; see
`docs/SECURITY.md` (Batch 8) for the compatibility notes.

## Broadcast fan-out (perf/batch2-broadcast)

`sendNotification` (`src/lib/notifications/service.ts`) processes
recipients in sequential chunks of `NOTIFICATION_FANOUT_CHUNK_SIZE`
(500): per chunk, two parallel reads (preferences column-narrowed to
`userId/emailEnabled/pushEnabled/typePreferences`, users), one dedup
`groupBy` when the type has a window, then one transaction with three
bulk writes (`notification.createManyAndReturn`, `notificationJob`/
`notificationLog` `createMany`). Query count is O(chunks), not
O(recipients x channels); max in-flight DB calls is 2, so a broadcast
cannot starve the `connection_limit=5` pool. Semantics preserved:
preference/telegram filtering, skipped-before-deduplicated precedence,
lazy once-per-call template load, honest created/skipped/queued/
deduplicated counts, drain re-checks. Failure rolls back the current
chunk only (no orphan notification without job/log); earlier chunks
stay committed and the error still propagates (route 500, no audit).
The route selects recipient `id` only. Residual: the route still
materializes the full recipient id list (ids only); streaming it would
need a cursor-paginated recipient API.
