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
therefore always keyed (deterministic ids + `data._broadcast` hashes;
per-chunk query cost below).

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
sends add preflight + existence + timeout settings + lock + re-probe
per chunk (N=10000: 202 queries keyed — which, since the route always
keys its sends, is the route's count — vs 121 for an unkeyed direct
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

Bounded database waiting: every chunk transaction first applies
transaction-local `lock_timeout=10s` and `statement_timeout=25s`
(`set_config(..., true)`, a separate statement before the advisory
lock so the bound is active before any waiting starts; the settings
die with the transaction and never leak into the pooled session).
Without this, an advisory-lock wait was effectively unbounded —
Prisma's 30s transaction timeout does not interrupt an in-flight
statement, the 30s socket timeout kills the connection instead of
rolling back cleanly, and five contending same-scope broadcasts could
pin the whole `connection_limit=5` pool until unrelated queries
failed with P2024. 10s frees a waiting chunk's connection before the
15s pool timeout; 25s aborts a stuck statement in the database before
the 30s Prisma/socket timeouts. On expiry (PostgreSQL 55P03 lock
timeout / 57014 statement timeout) the chunk rolls back atomically —
no partial notification/job/log rows from it, earlier chunks stay
committed — and the service throws `BroadcastDatabaseTimeoutError`;
the send route answers 503 `BROADCAST_DATABASE_TIMEOUT` with
`Retry-After: 10` and the idempotency key echoed, so the operator
retry (same key, same payload) resumes without duplicates. A timeout
is never classified as poison: no bisect, no per-recipient failure
entries. The bound also covers row/FK lock waits during the bulk
inserts of unkeyed direct service calls. It does not bound the
pre-send reads (preflight/existence/recipient selection), which rely
on the socket timeout and any role-level `statement_timeout`; a
role-level cancellation there also maps to the same 503.

### Idempotency lifecycle & residual risks

- **No key registry, no TTL.** There is no idempotency table and no
  expiry: a broadcast identity is exactly the set of deterministic
  `Notification` rows under its scope, and it lives as long as they
  do. The cleanup cron prunes `NotificationLog`/`NotificationJob`
  only, never `Notification` rows, so in practice the identity is
  indefinite — treat a key as single-broadcast forever and never
  recycle one for a different broadcast. The flip side: if a
  recipient deletes their notification (single/bulk delete), a later
  same-key retry recreates that row plus fresh job/log rows; and if
  every row of a scope is deleted, the payload binding is gone with
  them, so the same key with different content no longer 409s.
- **Identity is (actor, key).** The scope hashes `actorId` + key, so
  the same key under a different manager is a different broadcast and
  duplicates. A retry must come from the same account; if that actor
  was deleted between attempts the scope still derives from the id
  string and already-delivered rows are recognised (new rows are
  written actor-less, `actorDropped`).
- **What is / is not bound.** Content + requested channels are bound
  (409 on change); the recipient list is not — an expanded retry
  reaches new recipients, a shrunk one simply does not address the
  removed ones, and preference changes between attempts neither
  conflict nor re-deliver (delivered channels are filtered at write
  time, requested channels are what the row hash binds). Duplicate
  recipients keep occurrence-indexed ids, which assumes the retry
  list order matches the original for duplicated users (route
  recipients are unique, so this only affects direct service
  callers). `data._broadcast` hashes are visible to recipients via
  the notifications list API — hashes only, never the raw key.
- **Lost response.** Only a client-supplied key survives a lost
  response (timeout, process death, network drop): retry blindly
  with the same key + payload and the broadcast resumes. The admin
  send page holds its key in an in-memory ref only — same page,
  same payload, retry resumes; reload/navigation/new tab loses the
  key, mints a new one, and duplicates whatever already committed.
  Editing the payload mints a new key and success clears it, so an
  intentional identical re-send is a new broadcast. A server-minted
  key (unkeyed API callers, test-to-me) exists only in the response
  (`Idempotency-Key` header + `data.idempotencyKey`, or
  `error.details.idempotencyKey` on a post-send 500/409, including
  the audit-write-failure 500): if that response is lost the key is
  unrecoverable and a blind retry mints a fresh key and duplicates
  committed chunks. Auth/validation failures echo no key — nothing
  was sent, none is needed. Unkeyed direct service calls have no
  broadcast identity at all.
- **Later-chunk 409, mixed channels (concurrent only).** Sequential
  reuse is safe: the whole-broadcast preflight 409s before any
  write, even when the conflicting row sits in a later chunk. The
  residual needs two concurrent same-key attempts with the *same*
  payload but *different* channels whose contested recipients appear
  only in a later chunk: the per-chunk advisory lock + in-lock
  payload re-probe cannot tell the loser's disjoint fresh chunks
  from a legitimate recipient expansion (same payload hash; only
  exact-id row hashes differ, and those are compared when the
  contested chunk is reached). The loser can therefore commit its
  earlier fresh chunks with its own channel set, then 409 at the
  contested chunk. Result: one scope with mixed channel sets across
  recipient subsets — contested recipients keep the winner's
  channels, loser-only recipients keep the loser's, no recipient is
  duplicated, and the loser's committed chunks are **not** rolled
  back. So in this one case a 409 does not mean "nothing was
  written". Retrying the loser unchanged 409s again (preflight now
  sees the contested rows) and undoes nothing; remediation is to
  accept the mixed delivery or send a genuinely new broadcast under
  a new key to the intended subset. Concurrent different-*content*
  attempts do not have this hole: the in-lock scope re-probe 409s
  the second attempt with zero writes of its own.
- **Fake-DB tests vs real PostgreSQL.** The reliability/conflict
  suites run on stateful fakes: snapshot/staging transaction
  rollback, FK/unique enforcement, `skipDuplicates`, speculative-
  insert waits, and (conflict suite only — the reliability fake's
  `$executeRaw` is a no-op) a FIFO mutex standing in for
  `pg_advisory_xact_lock`. They prove the service logic against
  those modelled semantics; they do not prove real-PostgreSQL
  behaviour: `hashtext` is 32-bit, so unrelated scopes can collide
  on the lock key (false serialisation — a latency cost, not a
  correctness break); lock waits are now bounded transaction-locally
  (above), but their interaction with the `connection_limit=5` pool
  under Neon pooling is modelled, not measured (transaction-scoped
  locks/settings are pooler-safe, session ones would not be); Prisma's real error-code mapping for FK/unique/
  value-too-long (P2003/P2002/P2000) is assumed, not observed;
  `ON CONFLICT` speculative waits, `RETURNING` order, JSONB
  round-tripping of `data._broadcast`, and the PK-range scope probe
  under the database collation are all modelled, not exercised.
  Query counts (202 keyed / 121 unkeyed at N=10000, vs the 30003
  pre-chunking baseline) exclude the `$transaction` wrapper and
  count calls, not round-trip latency, pool contention, or the
  materialised recipient-id list; fake-DB elapsed times are shape
  only, not a database benchmark. A throwaway local-PostgreSQL run
  narrows this gap but still says nothing about Neon latency,
  pooler behaviour, or production data volume.
