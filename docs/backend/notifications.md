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

## Broadcast reliability (perf/batch2-broadcast-reliability)

Retry safety uses a broadcast idempotency key: body field
`idempotencyKey` or `Idempotency-Key` header on the send route (1-128
chars `[A-Za-z0-9_-]`, invalid/mismatched keys are 422, never silently
ignored), or `NotificationEvent.idempotencyKey` in the service. The
admin send page mints one key per exact payload, reuses it across a
failed attempt, and clears it on success. If the route caller supplies
no key, the route mints one server-side and returns it (`Idempotency-Key`
header + `data.idempotencyKey`, `data.idempotencyKeyGenerated: true`;
on a post-send 500, `error.details.idempotencyKey` with
`retryWithSameIdempotencyKey: true`): retrying with that key resumes
the same broadcast, while retrying without it mints a fresh key, i.e.
a genuinely new broadcast that duplicates committed chunks — there is
no safe way to tell that apart from a legitimate repeat of the same
content, and intentional identical repeats are never suppressed. The
minted key cannot help when the response itself is lost (timeout,
process death), so callers that retry blindly must supply their own
key up front. Direct service callers remain opt-in: no key there still
means random cuid ids and duplicate-on-retry. Route broadcasts are
therefore always keyed (deterministic ids + `data._broadcast` hashes,
one existence read per chunk).

No schema change: `Notification.id` is a String PK with a cuid default
and no other unique constraint, so keyed sends derive deterministic ids
`nb_<scope>_<hash(scope:userId:occurrence)>` where scope =
hash(actorId + key). Only hashes are stored (`data._broadcast`:
scope/payloadHash/rowHash), never the raw key. The payload hash binds
type/title/message/data/target/actor (recipient list excluded, so an
`all`/`role` retry after new signups resumes and reaches the new
users; channels are bound per row). Same key with different
content/channels is a 409 `IDEMPOTENCY_CONFLICT`: an upfront PK-range
probe catches content changes, and a whole-broadcast preflight scan
(all recipients' deterministic ids, exact-PK `findMany` in
500-batches, payload+row hash compared) catches channel changes
before any write — including a conflict sitting in a later chunk,
which previously surfaced only after earlier fresh chunks committed.
Each keyed chunk transaction also takes a per-chunk
`pg_advisory_xact_lock(hashtext('nb:<scope>'))` (backup.ts precedent)
and re-probes the scope payload hash inside the lock, so concurrent
same-key attempts with different content and disjoint recipients can
no longer both commit mixed under one scope: the second chunk to
enter sees the first's rows and 409s with no writes of its own. The
lock is per chunk, never held for the whole broadcast (pool is
`connection_limit=5`). Residual: a channel conflict on contested
recipients reached only in a later chunk can still leave the loser's
earlier fresh chunks committed before its 409 (same payload, so the
scope re-probe cannot distinguish it from a legitimate expansion;
only exact-id row hashes can, when that chunk is reached). Keyed
sends add preflight + existence + lock + re-probe per chunk
(N=10000: 182 queries keyed — which, since the route always keys
its sends, is the route's count — vs 101 for an unkeyed direct
service call, vs the 30003 pre-chunking baseline);
already-present recipients count as `alreadyDelivered` and
get no new notification/job/log rows, including under concurrent
same-key attempts (`skipDuplicates` + in-transaction hash verification
of skipped rows). `NotificationBatch`/`batchId` exist in the schema
but have no writer; they are not used here.

Poison isolation: recipients that do not exist count as explicit
`failed` entries (`recipient_not_found`, including explicit `userIds`
matching no user at the route), and a missing actor is dropped
(`actorDropped`, matching the schema's `onDelete: SetNull`) instead of
FK-failing every chunk. On the first constraint/data error during a
chunk write (FK race-delete, value-too-long, ...), one existence
recheck for that chunk (actor + recipients, failure path only, so
the happy-path counts above are unchanged) drops a since-deleted
actor (`actorDropped`) and reports since-deleted recipients as
explicit `recipient_not_found` failures, then retries the remainder
once — spread race-deletes therefore cost one extra query + one
retry transaction per affected chunk instead of bisecting every
chunk (each bisect node also pays the advisory lock + scope
re-probe when keyed). If nobody is missing, or the retry still
fails, the chunk bisects recursively as before so only the poison
rows fail (`failures: [{userId, reason}]`, list capped at 1000 with
`failuresTruncated`, `failed` count exact); valid rows commit with
their jobs/logs and are never silently skipped. Infrastructure errors (pool timeout,
connection, transaction timeout) still propagate after earlier chunks
commit — retry with the same key to resume. Counts always reconcile:
created + skipped + deduplicated + alreadyDelivered + failed =
recipients.
