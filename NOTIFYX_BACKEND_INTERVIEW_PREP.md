# NotifyX (RelayX) — Backend Interview Preparation

> **Scope:** Backend only. Express API, authentication, API keys, PostgreSQL/Prisma, Redis, BullMQ, transactional outbox, worker, providers, failure recovery. Frontend and UI/UX are deliberately excluded.
>
> **How to read this document:** Every question is written for a 45–60 minute deep-dive technical interview. The "Interview-ready answer" is phrased in first person, as spoken English, so you can say it out loud. The "Codebase reference", "Deeper explanation", "Follow-up questions", and "Trade-offs" are there to let you defend the answer when the interviewer pushes.
>
> **Labels used throughout:**
> - **[Implemented]** — verified present in the source code.
> - **[Gap]** — missing, broken, unused, or inconsistent with documentation; do **not** claim it works in an interview.
> - **[Proposed]** — a design improvement I would make, not present in the codebase today.

---

## 0. Verified Ground Truth (Read This First)

An interviewer who has read your repository will catch any claim that is not in the code. These are the facts verified directly from `src/`, `prisma/schema.prisma`, and `prisma/migrations/`.

### 0.1 Process topology — **[Implemented]**

| Process | Entry point | Responsibility |
|---|---|---|
| API server | `src/server.js` → `src/app.js` | HTTP routes, auth, API-key auth, rate limiting, atomic `Notification` + `OutboxEvent` insert, read endpoints, `/health`, `/`, `/test-db` |
| Outbox relay | `src/relay.js` → `src/relays/outbox.relay.js` | Polls PostgreSQL `OutboxEvent`, claims with a lease, pushes deterministic BullMQ jobs, marks outbox events `PUBLISHED` |
| Notification worker | `src/worker.js` → `src/workers/notification.worker.js` | Consumes BullMQ `notification-queue`, guards idempotency, invokes provider, persists `Notification` status/outcome, handles terminal failure |

Three independently launched Node processes (`npm start`, `npm run relay`, `npm run worker`), sharing PostgreSQL and Redis. There is no in-process job runner in the API.

### 0.2 What the code actually does — quick reference

- **Write path:** `POST /api/notifications` → `apiKeyMiddleware` → `rateLimiterMiddleware` → `createNotificationController` → `createNotification()` in `src/services/notification.service.js` → `prisma.$transaction()` creates `Notification(PENDING)` **and** `OutboxEvent(PENDING)` together. Returns HTTP 201 with both records.
- **Relay cycle:** `startRelay()` schedules `relayCycle()` via `setTimeout` every `POLL_INTERVAL_MS = 3000`. Each cycle calls `reclaimStaleClaims()`, `fetchAvailableEventsRaw()` (`LIMIT 50`), then up to `MAX_EVENTS_PER_CYCLE = 10` sequential `claimEvent()` raw `UPDATE ... RETURNING *` calls, then publishes claimed events with `RELAY_PUBLICATION_CONCURRENCY = 3` via `runWithConcurrency()`.
- **Claim lease:** `LEASE_DURATION_MS = 10 * 60 * 1000`. `claimEvent()` requires `status = 'PENDING'` **and** `(claimed_at IS NULL OR claimed_at < now - 10 min)`. `reclaimStaleClaims()` resets `CLAIMED` rows older than the lease back to `PENDING`.
- **Queue:** BullMQ queue `'notification-queue'` (hardcoded in relay; env-configurable in worker with the same default). Job name `'process-notification'`, `jobId: outboxEventId`, `attempts: 3`, `backoff: { type: 'exponential', delay: 2000 }`.
- **Worker:** `new Worker(...)` with `concurrency` default `5` (`NOTIFICATION_WORKER_CONCURRENCY`) and `lockDuration` default `300000` ms (`NOTIFICATION_WORKER_LOCK_DURATION_MS`). Processor created by `createNotificationJobProcessor()` in `src/workers/notificationJobProcessor.js`.
- **Provider contract:** `src/providers/provider.contract.js` defines `DEFINITIVE_SUCCESS`, `DEFINITIVE_FAILURE`, `OUTCOME_UNKNOWN`. Only `emailProvider` has a real adapter (`resend`, plus a configurable in-memory mock); SMS, PUSH, WEBHOOK are 1-second placeholders.
- **Auth:** JWT access token (HS256 via `jsonwebtoken`, 15 min default, issuer `notifyx`, audience `notifyx-api`) + opaque 32-byte base64url refresh token stored as SHA-256 hash in `AuthSession`. Refresh rotation uses a conditional `updateMany` inside `prisma.$transaction`. Passwords hashed with Argon2id (`memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`). Single active session per user enforced by partial unique index `AuthSession_userId_active_unique WHERE "revokedAt" IS NULL`.
- **API keys:** `sk_live_` + 64 hex chars (32 random bytes). Only SHA-256 hex `keyHash` is stored for new keys; plaintext is returned once. `x-api-key` header → `apiKeyMiddleware` → `aPIKey.findUnique({ where: { keyHash }, include: { project: true } })`.

### 0.3 Documented vs. actually implemented — **[Gap]** (do not claim the doc version)

`docs/IMPLEMENTATION_SUMMARY_FINAL.md`, `docs/ADVERSARIAL_FINDINGS.md`, and `docs/CODE_REVIEW_FINDINGS.md` describe an older revision. Verify against source:

| Documented claim | Reality in current code |
|---|---|
| "Periodic `reclaimStaleClaims()` every 30 cycles (~90s)" | Called at the **start of every `relayCycle()`** (~3s), plus once in `startRelay()` — more frequent than documented (`src/relays/outbox.relay.js:131,243`). |
| "Worker looks up `OutboxEvent`, marks `OutboxEvent` PUBLISHED/FAILED, increments `attempts`/`error_message`/`delay_until`" | **Not implemented.** The worker only reads `Notification`, never `OutboxEvent`. `OutboxEvent` is marked `PUBLISHED` by the **relay**, never `FAILED`. `OutboxEvent.attempts`, `error_message`, `delay_until`, and `OutboxStatus.FAILED` are never written. `Notification.attempts` and `Notification.provider` are never written either. |
| "Worker poll interval 2s, batch size 10" | No worker polling; BullMQ push-based consumption. Defaults are concurrency 5, lockDuration 300000 ms. |
| "Exactly-once delivery" | **At-least-once delivery with best-effort provider-side idempotency.** BullMQ can redeliver; retries on ambiguous failures can reinvoke providers; only Resend receives `idempotencyKey`, and there is no outcome lookup for Resend. |
| "Unique constraint on `OutboxEvent.entity_id`" | Only `@@index([entity_id])` (non-unique), `@@index([status])`, `@@index([status, created_at])`. `delay_until` partial index exists in `0_init` SQL but **not** in `prisma/schema.prisma`. |
| "Direct endpoint `POST /notifications/send`" | Actual endpoint is `POST /api/notifications` with body `{ type, payload }` (`src/routes/notification.route.js`, `src/services/notification.service.js`). |

### 0.4 Known bugs, inconsistencies, and limitations — **[Gap]**

Be ready to acknowledge these honestly; an interviewer will respect accuracy far more than a bluff.

1. **`src/middlewares/validate.middleware.js:30`** — uses `error.errors` on Zod errors. Installed Zod v4 `ZodError` exposes `.issues`, not `.errors`; `error.errors` is `false`/undefined, so `.map` throws a `TypeError` (HTTP 500) on any validation failure instead of returning a 400.
2. **`src/controllers/notification.controller.js:49,61,68`** — throws `AppError` without importing it (`ReferenceError` → 500) for invalid `limit`, `status`, or `type` query params on `GET /api/notifications`.
3. **`src/controllers/apiKey.controller.js:29`** — calls `next()` after already sending HTTP 201 in `generateApiKey`. Harmless-looking stray call (Express skips the 4-arg error handler), but incorrect.
4. **`src/services/auth.service.js:28-59`** — `register()` checks email, hashes password, creates user, then creates session in separate non-transactional statements. Two concurrent registrations with the same email hit the `User.email` unique index (`P2002` → 500, not 409). Also `createAuthSession()` revokes active sessions and creates a new one in two separate statements — concurrent logins for the same user can collide with the partial unique index `AuthSession_userId_active_unique`.
5. **`src/relays/outbox.relay.js:24-44,200`** — `runWithConcurrency()` rethrows on failure inside `.catch`, and `Promise.race(executing)` rejects on the first failed task. That aborts scheduling of remaining tasks and prevents `Promise.allSettled(executing)` from running; other in-flight promises can produce unhandled rejections. `publishClaimedEvent()` (lines 109–125) is dead code — `relayCycle()` uses its own inline `processClaimedEvent()`.
6. **`src/config/redis.js`** — `ensureRedisConnected()` only checks `redisClient.isOpen`, not readiness. If Redis dies after connecting, it returns immediately and commands fail rather than triggering reconnect logic; no retry strategy is configured. No `quit()` on shutdown.
7. **`src/middlewares/rateLimit.middleware.js:18-26`** — `INCR` and `EXPIRE` are two separate round trips (not atomic as in `authRateLimit`'s Lua script). A crash between them can leave a counter key with no TTL. Rejected requests are counted, and the "daily" quota is a fixed 86400s window from the first request, not a calendar-day reset.
8. **Provider payload mismatch** — `createNotification()` validates SMS with `to` + `message` and PUSH with `deviceId` + `message`, but `smsProvider` requires `phoneNumber` + `message` and `pushProvider` requires `devicetoken` + `title` + `message` (`src/providers/*.provider.js`). Typical validated SMS/PUSH payloads will fail definitively at the provider.
9. **Resend outcome lookup not implemented** — `emailProvider.lookupOutcome()` returns `OUTCOME_UNKNOWN` for Resend (`src/providers/email.provider.js:236-246`).
10. **`PROCESSING` has no lease/reaper** — `processing_started_at` is explicitly commented as "not a worker lease" (`prisma/schema.prisma:88`). Recovery depends on BullMQ `lockDuration` (5 min) and conditional `markProcessing`.
11. **Test harness caveats** — `npm test` runs 141 tests: 139 pass, 2 skipped (Redis-dependent). `test/harness-verification.mjs` calls `harness.terminate(worker, 'worker')` with reversed arguments and calls a nonexistent `waitForExit`, so that particular harness script is broken.

### 0.5 Request-flow sequences

**End-to-end happy path — [Implemented]**

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant A as API (server.js/app.js)
    participant P as PostgreSQL
    participant R as Redis/BullMQ
    participant O as Outbox Relay
    participant W as Worker
    participant X as Provider (Resend / Mock)

    C->>A: POST /api/notifications (x-api-key, {type, payload})
    A->>P: aPIKey.findUnique(keyHash) include project
    A->>R: INCR minute + daily rate-limit keys
    A->>P: $transaction: INSERT Notification(PENDING) + OutboxEvent(PENDING)
    A-->>C: 201 { notification, outboxEvent }

    loop every 3000 ms
        O->>P: reclaimStaleClaims() + SELECT PENDING LIMIT 50
        O->>P: UPDATE ... WHERE status=PENDING AND lease expired RETURNING *
        O->>R: queue.add('process-notification', jobId=outboxEventId, attempts=3, exp backoff 2000)
        O->>P: UPDATE OutboxEvent SET status='PUBLISHED', published_at=NOW()
    end

    W->>R: consume job (concurrency 5, lockDuration 300000)
    W->>P: Notification.findUnique(entity_id)
    W->>P: updateMany PENDING -> PROCESSING (CAS)
    W->>X: provider.send({notification, requestIdentity: notification.id})
    X-->>W: DEFINITIVE_SUCCESS
    W->>P: persistProviderOutcome(DEFINITIVE_SUCCESS)
    W->>R: job.updateData({providerOutcome: DEFINITIVE_SUCCESS, ...})
    W->>P: UPDATE Notification SET status='SENT'
    W-->>R: job completed
```

**Failure & recovery boundaries — [Implemented]**

```text
API commit boundary:  Notification + OutboxEvent commit together (PostgreSQL ACID)
                      |  If this fails -> nothing exists, client gets error
                      v
Relay claim:          PENDING --claimEvent(lease)--> CLAIMED
                      |  Crash here -> CLAIMED for 10 min -> reclaimStaleClaims() -> PENDING
                      v
Relay publish:        queue.add(jobId = outboxEventId) --> PUBLISHED
                      |  Crash between add and PUBLISHED -> CLAIMED 10 min, then re-claim;
                      |  deterministic jobId prevents a second queue entry
                      v
Worker execution:     PENDING -> PROCESSING -> SENT | DELIVERY_UNKNOWN | FAILED
                      |  Crash mid-provider -> BullMQ lock expires (5 min) -> job redelivered
                      |  Provider result saved in job.data / DB before SENT persistence
```

---

## 1. Project Architecture and Overall Request Lifecycle

### Q1.1 — Walk me through the overall architecture of NotifyX. Why is it split into three processes?

**Interview-ready answer:**
"NotifyX is a notification delivery engine split into three independently deployed Node processes: an Express API, an outbox relay, and a BullMQ worker. The API owns authentication, API-key validation, rate limiting, and the write boundary — when a client posts a notification, I create the `Notification` row and an `OutboxEvent` row inside a single PostgreSQL transaction, so a request never talks to Redis or an external provider directly. The relay is a separate polling process that picks up `PENDING` outbox rows, atomically claims them with a lease, and pushes deterministic jobs into BullMQ. The worker consumes those jobs, calls the provider for the notification type, and writes the final status back to PostgreSQL. I split them so that accepting a notification is fast and independent of provider latency or provider outages, and so the durable database — not Redis — is the source of truth for what still needs to be sent."

**Codebase reference:**
- `src/server.js`, `src/app.js` — API bootstrap and middleware chain.
- `src/services/notification.service.js:91-156` — `createNotification()` transactional insert.
- `src/relay.js`, `src/relays/outbox.relay.js` — relay loop, `claimEvent()`, `pushJobToBullMQ()`.
- `src/worker.js`, `src/workers/notification.worker.js`, `src/workers/notificationJobProcessor.js` — job consumption.
- `prisma/schema.prisma` — `Notification`, `OutboxEvent`, `Project`, `APIKey`, `User`, `AuthSession`.

**Deeper explanation:**
The core problem with a notification API is the dual-write problem: if you insert a notification in PostgreSQL and then call `queue.add()` in Redis, there is no atomic transaction across those two systems. If the DB commit succeeds and Redis fails, the notification is silently lost; if Redis succeeds and the DB rolls back, you send a notification that was never recorded. The transactional outbox pattern turns the second write into a *local* write to an `OutboxEvent` table in the same PostgreSQL transaction. A separate relay then bridges PostgreSQL → Redis asynchronously, and the worker bridges Redis → external provider. Each hop is at-least-once, so idempotency has to be handled at the boundaries.

**Follow-up questions (with answers):**
- **Q: Why add BullMQ at all if the relay already polls PostgreSQL?**
  A: PostgreSQL polling is good for durability but bad for worker coordination, retries, backoff, concurrency limits, and visibility timeouts. BullMQ gives me a mature consumer with per-job `attempts`, exponential backoff, lock-based job ownership, and a `jobId` that deduplicates queue insertion. The relay's job is narrow: move committed outbox rows into a broker exactly once per outbox event.
- **Q: Why does the API return both `notification` and `outboxEvent`?**
  A: The service transaction returns `{ notification, outboxEvent }`, but `createNotificationController` sends only `result.notification` as `data` — the outbox event is internal and never exposed in the HTTP response. (Verified in `src/controllers/notification.controller.js:14-18` and `src/services/notification.service.js:126-155`.)
- **Q: Can the API and relay run on the same machine in development?**
  A: Yes — they are separate `node` processes using the same `DATABASE_URL` and `REDIS_URL`. There's no shared in-memory state between them, so scaling out horizontally works without code changes.

**Trade-offs:**
- **Chosen:** Three processes + transactional outbox + Redis queue. Durable write path, clean separation of concerns, independent scaling and failure domains.
- **Alternatives:** (1) Direct `queue.add()` in the API request — simpler, lower latency, but loses the atomicity guarantee and couples API availability to Redis. (2) Postgres-only polling workers using `FOR UPDATE SKIP LOCKED` — removes Redis from the critical path entirely, but you reimplement retry/backoff/locks. (3) CDC/Debezium tailing the WAL — very low latency and no polling, but much heavier infrastructure.
- **Limitations:** Three processes mean three things to deploy and monitor; end-to-end latency is at least one relay poll interval (3s) plus queue and provider time; Redis is still required for delivery even though the DB is the durable source of truth.

---

### Q1.2 — Trace a `POST /api/notifications` request from the first middleware to the final database state.

**Interview-ready answer:**
"Express first runs Helmet, CORS, Morgan, and `express.json()`. For `POST /api/notifications`, the route chain is `apiKeyMiddleware`, `rateLimiterMiddleware`, then `createNotificationController`. `apiKeyMiddleware` reads `x-api-key`, hashes it with SHA-256, looks up `aPIKey.findUnique` by `keyHash` including the project, checks that both the key and the project are `ACTIVE`, and attaches `req.project` and `req.apiKey`. The rate limiter uses `req.project.Id` to increment per-minute and per-daily Redis counters against `rateLimit` and `dailyQuota`. The controller passes `req.project` and `req.body` into `createNotification()`, which validates `type` against `NotificationType` and checks required payload fields per type, then opens a Prisma interactive transaction that inserts `Notification` with status `PENDING` and `OutboxEvent` with status `PENDING`, `entity_type: 'notification'`, `entity_id: notification.id`, and `event_type: notification_<TYPE>_send`. The API responds 201. Later, the relay and worker move that row to `SENT`, `FAILED`, or `DELIVERY_UNKNOWN`."

**Codebase reference:**
- `src/app.js:14-28`, `src/routes/index.js`, `src/routes/notification.route.js:12`.
- `src/middlewares/apiKey.middleware.js:9-47`, `src/middlewares/rateLimit.middleware.js:4-41`.
- `src/controllers/notification.controller.js:8-22`, `src/services/notification.service.js:91-156`.

**Deeper explanation:**
Notice the separation of authentication and authorization: the JWT `authenticate` middleware is used for dashboard-facing routes (`/api/auth/me`, `/api/projects`, `/api/projects/:projectId/apikeys`), while `apiKeyMiddleware` is used for the public send/read notification API. The API-key path resolves the key to a `Project` once and passes that object down, so the rate limiter and the service don't repeat the lookup. The `OutboxEvent.payload` is `{ ...payload, notificationId: notification.id }`, which gives the worker the notification ID even though the job data also carries `entity_id`.

**Follow-up questions (with answers):**
- **Q: What happens if the notification payload fails type validation?**
  A: `createNotification()` throws an `AppError` with status 400 and a specific code (`MISSING_NOTIFICATION_DATA`, `UNSUPPORTED_NOTIFICATION_TYPE`, `INVALID_EMAIL_NOTIFICATION_PAYLOAD`, etc.) *before* the transaction starts, so neither table is touched.
- **Q: Is there any idempotency key on `POST /api/notifications`?**
  A: No **[Gap]**. There is no client-supplied idempotency key and no unique constraint preventing two identical requests from creating two distinct `Notification` + `OutboxEvent` pairs. Duplicate *delivery* avoidance happens downstream via `notification.id` as the provider request identity, not via request deduplication at ingest.
- **Q: Why is `GET /api/notifications/:notificationId` not rate-limited?**
  A: Looking at `src/routes/notification.route.js:14`, it only uses `apiKeyMiddleware`, unlike the POST and list routes which also use `rateLimiterMiddleware`. That's a real gap: a valid key can read single notifications without hitting the project's rate/quota counters.

**Trade-offs:**
- **Chosen:** Validate inline in the service (not Zod) for notification payloads, with a single transactional insert.
- **Alternatives:** A shared Zod schema per notification type would give structured validation and cleaner errors; an idempotency-key header backed by a unique index would protect clients that retry on network timeouts.
- **Limitations:** No ingest idempotency, no payload size limit beyond Express's default `express.json()` limit (100kb), and no per-channel provider configuration — all projects share the same `EMAIL_PROVIDER`.

---

### Q1.3 — What are the two authentication surfaces in NotifyX, and how is ownership enforced?

**Interview-ready answer:**
"I have two distinct surfaces. The first is user-facing dashboard auth: `/api/auth/*`, `/api/projects`, and `/api/projects/:projectId/apikeys` use `authenticate` from `src/middlewares/auth.middleware.js`, which verifies a JWT access token and attaches `req.user = { userId, email }`. Every project and API-key controller combines the resource ID with `userId` in its query — for example `project.findFirst({ where: { Id: projectId, userId } })` or `project.update({ where: { Id: projectId, userId } })` — so ownership is enforced in the database query itself, returning 404 when it doesn't match rather than leaking whether another user's project exists. The second surface is machine-to-machine: `/api/notifications` uses `x-api-key` through `apiKeyMiddleware`, which resolves the key to its `Project` and checks that both key and project are `ACTIVE`."

**Codebase reference:**
- `src/middlewares/auth.middleware.js:8-33`, `src/services/token.service.js:54-63`.
- `src/routes/project.routes.js`, `src/routes/apiKey.routes.js`, `src/controllers/project.controller.js:75-100,122-131,161-197`.
- `src/controllers/apiKey.controller.js:16-24,41-48,89-96,155-162`.
- `src/middlewares/apiKey.middleware.js`.

**Deeper explanation:**
Putting ownership in the `WHERE` clause instead of doing a separate "find resource, then compare `userId`" check avoids a TOCTOU window and turns an authorization leak into a simple not-found. `deleteProjectController` does the ownership read inside a `$transaction`, then disables the project and revokes all its active API keys atomically. `generateApiKey` does a `findUnique` + explicit `project.userId !== userId` check and returns 404 on mismatch, which achieves the same non-leakage.

**Follow-up questions (with answers):**
- **Q: Why does `apiKeyMiddleware` return 403 for a missing/unknown key instead of 401?**
  A: Missing header returns 401 `'API key missing'`, while unknown or revoked keys return 403 `'Invalid API key'` / `'API key revoked'` (`src/middlewares/apiKey.middleware.js:14,28,31`). Strictly speaking 401 is more standard for invalid credentials; that's a minor semantic choice in the current code.
- **Q: Does a suspended user lose access?**
  A: `User.status` (`ACTIVE`/`SUSPENDED`) exists in `prisma/schema.prisma`, and `Project.status` and `APIKey.status` are checked in middleware, but **nothing checks `User.status` in `authenticate` or in `auth.service.js`** **[Gap]**. Suspending a user would not invalidate their existing JWT access token.
- **Q: If I disable a project, do in-flight jobs stop?**
  A: No. `deleteProjectController` sets `Project.status = DISABLED` and revokes active API keys, which stops *new* API requests at `apiKeyMiddleware`, but jobs already claimed by the worker continue to completion because the processor doesn't re-check project status.

**Trade-offs:**
- **Chosen:** Per-query ownership checks with 404 on mismatch; no centralized authorization layer.
- **Alternatives:** A reusable ACL/policy layer or row-level security in PostgreSQL would standardize enforcement as the surface grows.
- **Limitations:** Ownership logic is repeated across controllers, so a new endpoint can accidentally omit it; `User.status` is currently unenforced.

---

### Q1.4 — Why is the outbox relay a separate process rather than a timer inside the API?

**Interview-ready answer:**
"I wanted the API to be a stateless request handler whose only write is to PostgreSQL. A relay inside the API process would mean every API replica is also polling the outbox, and API autoscaling would directly change polling pressure on the database. Running `src/relay.js` as its own process lets me scale API replicas and relay replicas independently, restart or deploy the API without interrupting event publication, and give the relay its own crash-recovery semantics through the `CLAIMED` lease and `reclaimStaleClaims()`. It also keeps the consistency boundary clean: the API commits both rows, and from that point on the outbox row survives any API crash."

**Codebase reference:**
- `src/relay.js` — standalone process entry, SIGINT/SIGTERM handlers.
- `src/relays/outbox.relay.js:4-14,55-107,228-252` — constants, `reclaimStaleClaims()`, `claimEvent()`, `pushJobToBullMQ()`, `startRelay()`, `stopRelay()`.
- `package.json:7-12` — `start`, `relay`, `worker` scripts.

**Deeper explanation:**
Running multiple relay instances is safe by design in this code for two reasons: `claimEvent()` is a conditional `UPDATE ... RETURNING *` guarded by status and lease, so PostgreSQL row-level locking ensures only one relay gets a row; and `pushJobToBullMQ()` uses `jobId: outboxEventId`, so even if two relays did try to enqueue the same event, BullMQ's deterministic job ID deduplicates the insertion. That means the relay can be horizontally scaled without leader election.

**Follow-up questions (with answers):**
- **Q: What is the cost of polling every 3 seconds?**
  A: At 100 notifications/min (~1.67/s), you get roughly 5 new events per cycle, well below `MAX_EVENTS_PER_CYCLE = 10`. The cost is up to 3 seconds of extra latency and 20 cycles/min of `reclaimStaleClaims()` + `SELECT LIMIT 50` queries. For near-real-time use you'd use LISTEN/NOTIFY or CDC instead.
- **Q: How do you avoid a thundering herd when running multiple relays?**
  A: Honestly, there is no jitter or leader election — all relays wake on their own `setTimeout` schedules. The conditional claim keeps correctness intact, but at high replica counts you'd get wasted claim queries; adding randomized jitter and `FOR UPDATE SKIP LOCKED` batch claiming would be my **[Proposed]** improvement.

**Trade-offs:**
- **Chosen:** Independent polling relay process.
- **Alternatives:** In-process relay (fewer moving parts, worse isolation), PostgreSQL `LISTEN/NOTIFY` trigger (lower latency, loses durability if listener is down unless backed by outbox anyway), Debezium CDC (best throughput, operational complexity).
- **Limitations:** Minimum added latency of `POLL_INTERVAL_MS`; polling load grows with relay replica count.

---

## 2. Node.js, Express and Asynchronous Programming

### Q2.1 — Describe the Express middleware stack and how errors propagate.

**Interview-ready answer:**
"In `src/app.js` I register `helmet()`, `cors()`, `morgan('dev')`, and `express.json()` globally, then mount `routes` at `/api` — which itself mounts `/auth` and `/projects` — followed by `apiKeyRoutes` and `notificationRoutes` also at `/api`, and finally `errorHandler`. Controllers are `async` functions wrapped in `try/catch` that call `next(error)`, because Express 5 does forward rejected async promises to error middleware, but I made the propagation explicit. `AppError` carries HTTP status and a machine-readable code, and `errorHandler` in `src/middlewares/error.middleware.js` logs the stack and returns `{ success: false, message }` with `err.status || 500`. Zod validation is handled by the `validate(schema)` middleware factory."

**Codebase reference:**
- `src/app.js:14-30`, `src/middlewares/error.middleware.js`, `src/utils/appError.js`, `src/middlewares/validate.middleware.js`.
- `src/server.js:11-36` — `/health`, `/`, `/test-db` defined after `app` import.

**Deeper explanation:**
Express distinguishes normal middleware (arity ≤ 3) from error middleware (arity 4: `err, req, res, next`). Because `errorHandler` has four parameters, it only runs when `next(error)` is called or an async handler rejects. Express 5 introduced automatic forwarding of rejected promises from async handlers, so the explicit `try/catch` in every controller is defensive redundancy. One subtlety: `src/server.js` registers `/health` and `/test-db` *after* importing `app`, which works because they're normal routes added after the error middleware; Express continues walking the stack, and error middleware is skipped on normal requests.

**Follow-up questions (with answers):**
- **Q: Does `errorHandler` leak internal error messages?**
  A: Yes **[Gap]** — it returns `err.message` for any error, including raw Prisma errors or database messages, and only `console.error(err.stack)` for logging. In production you'd want to mask non-`AppError` messages behind a generic 500 while logging the details.
- **Q: What happens on a Zod validation error today?**
  A: `validate.middleware.js:30` calls `error.errors.map(...)`, but installed Zod v4 exposes `.issues`, not `.errors`. So validation failures crash into a `TypeError` → 500 instead of the intended 400 `VALIDATION_ERROR` **[Gap]**. Fix is one word: `error.issues`.
- **Q: Why does `generateApiKey` call `next()` after `res.json()`?**
  A: That's a stray line (`src/controllers/apiKey.controller.js:29`). Since `next()` with no argument skips 4-arg error middleware and there are no later normal middlewares, it doesn't break the response, but it's dead/incorrect code I should remove.

**Trade-offs:**
- **Chosen:** Thin controllers with `try/catch → next(error)` and a single global error handler.
- **Alternatives:** `express-async-errors` / Express 5 automatic rejection handling lets you drop the `try/catch`; a typed error hierarchy with `code` + `details` + correlation IDs improves client handling.
- **Limitations:** No centralized request ID, no error classification (retryable vs non-retryable), raw error messages exposed.

---

### Q2.2 — How do you implement graceful shutdown across the three processes?

**Interview-ready answer:**
"All three entry points register `SIGINT` and `SIGTERM` handlers with a `shuttingDown` guard so repeated signals don't start two shutdowns. `src/server.js` stops accepting new HTTP connections with `server.close()`, then disconnects Prisma and exits. `src/relay.js` calls `stopRelay()`, which sets `relayRunning = false`, clears the `setTimeout`, and closes the BullMQ `Queue` connection. `src/worker.js` calls `stopWorker()`, which calls `worker.close()` — BullMQ waits for active jobs to finish or the lock to expire before closing."

**Codebase reference:**
- `src/server.js:38-59`, `src/relay.js:4-19`, `src/worker.js:4-19`.
- `src/relays/outbox.relay.js:228-252` — `startRelay()`, `stopRelay()`.
- `src/workers/notification.worker.js:106-111` — `stopWorker()`.

**Deeper explanation:**
Graceful shutdown matters because the outbox has non-atomic steps. If the relay is killed hard while an event is `CLAIMED`, the lease + `reclaimStaleClaims()` recovers it after 10 minutes; a clean `stopRelay()` between cycles avoids creating new claims during deployment. For the worker, `worker.close()` is important because BullMQ holds a lock on active jobs; abandoning them cleanly lets another worker pick them up after `lockDuration` instead of leaving them stuck until the timeout.

**Follow-up questions (with answers):**
- **Q: Does `server.close()` wait for in-flight requests?**
  A: Yes, it stops accepting new connections and waits for existing HTTP requests to finish (in Node, keep-alive idle sockets can still delay it; `server.closeAllConnections()` would be the harder cutoff).
- **Q: What about the Redis client in `src/config/redis.js`?**
  A: There's no `redisClient.quit()` in any shutdown handler **[Gap]**, and the relay's `stopRelay()` only closes the BullMQ `Queue`, not the `AuthSession`/rate-limit `node-redis` client (which isn't used by the relay anyway). On process exit the OS closes sockets, but explicit cleanup would be cleaner.
- **Q: What if SIGKILL hits the worker mid-provider call?**
  A: The provider may already have accepted the notification. Recovery relies on the `job.data.providerOutcome` / `Notification.provider_outcome` state machine and provider-side idempotency — covered in detail in Section 8 and Section 15.

**Trade-offs:**
- **Chosen:** Simple signal handlers with a boolean guard and resource cleanup.
- **Alternatives:** A shutdown timeout that force-exits after N seconds, readiness probes that fail before draining, and connection draining for Prisma pools.
- **Limitations:** No readiness/liveness endpoints beyond static `/health`; no explicit timeout on `worker.close()`.

---

### Q2.3 — How do you bound concurrency inside the relay's publish step?

**Interview-ready answer:**
"In `src/relays/outbox.relay.js` I claim up to 10 events per 3-second cycle sequentially, then publish them with `runWithConcurrency(tasks, RELAY_PUBLICATION_CONCURRENCY)` where the concurrency is 3. `runWithConcurrency` keeps an `executing` array of in-flight promises; whenever it reaches the limit, it awaits `Promise.race(executing)` so at least one slot frees up before launching the next task. Each task pushes the BullMQ job and then updates the outbox row to `PUBLISHED`, and on failure resets the row to `PENDING` with `claimed_at: null` and rethrows."

**Codebase reference:**
- `src/relays/outbox.relay.js:6-7,24-44,159-201` — `MAX_EVENTS_PER_CYCLE`, `RELAY_PUBLICATION_CONCURRENCY`, `runWithConcurrency()`, `processClaimedEvent()`.
- `test/relay-concurrency.test.js:5-60` — unit test copied from the relay helper.

**Deeper explanation:**
The intent is to avoid opening unbounded concurrent Redis and PostgreSQL operations in one cycle, which is especially important because each `queue.add()` and `outboxEvent.update()` uses a connection. `MAX_EVENTS_PER_CYCLE = 10` with 3-second polling caps the relay at roughly 10 events per cycle (~200/min theoretical) and provides implicit backpressure if the worker is slower.

**Follow-up questions (with answers):**
- **Q: Is `runWithConcurrency` actually correct on failure?**
  A: **No, there's a real bug** **[Gap]**. The `.catch` block rethrows `error`, which makes the promise in `executing` rejected; `Promise.race(executing)` then rejects out of `runWithConcurrency` on the first failed task. That stops the loop from scheduling the remaining tasks, skips `Promise.allSettled(executing)`, and can leave other in-flight promises unhandled. The unit test `runWithConcurrency handles partial failures` passes only because it calls a *copy* of the helper (`test/relay-concurrency.test.js:4`), not the relay's exported code — and in that test the failures happen to be resolved by the race timing rather than properly collected.
- **Q: How would you fix it?**
  A: Use `Promise.race(executing.map(p => p.catch(() => {})))` to wait for a slot without throwing, or use a standard worker-pool of N async loops pulling from a task queue, and collect results with `Promise.allSettled` without rethrowing.
- **Q: Why claim sequentially instead of one batched UPDATE?**
  A: `claimEvent()` is a per-ID conditional `UPDATE ... RETURNING *` so each claim is independently atomic against competing relays. A batched `UPDATE ... WHERE id IN (...) LIMIT 10 RETURNING *` with `FOR UPDATE SKIP LOCKED` would reduce N round trips to one — that's a strong **[Proposed]** optimization for higher throughput.

**Trade-offs:**
- **Chosen:** Small bounded concurrency (3) with per-event error isolation logic.
- **Alternatives:** `p-limit`/BullMQ `Queue.addBulk` for batching, or `FOR UPDATE SKIP LOCKED` for single-round-trip claiming.
- **Limitations:** Claim path is N+1 queries; the concurrency helper breaks on failures.

---

## 3. Authentication, JWT and API Key Security

### Q3.1 — Explain the access token / refresh token design in NotifyX.

**Interview-ready answer:**
"I use a short-lived stateless JWT access token plus a long-lived opaque refresh token stored server-side. `signAccessToken()` in `src/services/token.service.js` signs `{ userId, email }` with `JWT_ACCESS_SECRET` — required to be at least 32 bytes — with `expiresIn` defaulting to 15 minutes, issuer `notifyx`, and audience `notifyx-api`. `verifyAccessToken()` checks the signature, issuer, audience, and expiry, returning `null` on any error. The refresh token is 32 random bytes encoded as base64url, never a JWT; I store only its SHA-256 hex digest in `AuthSession.refreshTokenHash` with `expiresAt` defaulting to 30 days, `userAgent`, `ipAddress`, and `revokedAt`. So a database leak doesn't expose usable refresh tokens, and logout or password change can revoke them."

**Codebase reference:**
- `src/services/token.service.js:5-111`, `src/services/auth.service.js:23-112`.
- `prisma/schema.prisma:16-42` — `User`, `AuthSession`.
- `prisma/migrations/20261219101521_add_single_active_session_index/migration.sql` — partial unique index.

**Deeper explanation:**
The split gives you stateless authentication on the hot path (no DB lookup per authenticated request) while retaining server-side revocation capability for the long-lived credential. Because `AuthSession` also enforces a single active session per user via a partial unique index on `userId WHERE revokedAt IS NULL`, logging in elsewhere invalidates the previous refresh token. Note that the *access* token is still valid for up to 15 minutes after logout or password change — there is no token denylist or token-version claim, which is the standard trade-off of stateless JWTs.

**Follow-up questions (with answers):**
- **Q: Why hash an opaque random token with SHA-256 instead of Argon2?**
  A: A 32-byte cryptographically random token has 256 bits of entropy, so it cannot be brute-forced or dictionary-attacked. A fast keyed/hash lookup like SHA-256 is appropriate and keeps refresh verification cheap; Argon2 is for low-entropy human passwords, where slowing down guessing matters.
- **Q: Why isn't the refresh token a JWT?**
  A: An opaque token avoids versioning/claim-bloat issues, can't carry sensitive claims, and requires a DB lookup — which I want anyway so revocation is immediate. The JWT is only needed for stateless access checks.
- **Q: What happens if `JWT_ACCESS_SECRET` is rotated?**
  A: All existing access tokens immediately fail verification (401), forcing re-authentication or refresh. There's no key-ID (`kid`) or grace-period verification of an old secret **[Gap]**.

**Trade-offs:**
- **Chosen:** Short-lived stateless JWT + DB-backed opaque refresh token with SHA-256 hashing.
- **Alternatives:** Fully stateful sessions (instant revocation, DB hit per request), rotating JWT refresh tokens with a denylist, or Redis-backed session store with TTL.
- **Limitations:** 15-minute revocation window for access tokens; single active session per user is a product decision that limits multi-device use.

---

### Q3.2 — How does refresh-token rotation work, and what happens when two refresh requests arrive concurrently?

**Interview-ready answer:**
"In `refresh()` in `src/services/auth.service.js`, I hash the incoming token, call `findValidSession()` to check the session exists, isn't revoked, and hasn't expired, and sign a new access token. Then I run a Prisma interactive transaction whose first statement is a conditional `authSession.updateMany({ where: { refreshTokenHash, revokedAt: null, expiresAt: { gte: new Date() } }, data: { revokedAt: new Date() } })`. I require `updated.count === 1`; if it's 0, the token was already used or expired, so I throw `INVALID_REFRESH_TOKEN`. Only then do I create a replacement `AuthSession` with a fresh opaque token, copying the original `userAgent` and `ipAddress`. Because that conditional update and the insert are in one transaction, concurrent refresh requests with the same token serialize on the PostgreSQL row lock: the first commits and revokes the old session, and the second re-evaluates the `WHERE` clause after waiting, sees `revokedAt` is no longer null, updates 0 rows, and gets 401. Reuse of a rotated token is therefore detected and the legitimate session isn't silently replaced."

**Codebase reference:**
- `src/services/auth.service.js:119-176` — `refresh()`.
- `src/services/token.service.js:100-111` — `findValidSession()`.
- `src/routes/auth.routes.js:108` — `authRateLimit('refresh')`.
- `prisma/schema.prisma:28-42`.

**Deeper explanation:**
The key primitive here is a *compare-and-swap via conditional `UPDATE` with a row-count check* inside a transaction, not a read-then-write. PostgreSQL's `READ COMMITTED` isolation (Prisma's default) re-checks the `WHERE` predicate after acquiring the row lock on a concurrent update — this is called **EvalPlanQual** — so the second transaction cannot revoke a row that the first already revoked. If the transaction fails after revoking but before creating the new session, PostgreSQL rolls back the revocation, so the client's old token still works and they can retry. The trade-off is that a very brief network glitch after the server commits but before the client stores the new token can leave the client with a revoked token; robust clients need to handle that by re-authenticating or sharing the refresh result.

**Follow-up questions (with answers):**
- **Q: Why check `findValidSession()` outside the transaction at all?**
  A: It's used to get `session.user`, `session.userAgent`, and `session.ipAddress` for the replacement session, and to fail fast on obviously invalid tokens. The authoritative atomic check is the `updateMany` count inside the transaction.
- **Q: Could you detect token theft (reuse of a revoked refresh token) and revoke the whole session family?**
  A: Currently no — a reused token simply gets 401 and the active replacement session stays alive. Detecting replay would require keeping revoked token hashes or a `familyId` on `AuthSession`; that's a **[Proposed]** security hardening measure.
- **Q: What about two *different* refresh tokens for the same user refreshing concurrently?**
  A: Under the single-active-session rule there is only one non-revoked session per user, so the partial unique index `AuthSession_userId_active_unique` prevents two active sessions. Both refreshing *the same* active token is the case handled by the conditional update.

**Trade-offs:**
- **Chosen:** Rotation with transaction + conditional update; single active session.
- **Alternatives:** Reuse without rotation (simpler, longer credential exposure window), refresh-token families with replay detection, Redis atomic `GETDEL` for rotation.
- **Limitations:** No replay/family revocation; clients must tolerate the commit-vs-response failure window; no `jti` on access tokens.

---

### Q3.3 — How are API keys generated, stored, and validated?

**Interview-ready answer:**
"I generate a 32-byte random value with `crypto.randomBytes(32).toString('hex')`, prefix it with `sk_live_`, and compute `SHA-256(prefixedApiKey)` as hex via `hashApiKey()` in `src/services/apikey.service.js`. The database stores only `keyHash` — the `key` column was made nullable in migration `20261219152541_apikey_schema_consistency` and new keys leave it null — and the plaintext key is returned once on creation or rotation with a message telling the user it won't be shown again. On every notification request, `apiKeyMiddleware` reads `x-api-key`, hashes it the same way, calls `prisma.aPIKey.findUnique({ where: { keyHash }, include: { project: true } })`, and checks `apiKeyRecord.status === 'ACTIVE'`, that the project exists, and that `project.status === 'ACTIVE'`, before attaching `req.project` and `req.apiKey`."

**Codebase reference:**
- `src/services/apikey.service.js:5-25,37-89` — `hashApiKey()`, `createApiKey()`, `rotateApiKey()`.
- `src/middlewares/apiKey.middleware.js:4-47` — `apiKeyMiddleware()`.
- `src/controllers/apiKey.controller.js:35-81` — `listApiKeysController()` computes `keyPrefix` from the legacy `key` column, falling back to `'sk_live_...'`.
- `prisma/schema.prisma:60-71`, `scripts/backfill-apikey-hash.js`.

**Deeper explanation:**
Hashing with SHA-256 is appropriate here for the same reason as refresh tokens: the key has 256 bits of randomness, so there's nothing to brute-force, and you want a fast deterministic lookup by hash with a unique index (`APIKey_keyHash_key`). Storing plaintext is avoidable, and the legacy `key` column is being phased out (backfilled by `scripts/backfill-apikey-hash.js`). Using a *deterministic* hash rather than a salted one is essential — you need to look up by hash on every request, and the raw token is the salt-equivalent entropy.

**Follow-up questions (with answers):**
- **Q: Does storing only the hash mean you can't show key prefixes in the dashboard?**
  A: Correct **[Gap]**. `listApiKeysController` still selects the legacy `key` column to build `keyPrefix: key.key.substring(0, 8)...`; for all newly created keys `key` is null so every new key displays as `'sk_live_...'`. If you want prefixes for new keys, you must store a separate non-secret `prefix` column.
- **Q: Is there caching on API-key lookup?**
  A: No. Every `/api/notifications` request does a PostgreSQL `findUnique` on `APIKey` plus an included `Project`. That's a clean revocation story (revoking takes effect immediately) but a scaling bottleneck at high RPS.
- **Q: What if the `x-api-key` header is sent twice?**
  A: Node/Express can provide an array for repeated headers; `crypto.createHash().update(apiKey)` would throw a `TypeError`, caught by the middleware's `try/catch` → `next(error)` → 500. Adding a `typeof apiKey === 'string'` check would be a cheap fix **[Gap]**.
- **Q: Why return 403 instead of 401 for an invalid key?**
  A: That's the current implementation; 401 is the more conventional status for missing/invalid authentication credentials.

**Trade-offs:**
- **Chosen:** SHA-256 of high-entropy key, unique `keyHash` index, DB lookup per request.
- **Alternatives:** HMAC with a server-side pepper (protects against offline rainbow-table style matching if the DB leaks, at the cost of key-rotation complexity), Redis cache of hash→project with explicit invalidation on revoke, or mTLS / short-lived scoped tokens.
- **Limitations:** No caching, no key expiration, no scopes/permissions, no last-used timestamp, no limit on active keys per project.

---

### Q3.4 — How do API key revocation, rotation, and project disabling work together?

**Interview-ready answer:**
"Revocation is an idempotent status flip: `revokeApiKeyController` verifies project ownership, finds the key scoped to that project, and returns success immediately if it's already `REVOKED`; otherwise it sets `status = 'REVOKED'`. Rotation in `rotateApiKey()` uses a Prisma transaction with `maxWait: 5000` and `timeout: 10000`: it does a conditional `updateMany` requiring `Id`, `projectId`, and `status: 'ACTIVE'`, checks `count`, throws `API_KEY_NOT_FOUND` or `KEY_NOT_ACTIVE` with a follow-up lookup for a precise error, then creates a new `ACTIVE` key and returns its plaintext once. Both operations take effect immediately on the next request because `apiKeyMiddleware` checks `status` from the database with no cache. Disabling a project in `deleteProjectController` wraps the ownership check, `Project.status = 'DISABLED'`, and `aPIKey.updateMany({ status: 'REVOKED' })` in a single transaction, and is idempotent if the project is already disabled."

**Codebase reference:**
- `src/services/apikey.service.js:37-89`, `src/controllers/apiKey.controller.js:83-186`.
- `src/controllers/project.controller.js:147-220`, `src/middlewares/apiKey.middleware.js:30-39`.

**Deeper explanation:**
The conditional `updateMany` + `count === 1` pattern makes rotation safe against two concurrent rotation requests on the same key: only one can transition `ACTIVE → REVOKED`, so you can't end up with two rotation results from one old key. Project disable uses a transaction so you never have a `DISABLED` project with a live key, and it preserves all notification history instead of cascading deletes (foreign keys are `ON DELETE RESTRICT`).

**Follow-up questions (with answers):**
- **Q: Can a project have multiple active API keys?**
  A: Yes. There is no unique partial index restricting active keys per project. Rotation revokes the *specified* key and adds one replacement, so rotating one key doesn't affect other active keys in that project.
- **Q: What happens to a job that is already queued when you rotate the key or disable the project?**
  A: Nothing — the worker loads `Notification` by `entity_id` and never checks API key or project status, so already-accepted notifications still deliver. That's usually desirable (accepted work shouldn't vanish), but worth stating explicitly.
- **Q: What happens if rotation creates the new key but the HTTP response is lost?**
  A: The old key is already revoked and the new key exists in the DB only as `keyHash`; the user can never recover the plaintext and must generate another key. That's an inherent consequence of showing the plaintext once.

**Trade-offs:**
- **Chosen:** Immediate DB-backed revocation, atomic rotation, conservative project disable (preserve history).
- **Alternatives:** Grace period / overlapping keys during rotation for zero-downtime key rollover, key scopes (send-only vs admin), caching key lookups with pub/sub invalidation.
- **Limitations:** No overlap/expiry window on rotation, no audit log of who generated or revoked a key, no per-key quotas.

---

### Q3.5 — How are passwords stored, and what happens when a user changes their password?

**Interview-ready answer:**
"Passwords are hashed with Argon2id via `argon2` in `src/services/password.service.js` using `memoryCost: 19456` KiB, `timeCost: 2`, `parallelism: 1`, and `hashLength: 32`, which is roughly OWASP's baseline for memory-hard password hashing. `verifyPassword()` catches hash-format errors and returns false, so a malformed stored hash never causes a 500 on login. On `POST /api/auth/change-password`, `changePassword()` in `auth.service.js` verifies the current password, hashes the new one, updates `User.passwordHash`, and calls `revokeAllUserSessions(userId)` to force re-login across all sessions."

**Codebase reference:**
- `src/services/password.service.js:12-55`, `src/services/auth.service.js:219-238`, `src/services/token.service.js:130-135`.
- `src/controllers/auth.controller.js:104-116`.

**Deeper explanation:**
Argon2id combines data-independent memory access (resistant to side-channel attacks) with data-dependent passes (resistant to GPU/ASIC time-memory trade-offs), so it's a stronger default than bcrypt for a modern service. The `needsRehash()` helper exists for upgrading parameters over time, though it isn't currently called on login **[Gap]**. Revoking all sessions on password change limits the window in which an attacker with a stolen refresh token can stay in the account, even though access tokens remain valid until their 15-minute expiry.

**Follow-up questions (with answers):**
- **Q: Are the password-update and session-revocation steps atomic?**
  A: No **[Gap]** — `prisma.user.update()` and `revokeAllUserSessions()` are separate statements. If the second fails, the password changed but old refresh sessions remain valid. Wrapping both in `$transaction` would fix it.
- **Q: Does registration protect against duplicate emails under concurrency?**
  A: Partially **[Gap]** — `register()` checks `findUnique({ where: { email } })` first, then creates the user. Two simultaneous registrations can both pass the check and one hits `User.email` unique constraint → Prisma `P2002` → 500 instead of 409. Also normalizing email with `trim().toLowerCase()` happens in the service, so case variants collapse correctly.
- **Q: Why is `User.passwordHash` nullable?**
  A: To preserve existing records when the auth migration `20261219000000_add_authentication` was added; `login()` explicitly rejects users with no `passwordHash`.

**Trade-offs:**
- **Chosen:** Argon2id with moderate memory cost, single active session, revoke-all on password change.
- **Alternatives:** OWASP's higher 64 MiB / 3-pass profile for stronger security at higher CPU cost, password breach checks (HIBP), MFA, and gradual parameter upgrades via `needsRehash`.
- **Limitations:** No MFA, no email verification, no account lockout beyond rate limiting, no rehash-on-login.

---

## 4. PostgreSQL, Prisma, Indexing and Transactions

### Q4.1 — Walk through the Prisma schema and the indexes you chose. What would you add?

**Interview-ready answer:**
"I have six models: `User`, `AuthSession`, `Project`, `APIKey`, `Notification`, and `OutboxEvent`. `User` has a unique `email`; `Project` has `userId` indexed for listing a user's projects; `APIKey` has unique `key` (legacy nullable) and unique `keyHash`, plus `projectId` indexed; `AuthSession` has indexes on `userId`, `refreshTokenHash`, `expiresAt`, and a partial unique index on `userId WHERE revokedAt IS NULL` to enforce a single active session. `Notification` has `projectId` indexed and a `Json` payload, `status`, `provider_outcome`, `provider_request_key`, and `processing_started_at`. `OutboxEvent` has indexes on `status`, `(status, created_at)`, and `entity_id`, which supports the relay's `SELECT ... WHERE status='PENDING' ORDER BY created_at ASC LIMIT 50` query."

**Codebase reference:**
- `prisma/schema.prisma:16-155`, `prisma/migrations/0_init/migration.sql`, `prisma/migrations/20261219000000_add_authentication/migration.sql`, `prisma/migrations/20261219101521_add_single_active_session_index/migration.sql`.
- `src/relays/outbox.relay.js:73-93` — queries that drive the index choices.
- `src/services/notification.service.js:46-89` — cursor pagination query.

**Deeper explanation:**
The relay's fetch query filters `status = 'PENDING'` and orders by `created_at ASC`, so the composite `(status, created_at)` index lets PostgreSQL return the oldest 50 pending rows directly without a sort. `@@index([entity_id])` supports correlating an outbox event back to its notification during debugging or reconciliation. For the list endpoint, `orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]` with `cursor: { id: cursor }` relies on a tie-breaker so equal `createdAt` timestamps still give a deterministic keyset order. The partial unique index on `AuthSession` is a nice use of PostgreSQL's conditional indexes: it enforces business logic (one non-revoked session per user) in the database, not just application code.

**Follow-up questions (with answers):**
- **Q: What indexes are missing?**
  A: Several **[Gap]**: (1) `Notification` has only `@@index([projectId])`, but `listNotifications` filters by `projectId, status, type` and orders by `(createdAt DESC, id DESC)` — a composite `(projectId, createdAt DESC, id DESC)` or `(projectId, status, type, createdAt DESC, id DESC)` would help. (2) There is no index to find stale `PROCESSING` notifications for reconciliation. (3) `OutboxEvent` has a partial index on `delay_until WHERE delay_until IS NOT NULL` in `0_init/migration.sql` that **doesn't exist in `schema.prisma`** — Prisma's migration diff would drop it on the next migrate, and the code never uses `delay_until` anyway. (4) `OutboxEvent.claimed_at` isn't indexed for `reclaimStaleClaims()`.
- **Q: Why are some columns capitalized (`Id`) and others lowercase (`id`)?**
  A: Historical schema evolution: `User.id` is `@map("Id")` while `Project`, `APIKey` use `Id`, and `Notification`/`OutboxEvent` use `id`. It's an inconsistency I'd normalize in a future migration, not a deliberate design.
- **Q: Are there foreign keys on `OutboxEvent`?**
  A: No. `entity_id` is a generic string paired with `entity_type`, so it can reference any aggregate without a FK. The trade-off is that the database cannot enforce referential integrity or cascade-delete outbox events.

**Trade-offs:**
- **Chosen:** Minimal indexes matching current query patterns; generic outbox table.
- **Alternatives:** A partial index `ON "OutboxEvent"(created_at) WHERE status = 'PENDING'` is smaller and faster than indexing all statuses; dedicated `notification_id` FK column would give referential integrity but reduce outbox generality.
- **Limitations:** Index drift between migration SQL and `schema.prisma`; no composite index for the main read path.

---

### Q4.2 — How do you guarantee that a `Notification` row is never created without its `OutboxEvent`?

**Interview-ready answer:**
"I use a Prisma interactive transaction in `createNotification()` — `tx.$transaction(async (txClient) => { ... })`. The first statement inserts `Notification` with status `PENDING`; the second inserts `OutboxEvent` with `entity_type: 'notification'`, `entity_id: notification.id`, `event_type: notification_${type}_send`, `payload: { ...payload, notificationId: notification.id }`, and status `PENDING`. Because both inserts are in the same PostgreSQL transaction, they either both commit or both roll back — if the process crashes before commit, neither row exists and the client gets an error, so there's no way for a notification to be persisted but never queued for delivery."

**Codebase reference:**
- `src/services/notification.service.js:126-153` — `createNotification()`.
- `src/controllers/notification.controller.js:8-22` — returns `result.notification`.
- `prisma/schema.prisma:73-110` — `Notification` and `OutboxEvent`.

**Deeper explanation:**
This is the heart of the transactional outbox pattern: the business write and the "intent to publish" write share a single ACID transaction against one database, so the consistency boundary is a local transaction rather than a distributed one. Prisma's interactive `$transaction` sends `BEGIN`, both `INSERT`s, then `COMMIT` (or `ROLLBACK` on any thrown error) over a single connection from the pool. The relay never sees the `OutboxEvent` until commit, because uncommitted rows are invisible under PostgreSQL's `READ COMMITTED` isolation.

**Follow-up questions (with answers):**
- **Q: Does Prisma's default transaction timeout matter here?**
  A: Interactive transactions default to 5s acquisition (`maxWait`) and 5s execution (`timeout`) in Prisma; two simple inserts are fast, but under pool contention you can get `Transaction API error: Unable to start a transaction in the given time`. That exact error appeared in the 100/min benchmark (`docs/benchmark/100-notification-per-minute.md`) — 2 of 300 requests failed with 500 and the root cause is still unconfirmed. I'd call that an open issue, not claim it's solved **[Gap]**.
- **Q: Could you use `$transaction([...])` batch instead of interactive?**
  A: Yes, but I need `notification.id` to build the `OutboxEvent` (`entity_id` and `payload.notificationId`). I could pre-generate the UUID with `crypto.randomUUID()` and use a batch transaction, which reduces a round trip; the interactive form is simpler to read.
- **Q: What if the client times out but the transaction committed?**
  A: The notification and outbox event exist and will be delivered, even though the client saw a network error. Since there's no ingest idempotency key, a client retry would create a *second* notification. Adding a client idempotency key with a unique constraint is the standard **[Proposed]** fix.

**Trade-offs:**
- **Chosen:** Interactive transaction with two inserts; outbox row as durable publish intent.
- **Alternatives:** Single-table design (notification row doubles as outbox, using a `published_at` column), or CDC/WAL tailing instead of a separate relay.
- **Limitations:** Extra row and write per notification; no client dedup; interactive transaction needs pool headroom.

---

### Q4.3 — Why do you use raw SQL for claiming outbox events instead of Prisma's query API?

**Interview-ready answer:**
"I need a single atomic statement that conditionally transitions an event from `PENDING` to `CLAIMED`, sets `claimed_at`, includes the lease-expiry condition, and returns the updated row so the relay knows what to publish. `claimEvent()` in `src/relays/outbox.relay.js` uses `prisma.$queryRaw` with an `UPDATE "OutboxEvent" SET "status" = 'CLAIMED', "claimed_at" = NOW() WHERE "id" = ${outboxEventId} AND "status"::text = 'PENDING' AND ("claimed_at" IS NULL OR "claimed_at" < ${staleBefore}) RETURNING *`. Two competing relays executing that statement can't both get a row back: PostgreSQL locks the row, the second waits, and after the first commits it re-checks `status = 'PENDING'` and finds no match, returning zero rows. Prisma's `updateMany` can do conditional updates but doesn't return the updated rows, so doing `updateMany` followed by `findUnique` would reintroduce a TOCTOU gap."

**Codebase reference:**
- `src/relays/outbox.relay.js:55-93` — `reclaimStaleClaims()`, `fetchAvailableEventsRaw()`, `claimEvent()`.
- `src/relays/outbox.relay.js:140-152` — sequential claim loop with `if (!claimed) continue`.

**Deeper explanation:**
The critical property is **conditional update with a returned row** — a compare-and-swap. Notice the `"status"::text = 'PENDING'` cast: the original code compared the enum column directly to a string literal and needed the cast for raw SQL parameter typing. `${outboxEventId}` and `${staleBefore}` in `$queryRaw` template literals are safely parameterized by Prisma (it's `$queryRawUnsafe` that interpolates strings). The `reclaimStaleClaims()` statement is a broad conditional `updateMany` resetting `CLAIMED` rows whose `claimed_at < now - 10 min` back to `PENDING`, called at the start of every cycle.

**Follow-up questions (with answers):**
- **Q: Is `fetchAvailableEventsRaw()` safe against SQL injection?**
  A: Yes — it has no interpolated values at all (`SELECT * FROM "OutboxEvent" WHERE "status"::text = 'PENDING' ORDER BY "created_at" ASC LIMIT 50`). `claimEvent()` uses Prisma's tagged `$queryRaw`, which binds `${outboxEventId}` and `${staleBefore}` as parameters, not string concatenation. Older docs flagged a SQL-injection concern from a previous `$queryRawUnsafe` version; that's not the current code.
- **Q: What isolation level does this rely on?**
  A: Default `READ COMMITTED`. Under `READ COMMITTED`, an `UPDATE` that blocks on a row lock re-evaluates its `WHERE` clause against the newly committed row version (EvalPlanQual), which is exactly what makes concurrent claims safe. It wouldn't need `SERIALIZABLE` and doesn't suffer serialization failures.
- **Q: Why cast `status::text` instead of comparing to an enum value?**
  A: In raw SQL against Prisma, comparing a Postgres enum to an untyped JS string can fail with "operator does not exist: OutboxStatus = text" unless cast; casting to text avoids that. The downside is you lose compile-time checking against the enum values.

**Trade-offs:**
- **Chosen:** Per-event conditional `UPDATE ... RETURNING *` via `$queryRaw`.
- **Alternatives:** `SELECT ... FOR UPDATE SKIP LOCKED LIMIT N` to claim a batch in one query (much better at high throughput, and natively distributes work across relays), or advisory locks.
- **Limitations:** N sequential claim queries per cycle (up to 10), so claim time scales linearly with batch size; no built-in fairness beyond `created_at ASC`.

---

### Q4.4 — Where do you rely on database constraints versus application checks?

**Interview-ready answer:**
"I use both layers. PostgreSQL enforces uniqueness on `User.email`, `APIKey.keyHash`, and the partial unique `AuthSession_userId_active_unique`, plus foreign keys from `Project.userId`, `APIKey.projectId`, and `Notification.projectId` with `ON DELETE RESTRICT` (and `CASCADE` for `AuthSession.userId`). Application code does the semantic checks: `apiKeyMiddleware` checks `ACTIVE` status on key and project, `findValidSession` checks `revokedAt` and `expiresAt`, `markProcessing` does a conditional `updateMany` on `status = PENDING`, and `claimEvent` does the conditional outbox claim. The rule I follow is: uniqueness and referential integrity belong in the database; state-machine transitions use conditional updates that check the current status."

**Codebase reference:**
- `prisma/schema.prisma`, `prisma/migrations/0_init/migration.sql`, `prisma/migrations/20261219101521_add_single_active_session_index/migration.sql`.
- `src/services/token.service.js:74-93`, `src/services/auth.service.js:135-166`, `src/workers/notificationJobProcessor.js:15-30`, `src/relays/outbox.relay.js:82-93`.

**Deeper explanation:**
App-level checks alone are insufficient under concurrency because two transactions can both read the same "valid" state before either writes. A conditional `UPDATE ... WHERE status = 'expected'` plus checking `count === 1` closes that race, and a unique index closes the "two rows that should never coexist" race. Where the code currently falls short is translating constraint violations into HTTP statuses — `register()` doesn't catch `P2002` to return 409, and `createAuthSession()` doesn't handle a partial-unique-index collision on concurrent logins.

**Follow-up questions (with answers):**
- **Q: What happens if you try to delete a `User` or `Project`?**
  A: `Project.userId`, `APIKey.projectId`, and `Notification.projectId` are `ON DELETE RESTRICT`, so deleting a user with projects or a project with notifications/keys will be rejected by the database. That's intentional for audit/history preservation; `deleteProjectController` disables rather than deletes for the same reason.
- **Q: Is there a constraint preventing duplicate notifications?**
  A: No. `Notification.id` is a generated UUID, `OutboxEvent.entity_id` is only indexed (not unique), and there's no request idempotency key. Duplicate *requests* create duplicate notifications; duplicate *processing* of one notification is guarded by status checks and deterministic job IDs.

**Trade-offs:**
- **Chosen:** DB constraints for identity/uniqueness/FKs, conditional updates for state transitions, app checks for business rules.
- **Alternatives:** Database triggers or check constraints for state-machine transitions, optimistic concurrency with a `version` column.
- **Limitations:** Unhandled `P2002` → 500 in registration; no uniqueness on `(projectId, idempotencyKey)`.

---

### Q4.5 — What database-related inconsistencies or dead fields exist in the current code?

**Interview-ready answer:**
"A few things I'd flag honestly. `Notification.attempts`, `Notification.provider`, and `Notification.lastError` — except `lastError` is written by `persistTerminalNotificationState` — plus `OutboxEvent.attempts`, `OutboxEvent.error_message`, `OutboxEvent.delay_until`, and `OutboxStatus.FAILED` are never updated by the current runtime; retries live in BullMQ job options instead. `processing_started_at` is explicitly commented as not being a worker lease. The `delay_until` partial index in `0_init/migration.sql` isn't in `schema.prisma`, so it's schema drift. And `src/config/db.js` exports an unused second `PrismaClient`, which would create an extra connection pool if ever imported — everything actually imports `src/config/prisma.client.js`."

**Codebase reference:**
- `prisma/schema.prisma:73-110,128-155`, `prisma/migrations/0_init/migration.sql`.
- `src/workers/notificationJobProcessor.js`, `src/workers/terminalNotificationState.js`, `src/relays/outbox.relay.js`.
- `src/config/db.js` (unused), `src/config/prisma.client.js` (used everywhere).

**Deeper explanation:**
Dead columns matter in interviews because they show the difference between a schema designed for a feature and a feature actually implemented. Retry state today is split: BullMQ tracks `attemptsMade` and `opts.attempts` in Redis, `job.data.providerOutcome` tracks provider knowledge in Redis, and `Notification.provider_outcome` + status track durable state in Postgres. `OutboxEvent` is effectively a write-only "published" ledger: once `status = PUBLISHED`, the worker never reads or updates it again.

**Follow-up questions (with answers):**
- **Q: Why is `processing_started_at` not a lease?**
  A: Because nothing reaps it — there's no expiry check against `processing_started_at` in the worker or relay. Worker recovery relies on BullMQ's `lockDuration` (5 min) instead. Calling it a lease would be inaccurate.
- **Q: Should you remove those columns?**
  A: Not necessarily immediately — dropping columns is a migration and you might want to start populating `attempts`/`lastError`/`error_message` for observability. But I should either wire them up or explicitly mark them reserved so a reviewer isn't misled.

**Trade-offs:**
- **Chosen:** Keep schema columns; rely on BullMQ for retry counters.
- **Alternatives:** Mirror `attemptsMade` into `Notification.attempts` on each attempt, and use `OutboxEvent.delay_until`/`FAILED` for relay-side backoff instead of relying solely on BullMQ.
- **Limitations:** If Redis is flushed, retry history and `job.data.providerOutcome` are gone while PostgreSQL has no counter to fall back on.

---

## 5. Redis and Caching / Connection Management

### Q5.1 — NotifyX uses two different Redis client libraries. Why, and what are the risks?

**Interview-ready answer:**
"For the API's rate limiting I use the `redis` (`node-redis` v5) client in `src/config/redis.js`, wrapped by `ensureRedisConnected()` with IPv4 forced, a 2-second socket connect timeout, and a 3-second promise race. For BullMQ in the relay and worker I pass `connection: { url: process.env.REDIS_URL }`, and BullMQ internally uses `ioredis` because it needs blocking commands and Lua scripts for its queue semantics. So there are two client stacks sharing the same Redis instance: `node-redis` for simple `INCR`/`EXPIRE`/`EVAL` in the API, and `ioredis` managed by BullMQ for the queue."

**Codebase reference:**
- `src/config/redis.js:1-35`, `src/middlewares/authRateLimit.middleware.js:2`, `src/middlewares/rateLimit.middleware.js:1`.
- `src/relays/outbox.relay.js:46-53`, `src/workers/notification.worker.js:49-53`, `package.json:19,25,30`.

**Deeper explanation:**
BullMQ requires `ioredis` because it uses blocking pops (`BRPOPLPUSH`/`BLMOVE`) and durable job scripts; you can't hand it a `node-redis` client. That's a legitimate reason to have both, not accidental duplication. The risk is operational: two independent connection pools, two different reconnect/error behaviors, and two sets of timeouts to tune. Also note `dns.setDefaultResultOrder('ipv4first')` and `socket.family: 4` were added to avoid IPv6 allowlist issues with the hosted Redis URL, but BullMQ's `ioredis` connection doesn't get those explicit IPv4 options — it only gets `REDIS_URL`.

**Follow-up questions (with answers):**
- **Q: What does `ensureRedisConnected()` do when multiple requests arrive before Redis connects?**
  A: It memoizes the `connect()` promise in `connectPromise`, so concurrent callers share one connection attempt instead of calling `connect()` multiple times; if connect rejects it clears `connectPromise` so the next request can retry. It also races the connect promise against a 3-second timeout, though the underlying `connect()` isn't aborted when that race loses.
- **Q: Is IPv4 forcing applied consistently?**
  A: No **[Gap]** — `dns.setDefaultResultOrder('ipv4first')` is process-global in `src/config/redis.js`, so if the API imports that module it affects DNS in that process. The relay and worker don't import `src/config/redis.js` at all, so their BullMQ connections rely on default DNS resolution.
- **Q: Why not use Redis for caching API keys or notifications?**
  A: I deliberately didn't add a cache **[Implemented: no cache]**. With no cache, revoking a key or updating a notification status is immediately visible and there's no cache-invalidation race. Caching API keys would reduce DB load at high RPS, but I'd need short TTLs or explicit pub/sub invalidation on revoke/rotate/project-disable.

**Trade-offs:**
- **Chosen:** `node-redis` for API rate limiting, `ioredis` via BullMQ for queues, PostgreSQL as the only durable cache/source of truth.
- **Alternatives:** Standardize on `ioredis` for both to reduce dependencies, or use Redis Cluster with BullMQ for horizontal scale.
- **Limitations:** Two clients, no explicit reconnect strategy on `node-redis`, no quit on shutdown.

---

### Q5.2 — How are Redis rate-limit counters kept atomic, and what fails when Redis is unavailable?

**Interview-ready answer:**
"I have two rate limiters with different guarantees. `authRateLimit()` in `src/middlewares/authRateLimit.middleware.js` uses a Lua script on Redis: `INCR key`, and if the count is 1, `EXPIRE key windowSeconds`, returning the count. Because Lua executes atomically on the Redis single thread, I can't get a counter with no TTL or lose an increment under concurrency. Login increments both an IP-hashed key and an email-hashed key; register and refresh use IP only, with hashes of IP and lowercased email so raw PII isn't in Redis keys. If Redis fails, development mode falls back to an in-memory `Map` and fails open, while production returns 503 fail-closed. The project `rateLimiterMiddleware` is different: it does separate `INCR` and `EXPIRE` calls for `${projectId}:minute` and `${projectId}:daily`, checking against `Project.rateLimit` and `Project.dailyQuota`, and passes errors to `next(error)`."

**Codebase reference:**
- `src/middlewares/authRateLimit.middleware.js:6-75,82-208` — limits, `hashForKey()`, `incrementWithExpiry()`, `incrementWithExpiryMemory()`, dev/prod fallback.
- `src/middlewares/rateLimit.middleware.js:4-41`, `src/middlewares/apiKey.middleware.js:40-41`, `prisma/schema.prisma:44-58`.

**Deeper explanation:**
Fixed-window counters are simple and memory-bounded by TTL: the first request in a window sets the expiry, and every request increments until the window resets. The trade-off is the boundary burst problem — a client can send `limit` requests at the end of one window and `limit` at the start of the next. Sliding-window or token-bucket algorithms avoid that at the cost of more complex Lua scripts or sorted sets. Hashing IP/email with the first 16 hex chars of SHA-256 gives deterministic bucketing while avoiding raw PII in key names; 64 bits is plenty to avoid accidental collisions at this scale.

**Follow-up questions (with answers):**
- **Q: What's wrong with `INCR` + `EXPIRE` as two separate commands in `rateLimit.middleware.js`?**
  A: If the process crashes or the connection drops after `INCR` returns 1 but before `EXPIRE` executes, the key stays in Redis forever with no TTL — that project could be permanently rate-limited. It's also two network round trips per key, so 4 per notification request. Using the same Lua script as `authRateLimit` fixes both **[Gap]**.
- **Q: Does the rate limiter count failed requests?**
  A: Yes — increments happen before the controller runs, so 429s, validation errors, and 500s all consume quota. That's intentional for abuse protection, but for a billing/quota product you'd usually count only accepted requests.
- **Q: What happens if `NODE_ENV` isn't set in production?**
  A: `IS_DEVELOPMENT = process.env.NODE_ENV !== 'production'` — if you forget to set `NODE_ENV=production`, auth rate limiting fails *open* with a per-process in-memory map instead of returning 503. That's a dangerous deployment footgun **[Gap]**.
- **Q: Can projects customize `rateLimit` and `dailyQuota`?**
  A: The fields exist with defaults 1000/min and 10000/day, but no endpoint writes them — `createProjectController` uses Prisma defaults and `updateProjectController` only allows `name`. So today every project has the same limits **[Gap]**.

**Trade-offs:**
- **Chosen:** Lua atomic fixed-window for auth, simple INCR for project quotas, fail-closed in production for auth.
- **Alternatives:** Token bucket (allows controlled bursts, smoother), sliding window log (accurate, expensive), `rate-limiter-flexible` library.
- **Limitations:** Non-atomic project counters, in-memory fallback ignores Redis outages' distributed nature, no distributed 429 headers (`Retry-After`, `X-RateLimit-Remaining`), no custom per-project limits via API.

---

### Q5.3 — What happens if Redis goes down after a notification has already been persisted?

**Interview-ready answer:**
"The notification and its `OutboxEvent` are already committed in PostgreSQL, so nothing is lost. The API's `rateLimiterMiddleware` will fail with an error on new requests — it passes Redis errors to `next(error)` → 500 — so ingestion is degraded while Redis is down, but committed rows remain `PENDING` in the outbox. The relay's `pushJobToBullMQ()` will fail on `queue.add()`, and its catch block resets that event from `CLAIMED` back to `PENDING` with `claimed_at: null`, so on the next 3-second cycle it tries again. As soon as Redis comes back, `reclaimStaleClaims()` and the normal `PENDING` fetch pick up the backlog and publish jobs. For already-queued jobs, a Redis outage loses in-memory data only if Redis wasn't configured with persistence; BullMQ jobs live in Redis, so a Redis restart without AOF/RDB persistence can lose jobs that were enqueued but not yet processed, while the outbox rows stay `PUBLISHED` in PostgreSQL — that's a real gap I'd address with a reconciliation loop that checks `PUBLISHED` events against job existence or notification terminal state."

**Codebase reference:**
- `src/services/notification.service.js:126-153`, `src/relays/outbox.relay.js:159-201`, `src/middlewares/rateLimit.middleware.js:9-40`, `src/config/redis.js:21-34`.

**Deeper explanation:**
This scenario illustrates why the outbox is valuable but not a complete panacea. The outbox guarantees *durability of intent* in PostgreSQL, and it covers the API→relay hop. It does **not** guarantee durability of the Redis queue itself unless Redis persistence (AOF) is configured and tested. If Redis loses data, `OutboxEvent.status = PUBLISHED` is a lie — there's no code that re-publishes `PUBLISHED` events whose notification never reached a terminal status. A reconciliation sweep (`Notification` in `PENDING`/`PROCESSING` with an old `createdAt`, or `PUBLISHED` outbox events with no terminal notification) is the standard **[Proposed]** fix.

**Follow-up questions (with answers):**
- **Q: If `node-redis` is down but connected (`isOpen === true`), does `ensureRedisConnected()` detect it?**
  A: No **[Gap]** — `src/config/redis.js:22` checks only `isOpen`. Commands will throw `ClientClosedError`/socket errors on each request instead of reconnecting proactively; `node-redis` has its own reconnect loop by default, but no retry strategy is configured here.
- **Q: Does the relay back off when Redis is persistently down?**
  A: Not really — every 3 seconds it fetches up to 50 events, claims up to 10, tries `queue.add()`, fails, resets each to `PENDING`, and logs. There's no circuit breaker or increasing backoff, so a long Redis outage creates recurring load on Postgres and Redis reconnect attempts.
- **Q: Is Redis persistence configured anywhere in this repo?**
  A: No. Redis configuration lives outside the codebase (`REDIS_URL`), so durability across Redis restarts depends entirely on the deployed Redis instance's AOF/RDB settings.

**Trade-offs:**
- **Chosen:** Outbox rows remain `PENDING` on relay publish failure; no reconciliation job.
- **Alternatives:** Skip Redis entirely and let workers poll PostgreSQL with `SKIP LOCKED` (stronger durability, less throughput tooling), enable AOF + add a reconciliation sweep, or make `PUBLISHED` mean "notification reached terminal state" and update it from the worker.
- **Limitations:** Redis is a hard dependency for delivery and rate limiting; `PUBLISHED` is enqueue-success, not delivery-success.

---

## 6. BullMQ, Queues and Background Processing

### Q6.1 — How is the BullMQ queue configured, and why is `jobId` set to the outbox event ID?

**Interview-ready answer:**
"In `pushJobToBullMQ()` (`src/relays/outbox.relay.js:95-107`), the relay adds a job named `'process-notification'` to queue `'notification-queue'` with data `{ outboxEventId, entity_type, entity_id, event_type, payload }`, `jobId: outboxEventId`, `attempts: 3`, and `backoff: { type: 'exponential', delay: 2000 }`. Setting `jobId` to the deterministic outbox event UUID means BullMQ deduplicates insertion: if two relays ever publish the same outbox event — or a crashed relay re-claims it after lease expiry and calls `queue.add()` again — BullMQ sees the existing job ID and does not create a second job. That gives me an idempotent publish operation on top of the atomic PostgreSQL claim."

**Codebase reference:**
- `src/relays/outbox.relay.js:8-10,95-107,159-182`.
- `src/workers/notification.worker.js:10-13,46-53` — worker queue name from `NOTIFICATION_QUEUE_NAME` default `'notification-queue'`, `MAX_ATTEMPTS = 3`, `BACKOFF_DELAY_MS = 2000` exported but not applied in worker.
- `test/relay-duplicate-publication.test.js` — verifies deterministic job ID deduplication (skipped unless `NOTIFYX_REDIS_TEST_URL` is set).

**Deeper explanation:**
BullMQ stores jobs in Redis keyed by job ID; `Queue.add()` with an ID that already exists returns the existing job without overwriting its data. This is an **idempotent producer** pattern. Combined with the outbox's atomic claim, the publish path has two independent guards against duplicate enqueueing. One nuance: `removeOnComplete` is not set, so completed jobs remain in Redis (with default retention) and their IDs remain occupied — which actually helps prevent re-adding, but means you must configure cleanup so Redis doesn't grow unbounded.

**Follow-up questions (with answers):**
- **Q: What if the relay wants to re-publish a job that already completed?**
  A: With the same `jobId` and the completed job still in Redis, `queue.add()` returns the old job and does *not* create a new one. For a true replay feature you'd need `job.remove()` first or a new deterministic ID that includes an attempt/generation number.
- **Q: Are relay and worker queue names guaranteed to match?**
  A: Only by convention **[Gap]**: the relay hardcodes `'notification-queue'` while the worker reads `process.env.NOTIFICATION_QUEUE_NAME || 'notification-queue'`. If you set `NOTIFICATION_QUEUE_NAME` for the worker but not the relay, they'll listen on different queues and nothing will be processed.

**Trade-offs:**
- **Chosen:** Deterministic jobId = outbox event ID; attempts/backoff on enqueue.
- **Alternatives:** Random job IDs plus a Redis dedup set with TTL, or worker-side dedup by `entity_id` only.
- **Limitations:** Queue name drift risk; no `removeOnComplete`/`removeOnFail` policy; retry options configured only at enqueue time.

---

### Q6.2 — How does the worker consume jobs, and what do concurrency and `lockDuration` control?

**Interview-ready answer:**
"I create a BullMQ `Worker` on `'notification-queue'` in `startWorker()` with `processNotificationJob` as the processor. `concurrency` defaults to `NOTIFICATION_WORKER_CONCURRENCY || 5`, which is the number of jobs this worker process can execute simultaneously; `lockDuration` defaults to `NOTIFICATION_WORKER_LOCK_DURATION_MS || 300000` (5 minutes), which is how long BullMQ considers a job owned by this worker before it can be reclaimable if the worker dies. I also attach `completed`, `failed`, and `error` listeners; the `failed` listener checks `job.attemptsMade < job.opts.attempts` and only persists a terminal `Notification` state once retries are exhausted."

**Codebase reference:**
- `src/workers/notification.worker.js:39-113` — `processNotificationJob`, `startWorker()`, event listeners, `stopWorker()`.
- `src/workers/notificationJobProcessor.js:61-130` — processor body.

**Deeper explanation:**
BullMQ gives each active job a lock that its internal `lockRenewer` extends while processing. If the worker crashes (SIGKILL, OOM), renewal stops; after `lockDuration` expires, another worker can pick up the stalled job. That's at-least-once job delivery. `concurrency` bounds in-flight provider HTTP calls per worker process — important both for provider rate limits and for Prisma connection pool usage. Note that the worker's `MAX_ATTEMPTS = 3` and `BACKOFF_DELAY_MS = 2000` constants are only exported for reference; the actual attempts and backoff come from `job.opts` set by the relay.

**Follow-up questions (with answers):**
- **Q: What happens if a provider call takes longer than 5 minutes?**
  A: The lock expires while the original worker is still running, so another worker can claim and process the same job concurrently; BullMQ's lock renewal normally prevents this for live processes, but a hung call or GC pause can still cause overlap. The `markProcessing` conditional update only allows `PENDING → PROCESSING` once, but it *does* allow a second `PROCESSING` caller through (`src/workers/notificationJobProcessor.js:29`), so two workers could call the provider concurrently in that edge case. Provider idempotency (`idempotencyKey: notification.id` for Resend) is the final guard.
- **Q: How do you scale the worker?**
  A: Run more `npm run worker` processes and/or raise `NOTIFICATION_WORKER_CONCURRENCY`. BullMQ distributes jobs across workers safely via its lock mechanism; with provider rate limits, raising concurrency also raises outbound request rate.
- **Q: What is the `failed` listener's role versus the processor's error throwing?**
  A: The processor throws on definitive provider failure or `SENT_PERSISTENCE_PENDING`, which triggers BullMQ's retry with exponential backoff. The `failed` event fires on *every* failure, so the listener early-returns while `job.attemptsMade < maxAttempts`; at the final failure it writes the terminal `Notification` status.

**Trade-offs:**
- **Chosen:** BullMQ with bounded concurrency and 5-minute lock.
- **Alternatives:** Longer lock + shorter provider timeouts, worker-level rate limiting (`Worker` `limiter` option), separate queues per channel so a slow SMS provider doesn't starve email.
- **Limitations:** Single shared queue means all channels compete; no per-provider circuit breaker or concurrency cap; `lockDuration` hardcoded default may be too long for fast emails or too short for slow webhooks.

---

### Q6.3 — Where does the truth live: in BullMQ job data or in PostgreSQL?

**Interview-ready answer:**
"PostgreSQL is the source of truth for the notification's status and provider outcome; the BullMQ job is the execution envelope. The processor always starts with `loadNotification(entity_id)` from PostgreSQL, checks terminal status there, and reads `notification.provider_outcome` as well as `job.data.providerOutcome`. Job data is used for two things: the outbox event metadata the relay passed along, and `job.updateData()` — a durable-in-Redis record of `{ providerOutcome, providerExecutionComplete: true, providerRequestIdentity: notification.id }` written *before* I throw on a `SENT_PERSISTENCE_PENDING` error, so the retry knows the provider already succeeded and doesn't call it again."

**Codebase reference:**
- `src/workers/notificationJobProcessor.js:9-13,61-130`, `src/workers/notification.worker.js:57-100`.
- `src/services/notificationSender.service.js:20-37`.

**Deeper explanation:**
This dual-state design is a pragmatic way to handle the hardest failure mode in notification systems: the provider accepted the message, but the database write confirming `SENT` failed. If you only stored provider success in PostgreSQL, a DB outage at that exact moment would lose the knowledge that the send happened and the retry would double-send. If you only stored it in Redis job data, a Redis flush would lose it. So the processor checks *both* `job.data.providerOutcome` and `notification.provider_outcome` to establish "known success", and writes the success into both places before throwing on persistence failure.

**Follow-up questions (with answers):**
- **Q: What does `providerExecutionComplete: true` actually do in the code?**
  A: Honestly, nothing — it's written into `job.data` by `job.updateData()` but never read by the processor or the `failed` listener **[Gap]**. `providerOutcome` is the field that actually drives recovery.
- **Q: Why pass `payload` in the job data at all if the worker loads `Notification` from PostgreSQL?**
  A: The relay copies `payload` from `OutboxEvent` into the job (`src/relays/outbox.relay.js:95-107`), but `processNotificationJob` only uses `job.data.entity_id` and `job.data.providerOutcome`. So the payload in job data is redundant today; the worker reads `notification.payload` from the DB.
- **Q: What if Redis is flushed between `job.updateData()` and the retry?**
  A: If `Notification.provider_outcome` was already persisted as `DEFINITIVE_SUCCESS` (the first `persistProviderOutcome` call), `knownSuccess` still works from the DB. If both were lost, a duplicate provider send becomes possible — mitigated only for providers that honor `idempotencyKey`.

**Trade-offs:**
- **Chosen:** Hybrid — DB authoritative, job data as a secondary durability marker for in-flight provider knowledge.
- **Alternatives:** A dedicated `provider_attempts` table recording `(notificationId, requestKey, outcome)` before calling the provider (write-ahead intent), which is the most rigorous design.
- **Limitations:** Redundant job payload, unused flag, and reliance on both Redis and Postgres being alive across the recovery window.

---

### Q6.4 — What happens to a job when a worker crashes halfway through processing?

**Interview-ready answer:**
"It depends on where the crash happens, and I handle it with a combination of BullMQ locking and notification state. If the worker dies before calling the provider, the `Notification` is still `PENDING` or `PROCESSING` with `provider_outcome = PENDING`, so when BullMQ redelivers the job after `lockDuration`, `markProcessing` lets it run and calls the provider once. If it dies *after* the provider returned `DEFINITIVE_SUCCESS` but before the DB status became `SENT`, I've already persisted `provider_outcome = DEFINITIVE_SUCCESS` in the DB and/or `job.data.providerOutcome`; on redelivery, `knownSuccess` short-circuits straight to `persistSent` without calling the provider again. If the provider outcome was unknown, I mark `DELIVERY_UNKNOWN` and don't retry indefinitely. For a truly mid-provider timeout where no outcome was recorded, the retry will call the provider again — that's why `requestIdentity = notification.id` is passed as `idempotencyKey` to Resend."

**Codebase reference:**
- `src/workers/notificationJobProcessor.js:15-30,65-130`, `src/workers/notification.worker.js:49-53,57-100`.
- `src/providers/email.provider.js:174-180`, `src/services/notificationSender.service.js:20-37`.

**Deeper explanation:**
There is no way to make an external provider call and a local DB write atomic. The best you can do is order the operations so that the *costliest* mistake (duplicate send after known success) is avoided by recording the outcome durably before acknowledging the job, and by making the provider call idempotent on a stable key derived from `notification.id`. `processing_started_at` is set when processing begins but is **not** a lease — the reaper is BullMQ's lock expiry, not a query against that timestamp.

**Follow-up questions (with answers):**
- **Q: With the mock email provider, is a mid-provider crash safe?**
  A: No **[Gap]**. `mockRequests` and `mockOutcomes` are `Map`s in `emailProvider` process memory (`src/providers/email.provider.js:58-59`). If the worker process dies and restarts, those maps are empty, so a redelivered job is treated as a fresh request and logs another "Mock email sent" line — even though `MOCK_PROVIDER_REQUEST_LOG` can show two PIDs for the same `requestIdentity`.
- **Q: Why doesn't `markProcessing` block a second call when status is already `PROCESSING`?**
  A: `markProcessing()` returns `true` for `PROCESSING` (`src/workers/notificationJobProcessor.js:29`), because a legitimate retry after a crash will find the row in `PROCESSING`. The trade-off is that it can't distinguish a stale `PROCESSING` row from a genuinely active worker — there's no lease check on `processing_started_at`. That's why provider idempotency matters.
- **Q: What if a job fails 3 times while the database is down?**
  A: The `failed` listener tries to write terminal state; if that also fails, it logs `'Terminal notification state ... could not be persisted'` and the notification can remain stuck in `PROCESSING`/`PENDING` with no further retries. A reconciliation sweep is needed to recover those **[Proposed]**.

**Trade-offs:**
- **Chosen:** BullMQ lock for crash detection + durable outcome recording + provider idempotency key.
- **Alternatives:** Lease column on `Notification` with a periodic reaper, write-ahead `provider_attempts` intent before calling the provider, transactional outbox for outbound provider calls (doesn't solve external atomicity by itself).
- **Limitations:** No DB-side lease, no dead-letter queue, no reconciliation of terminal-persistence failures.

---

## 7. Transactional Outbox Pattern and Reliable Event Publishing

### Q7.1 — Why did you choose the transactional outbox pattern, and what exactly does it guarantee?

**Interview-ready answer:**
"Because the API can't atomically write to PostgreSQL and enqueue a BullMQ job in Redis. With the outbox, my API transaction writes the `Notification` and an `OutboxEvent` to the same database, so the event is durable the instant the request succeeds. The relay then reads those committed rows and pushes them to BullMQ. What this guarantees is **no lost events between the API and the broker** — every accepted notification has a durable `OutboxEvent` that will be attempted until published. What it does *not* guarantee is exactly-once delivery to the end recipient; that's a stronger property that requires idempotent consumers and providers, which I address in the worker."

**Codebase reference:**
- `src/services/notification.service.js:126-153` — atomic creation.
- `prisma/schema.prisma:93-110,150-155` — `OutboxEvent` and `OutboxStatus`.
- `src/relays/outbox.relay.js:55-125,127-226` — claiming, publishing, recovery.

**Deeper explanation:**
The outbox pattern moves the distributed-transaction boundary: instead of a two-phase commit between Postgres and Redis, you make the "publish intent" a normal row in the same local transaction as the business data. A relay (polling or CDC) is the asynchronous bridge. Reliability then depends on the relay being at-least-once and the consumer being idempotent. In NotifyX, the relay is idempotent via conditional claim + deterministic `jobId`, and the worker is idempotent via status checks + provider `idempotencyKey`.

**Follow-up questions (with answers):**
- **Q: Is `OutboxEvent.status = PUBLISHED` a delivery confirmation?**
  A: No. It is set by the relay right after `queue.add()` succeeds (`src/relays/outbox.relay.js:171-181`), so it means "successfully enqueued in BullMQ", not "provider accepted" or "notification sent". The notification's terminal state lives on `Notification.status`.
- **Q: Does the outbox protect against Redis losing queued jobs?**
  A: No, not by itself. Once the event is `PUBLISHED` and the job is in Redis, a Redis outage or flush without persistence can lose the job while Postgres still says `PUBLISHED`. You need Redis AOF or a reconciliation sweep to close that hole **[Gap]**.
- **Q: Why not use PostgreSQL `LISTEN/NOTIFY` instead of polling?**
  A: `NOTIFY` is not durable — if the relay is disconnected when a transaction commits, the notification is missed unless you still have the outbox table to scan. Polling an indexed outbox table is simple, durable, and works with multiple relay replicas; `LISTEN/NOTIFY` would be an optimization layered *on top* of the outbox, not a replacement.

**Trade-offs:**
- **Chosen:** Polling-based outbox relay + BullMQ.
- **Alternatives:** Debezium/CDC (near-zero latency, no polling, heavier ops), `FOR UPDATE SKIP LOCKED` Postgres queue (drops Redis from the delivery path), direct enqueue (simplest, weakest guarantees).
- **Limitations:** At least 3s publication latency; polling load; no mechanism to re-publish `PUBLISHED` events if Redis loses a job.

---

### Q7.2 — How does the relay prevent two instances from publishing the same outbox event?

**Interview-ready answer:**
"I use a lease-based claim. `reclaimStaleClaims()` first resets any `CLAIMED` event whose `claimed_at` is older than 10 minutes back to `PENDING`. Then `fetchAvailableEventsRaw()` fetches up to 50 `PENDING` rows ordered by `created_at`, and for each candidate `claimEvent()` runs a conditional `UPDATE` requiring `status = 'PENDING'` and `(claimed_at IS NULL OR claimed_at < staleBefore)`, returning the row only if this call actually transitioned it. Two relays racing on the same row: PostgreSQL serializes the updates, only one gets a row back, and the other gets `null` and continues. On top of that, `pushJobToBullMQ()` sets `jobId: outboxEventId`, so even a duplicate publish attempt can't create two jobs in BullMQ."

**Codebase reference:**
- `src/relays/outbox.relay.js:4-7,55-93,140-152,159-201`.
- `src/relays/outbox.relay.js:228-245` — `reclaimStaleClaims()` at startup and at the start of every cycle.

**Deeper explanation:**
A claim is effectively a distributed lock stored *in the outbox row itself*, using `status` and `claimed_at` rather than a separate lock service. The lease duration must be longer than the maximum time a healthy relay needs to push a job (~milliseconds here, so 10 minutes is very conservative), but short enough that a crashed relay's work is recovered promptly. Two important properties: (1) `reclaimStaleClaims()` runs at the start of *every* cycle, not just on startup, so a crashed relay's events are recovered without restarting any process; (2) the claim guard checks `claimed_at < staleBefore` as well as `status = 'PENDING'`, making the claim atomic with lease verification rather than a separate read-then-write (TOCTOU).

**Follow-up questions (with answers):**
- **Q: What if a relay claims an event, pushes the job, and crashes before marking `PUBLISHED`?**
  A: The event stays `CLAIMED` for the full 10-minute lease. Once `claimed_at` is older than 10 minutes, `reclaimStaleClaims()` resets it to `PENDING`, a relay re-claims and calls `queue.add()` with the same `jobId: outboxEventId` — BullMQ deduplicates the insert — and the relay marks the event `PUBLISHED`. So correctness holds, but the outbox row shows a 10-minute lag. A shorter configurable lease would reduce recovery time.
- **Q: Is there any TTL/jitter or leader election among relays?**
  A: No. All relays poll on independent 3s `setTimeout` loops. Correctness is guaranteed by the conditional claim, not by coordination, but at many replicas the redundant `reclaimStaleClaims()` and `SELECT` queries add database load.
- **Q: Why compare `"status"::text = 'PENDING'` instead of using Prisma's enum?**
  A: In raw SQL against PostgreSQL enums, casting to text avoids type-mismatch errors with string literals. The rest of the code uses the Prisma enum/string constants (`'CLAIMED'`, `'PUBLISHED'`).

**Trade-offs:**
- **Chosen:** DB-row lease with 10-minute expiry, atomic conditional claim, deterministic job ID.
- **Alternatives:** `FOR UPDATE SKIP LOCKED` (no lease column needed at all — locks are held only for the transaction duration), Redis-based leases (requires Redis to be up to recover), or leader election (reduces wasted polls, adds a coordination dependency).
- **Limitations:** 10-minute recovery delay for crash-after-claim; no batch claiming; hardcoded constants.

---

### Q7.3 — Walk me through the publish step and what happens on failure.

**Interview-ready answer:**
"In `relayCycle()`, each claimed event goes through `processClaimedEvent()`: first `pushJobToBullMQ()` calls `queue.add('process-notification', { outboxEventId, entity_type, entity_id, event_type, payload }, { jobId: outboxEventId, attempts: 3, backoff: { type: 'exponential', delay: 2000 } })`, then `prisma.outboxEvent.update()` sets `status: 'PUBLISHED'`, `claimed_at: null`, and `published_at: new Date()`. The tasks are run with `runWithConcurrency(tasks, 3)`. If either step throws, the catch logs the error, resets the event to `PENDING` with `claimed_at: null`, and rethrows — so the event will be reclaimed on a later cycle. Note that resetting to `PENDING` immediately (rather than leaving it `CLAIMED` for the lease) means a failed publish is retried on the next cycle without a 10-minute wait."

**Codebase reference:**
- `src/relays/outbox.relay.js:95-107,159-201,233-241`.
- `src/relays/outbox.relay.js:109-125` — unused `publishClaimedEvent()` with the same logic (dead code).

**Deeper explanation:**
The ordering — enqueue first, then mark `PUBLISHED` — is deliberate: you should never mark an event published if the queue insert failed. The reverse order (mark published, then enqueue) could lose the event if the process crashed between the two statements. Because enqueue-first can produce a job whose outbox row isn't yet `PUBLISHED`, you need the deterministic `jobId` to make a re-publish safe. There is no transaction spanning the Redis write and the Postgres update (you can't have one), so the two steps are reconciled by idempotency, not atomicity.

**Follow-up questions (with answers):**
- **Q: What if `queue.add()` succeeds but `outboxEvent.update()` to `PUBLISHED` fails?**
  A: The catch resets the row to `PENDING`, so a later cycle calls `queue.add()` again with the same `jobId` and then retries the status update. No duplicate job is created; the only cost is a repeated Redis call.
- **Q: What if the reset-to-PENDING update itself fails because Postgres is down?**
  A: The row stays `CLAIMED` with `claimed_at` set, so `reclaimStaleClaims()` recovers it after the 10-minute lease. That's the fallback for failure of the failure handler.
- **Q: What does `logCycleSummary()` emit?**
  A: A single JSON line with `type: 'relay_cycle'`, `fetchDurationMs`, `candidatesFetched`, `claimedCount`, average/max durations for claim/BullMQ/published-update steps, `totalCycleDurationMs`, `successes`, and `failures`. It's genuinely useful for spotting a slow publish step.

**Trade-offs:**
- **Chosen:** Enqueue then mark published; reset to `PENDING` on any publish error.
- **Alternatives:** Exponential backoff on `OutboxEvent.delay_until` for failing publishes (the column exists and is indexed in `0_init`, but is unused), dead-lettering after N relay failures, or `removeOnComplete` retention policy on BullMQ.
- **Limitations:** No backoff for repeated relay publish failures (thrashes every 3s), `runWithConcurrency` failure handling is buggy, dead code present.

---

### Q7.4 — Is the outbox relay's design production-ready for high throughput? What would you change?

**Interview-ready answer:**
"For the current target — around 100 notifications a minute — yes, the design is sound enough, but it has clear ceilings. Each cycle does one `SELECT LIMIT 50`, up to 10 individual `claimEvent()` round trips, and up to 3 concurrent publish pairs of `queue.add()` + `outboxEvent.update()`, every 3 seconds. That puts a per-relay ceiling near 10 events per cycle, roughly 200/minute, and claim latency grows linearly with batch size. Also, `reclaimStaleClaims()` runs an unconditional `UPDATE` on every cycle, which touches the `CLAIMED` rows' index repeatedly. For higher throughput I'd move claiming to a single `SELECT ... FOR UPDATE SKIP LOCKED` batch query, add jitter and configurable constants, remove the buggy concurrency helper, and add backoff and a dead-letter path for publish failures."

**Codebase reference:**
- `src/relays/outbox.relay.js:4-14,24-44,55-93,127-226`.
- `docs/benchmark/100-notification-per-minute.md` — 300 requests at 1.66 req/s, 298 HTTP 201, 2 intermittent 500s from Prisma transaction startup.

**Deeper explanation:**
Relay throughput is governed by `MAX_EVENTS_PER_CYCLE / (POLL_INTERVAL_MS / 1000)` = `10 / 3` ≈ 3.3 events/sec ≈ 200 events/min *per relay instance* for the claim phase, and `RELAY_PUBLICATION_CONCURRENCY = 3` concurrent publish tasks. Because the claim is atomic and `jobId` is deterministic, you can add relay instances to scale out horizontally — that's the big architectural advantage of this design. The scaling bottleneck then shifts to PostgreSQL write throughput, `Notification` indexes, Prisma connection pools, and provider rate limits.

**Follow-up questions (with answers):**
- **Q: Are the relay constants configurable via env?**
  A: No **[Gap]** — `LEASE_DURATION_MS`, `POLL_INTERVAL_MS`, `MAX_EVENTS_PER_CYCLE`, `RELAY_PUBLICATION_CONCURRENCY`, `MAX_ATTEMPTS`, and `BACKOFF_DELAY_MS` are all hardcoded constants in `src/relays/outbox.relay.js`. Making them env-driven is a small, high-value change.
- **Q: What happens when the relay has a backlog of more than 50 pending events?**
  A: `fetchAvailableEventsRaw()` takes the 50 oldest `PENDING` rows, but `MAX_EVENTS_PER_CYCLE = 10` caps claims, so at most 10 are handled per cycle; the rest wait for subsequent cycles. Fairness is by `created_at ASC`.
- **Q: Can you safely run two relays today?**
  A: Yes. The conditional claim prevents double-claiming, `jobId` prevents double-enqueueing, and no in-memory state is shared between relay processes. That's an important point to make in an interview — it shows the lease wasn't decorative.

**Trade-offs:**
- **Chosen:** Simple polling with conservative limits, safe for multiple instances.
- **Alternatives:** Batch `SKIP LOCKED` claiming, `LISTEN/NOTIFY` wake-ups to cut idle latency, partitioning `OutboxEvent` by `created_at` or hash.
- **Limitations:** Hardcoded constants, N+1 claims, unconditional reclamation query each cycle, no publish backoff/DLQ, intermittent Prisma transaction-start failures observed under load.

---

## 8. Idempotency, Race Conditions and Concurrency Control

### Q8.1 — What layers prevent duplicate notification delivery?

**Interview-ready answer:**
"I have four layers, each covering a different failure window. First, the transactional outbox guarantees each accepted API request produces exactly one `OutboxEvent` with a unique UUID. Second, the relay's atomic conditional `claimEvent()` ensures only one relay instance claims that event, and `jobId: outboxEventId` makes `queue.add()` idempotent even if a crashed relay re-publishes. Third, the worker checks `Notification.status` — if it's `SENT`, `FAILED`, or `DELIVERY_UNKNOWN`, it returns immediately without calling the provider; `markProcessing()` uses a conditional `updateMany` from `PENDING` to `PROCESSING` so two concurrent jobs can't both make that transition. Fourth, once a provider outcome is known, I record `DEFINITIVE_SUCCESS` in `Notification.provider_outcome` and `job.data.providerOutcome` so retries never call the provider again, and for Resend I pass `idempotencyKey: notification.id`."

**Codebase reference:**
- `src/relays/outbox.relay.js:82-107`, `src/workers/notificationJobProcessor.js:15-30,61-130`, `src/providers/email.provider.js:174-180`, `src/services/notificationSender.service.js:20-37`.

**Deeper explanation:**
It's important to be precise about the guarantee: this is **at-least-once job execution plus idempotent handling**, not mathematically exactly-once delivery. Network failures between the API and the client can cause duplicate *requests* (creating two distinct notifications). A worker crash after the provider accepts a message but before any outcome is recorded can cause a duplicate *provider call*. The layers reduce that window drastically, and Resend's `idempotencyKey` closes it for email — but only if Resend honors the key for the relevant retention period, and there is no lookup API implemented to confirm an ambiguous outcome.

**Follow-up questions (with answers):**
- **Q: Is this exactly-once delivery?**
  A: No — I'd push back on that phrasing. BullMQ is at-least-once; external providers can't participate in our database transaction. What I implement is *effectively once* for the common cases via idempotent enqueue + status guards + provider idempotency key. I'd call it at-least-once with idempotency safeguards.
- **Q: What prevents two different API requests with identical payloads from sending twice?**
  A: Nothing **[Gap]** — no client idempotency key or content hash uniqueness. That's deliberate for now, but for production you'd add an `Idempotency-Key` header with a unique index on `(projectId, idempotencyKey)` and return the stored response on replay.
- **Q: Does `provider_request_key` participate in deduplication?**
  A: It's set to `notification.id` in `markProcessing()` and `persistProviderOutcome()`, and `requestIdentity = notification.id` is passed to `sendNotification()`. But `provider_request_key` is never used in a query or unique constraint — the actual dedup identity is the in-memory `notification.id` passed as `idempotencyKey` to Resend or as the mock provider's Map key.

**Trade-offs:**
- **Chosen:** Layered idempotency without a dedicated dedup cache/table.
- **Alternatives:** A `provider_attempts` table with a unique `(notification_id, attempt_key)`, Redis `SETNX` dedup with TTL, or provider outcome polling via a webhook from the provider.
- **Limitations:** No ingest idempotency; mock/SMS/PUSH/WEBHOOK providers have no durable idempotency; provider outcome lookup for Resend not implemented.

---

### Q8.2 — Explain `markProcessing()` and why it uses `updateMany` with a count check.

**Interview-ready answer:**
"In `createNotificationJobProcessor()`, `markProcessing()` first returns `false` for terminal statuses (`SENT`, `FAILED`, `DELIVERY_UNKNOWN`). For `PENDING`, it runs `prisma.notification.updateMany({ where: { id: notification.id, status: NotificationStatus.PENDING }, data: { status: PROCESSING, provider_request_key: notification.provider_request_key ?? notification.id, processing_started_at: notification.processing_started_at ?? new Date() } })` and returns `updated.count === 1`. That conditional update is a compare-and-swap: if two jobs somehow load the same `PENDING` row concurrently, only the first transition succeeds and the second gets count 0 and returns early. For rows already in `PROCESSING`, it returns `true` so a redelivered job after a worker crash can still proceed to the provider."

**Codebase reference:**
- `src/workers/notificationJobProcessor.js:15-30,85-88`.
- `prisma/schema.prisma:73-91` — `NotificationStatus`, `provider_request_key`, `processing_started_at`.

**Deeper explanation:**
A naive `findUnique` followed by `update` would let both workers read `PENDING` and both overwrite it to `PROCESSING` — no deduplication. The conditional `UPDATE ... WHERE status = 'PENDING'` pushes the check into PostgreSQL's row lock, and `count` tells you whether *you* won the race. The `??` on `provider_request_key` and `processing_started_at` ensures a retry preserves the original identity and start time rather than generating a new idempotency key mid-flight.

**Follow-up questions (with answers):**
- **Q: Why allow `PROCESSING` to proceed instead of rejecting it?**
  A: Because there's no separate lease reaper. If a worker crashes after setting `PROCESSING` but before calling the provider, the redelivered job must be able to continue. Rejecting `PROCESSING` would strand the notification forever unless a reaper reset it to `PENDING`.
- **Q: What's the downside of allowing `PROCESSING`?**
  A: If the original worker is merely slow (not dead) and BullMQ's lock expired, both workers can pass `markProcessing` and call the provider concurrently. This is why provider-side idempotency is the last line of defense.
- **Q: Is `processing_started_at` usable as a lease timeout?**
  A: Not today — nothing queries it. It's an audit timestamp only, as the schema comment states.

**Trade-offs:**
- **Chosen:** Optimistic CAS on status, no DB lease.
- **Alternatives:** `processing_started_at < now - X` lease check plus a reaper that resets stale `PROCESSING` rows, or a `locked_by`/`locked_until` pair updated with a heartbeat.
- **Limitations:** Cannot distinguish active vs. dead `PROCESSING` rows from the DB alone.

---

### Q8.3 — What is `SENT_PERSISTENCE_PENDING`, and how does the system recover from it?

**Interview-ready answer:**
"That's my name for the failure state where the provider definitely accepted the notification, but persisting that fact to PostgreSQL failed. In `processNotificationJob`, when the provider returns `DEFINITIVE_SUCCESS`, I first try `persistProviderOutcome()` — writing `provider_outcome = DEFINITIVE_SUCCESS` and `provider_outcome_at`. If that DB write fails, I call `job.updateData()` to record `providerOutcome: 'DEFINITIVE_SUCCESS'` in the BullMQ job and throw `SENT_PERSISTENCE_PENDING:<id>`. If `persistProviderOutcome()` succeeds but the subsequent `persistSent()` (`status = SENT`) fails, I again write `providerOutcome` into job data and throw `SENT_PERSISTENCE_PENDING`. On the BullMQ retry, `knownSuccess` sees either `job.data.providerOutcome` or `notification.provider_outcome === DEFINITIVE_SUCCESS` and calls `persistSent()` directly — no second provider call. If all 3 attempts are exhausted and SENT still wasn't persisted, the `failed` listener tries `persistSent()` one last time, and if the DB is still unavailable it writes `DELIVERY_UNKNOWN` with `provider_outcome = DEFINITIVE_SUCCESS` and `lastError` — so the system never falsely reports `FAILED` for a message that was actually delivered."

**Codebase reference:**
- `src/workers/notificationJobProcessor.js:32-48,71-116`.
- `src/workers/notification.worker.js:57-100`, `src/workers/terminalNotificationState.js`.
- `test/notificationJobProcessor.test.js:21-61,95-129,188-249` — tests for transient DB failure, permanent DB failure, and no provider resend.

**Deeper explanation:**
The design separates two facts that are easy to conflate: *provider outcome* (what the external system did) and *local status* (what our database says). By persisting the provider outcome to two independent stores (Postgres `Notification.provider_outcome` and Redis `job.data.providerOutcome`) before declaring a DB failure, I preserve the knowledge needed to avoid a duplicate send. Downgrading `Notification.status` to `DELIVERY_UNKNOWN` while keeping `provider_outcome = DEFINITIVE_SUCCESS` on permanent DB failure is honest: delivery is known to have happened, but our primary status couldn't be committed, so an operator can reconcile it.

**Follow-up questions (with answers):**
- **Q: Why `job.updateData()` instead of just relying on `Notification.provider_outcome`?**
  A: Belt and suspenders. If the DB write of `provider_outcome` failed (which is what triggered the first branch), Postgres has no record of success, so the only place to durably store it is the BullMQ job itself. If Postgres succeeded but the `SENT` write failed, `Notification.provider_outcome` is enough — job data is extra redundancy.
- **Q: What if `job.updateData()` also fails because Redis is down?**
  A: Then there is no durable record of provider success anywhere, and the retry (if one happens) could call the provider again. For Resend, `idempotencyKey: notification.id` still protects you; for other providers it does not **[Gap]**.
- **Q: What happens on the 3rd attempt if `persistSent()` keeps throwing?**
  A: `processNotificationJob` throws `SENT_PERSISTENCE_PENDING` again, the `failed` listener sees `job.data.providerOutcome === DEFINITIVE_SUCCESS`, tries `persistSent()` once more, and on failure calls `persistTerminalNotificationState(DELIVERY_UNKNOWN, DEFINITIVE_SUCCESS, error)`. Note that `lastError` then contains the DB error text, not a provider error — worth knowing when debugging.

**Trade-offs:**
- **Chosen:** Dual-write provider outcome (DB + job data), no provider resend once success is known, honest `DELIVERY_UNKNOWN` downgrade.
- **Alternatives:** A dedicated append-only `provider_attempts` ledger written *before* the provider call, or an outbox for inbound delivery confirmations.
- **Limitations:** Depends on Redis durability for job data; no automatic reconciliation of `DELIVERY_UNKNOWN` with `DEFINITIVE_SUCCESS`; `providerExecutionComplete` flag is unused.

---

### Q8.4 — What happens if two workers attempt to process the same BullMQ job at the same time?

**Interview-ready answer:**
"Under normal operation BullMQ won't allow it — a job has an exclusive lock held by one worker, renewed while processing, and only becomes available to another worker after `lockDuration` (5 minutes by default) expires without renewal. If a GC pause or a very slow provider call does cause overlapping execution, my application-level guards still limit the damage: both workers load `Notification`, at most one wins the conditional `PENDING → PROCESSING` `updateMany`, and once either writes `provider_outcome = DEFINITIVE_SUCCESS` the other sees `knownSuccess` and skips the provider on its next check. But there is a real window if both are already inside `sendNotification()` before either outcome is written — for Resend the same `idempotencyKey` protects us, while for the placeholder providers it doesn't."

**Codebase reference:**
- `src/workers/notification.worker.js:49-53` — `concurrency`, `lockDuration`.
- `src/workers/notificationJobProcessor.js:15-30,65-88`.
- `src/providers/email.provider.js:179`, `src/services/notificationSender.service.js:20`.

**Deeper explanation:**
It's useful to distinguish *queue-level mutual exclusion* from *application-level idempotency*. BullMQ's lock gives you at-most-one active processor per job as long as the worker is alive and renewing. Application guards are the defense against duplicate jobs (different job IDs pointing to the same notification), stale redeliveries, and lock-expiry overlap. Because `markProcessing()` intentionally allows `PROCESSING` rows, the application guard is weaker than the queue lock — which is why provider idempotency is not optional in a real deployment.

**Follow-up questions (with answers):**
- **Q: Can two *different* jobs point to the same notification?**
  A: Not through the normal relay path (`jobId = outboxEventId`, one outbox event per notification). It could only happen if someone manually enqueued a job with a different ID or flushed and re-created queue state without clearing the outbox.
- **Q: How do you tune `lockDuration`?**
  A: It should exceed the 99th percentile of provider call duration plus event-loop stall margin. Five minutes is very generous for a Resend API call (which should be sub-second with a proper HTTP timeout); a shorter lock (e.g., 30–60s) plus an explicit provider timeout (e.g., 10s) would recover crashed workers faster. Note that no provider timeout is configured in `email.provider.js` today **[Gap]**.
- **Q: Does concurrency 5 apply across all worker replicas?**
  A: No — it's per process. Ten replicas with default config means up to 50 concurrent in-flight provider calls.

**Trade-offs:**
- **Chosen:** Rely on BullMQ locking + lightweight DB CAS + provider idempotency.
- **Alternatives:** Lease/heartbeat column on `Notification` with `locked_by`, advisory locks (`pg_try_advisory_lock(hashtext(notificationId))`), or a single-consumer-per-partition design.
- **Limitations:** No DB-side exclusivity for `PROCESSING`, no explicit provider timeouts, no duplicate detection at ingest.

---

## 9. Retry Mechanisms, Exponential Backoff and Failure Handling

### Q9.1 — Describe the retry policy and backoff strategy across the pipeline.

**Interview-ready answer:**
"Retries live in BullMQ, not in the outbox table. When the relay enqueues a job it sets `attempts: 3` and `backoff: { type: 'exponential', delay: 2000 }`, so with BullMQ's exponential formula the delays between attempts are 2 seconds, then 4 seconds — three total attempts. The worker's `failed` listener uses `job.attemptsMade < (job.opts.attempts ?? MAX_ATTEMPTS)` to avoid writing a terminal `Notification` state until the final attempt fails. The reason only 3 attempts with short backoff is reasonable here is that I *don't* want to retry definitive provider rejections or ambiguous outcomes aggressively: a 4xx from Resend is permanent, and an ambiguous timeout may already have sent the email. For rate-limited or transient provider errors, longer backoff with jitter would be better, but that's not implemented yet."

**Codebase reference:**
- `src/relays/outbox.relay.js:9-10,95-107` — `MAX_ATTEMPTS = 3`, `BACKOFF_DELAY_MS = 2000`, `backoff`.
- `src/workers/notification.worker.js:11-12,57-100` — `MAX_ATTEMPTS`, `BACKOFF_DELAY_MS` exported but unused; `failed` listener.
- `src/workers/notificationJobProcessor.js:129` — throws on definitive provider failure to trigger retry.

**Deeper explanation:**
Exponential backoff in BullMQ with `delay: 2000` produces `delay * 2^(attemptsMade - 1)` by default — 2s before attempt 2, 4s before attempt 3. There's no jitter, so many failing jobs retry in lockstep (thundering herd against a recovering provider). Also note an important semantic detail: `notificationJobProcessor` throws on `DEFINITIVE_FAILURE` too, so even permanent errors like "invalid recipient" get retried twice — a behavior I'd refine by classifying errors and failing terminally on 4xx.

**Follow-up questions (with answers):**
- **Q: What's `BACKOFF_DELAY_MS = 2000` in `notification.worker.js` used for?**
  A: Nothing — it's exported alongside `MAX_ATTEMPTS` but never referenced in the worker. The real backoff comes from `job.opts.backoff` set by the relay **[Gap]**.
- **Q: Does `OutboxEvent.delay_until` participate in retries?**
  A: No. The column exists in `prisma/schema.prisma` and has a partial index in `0_init/migration.sql`, but no code reads or writes it. `OutboxEvent.attempts` and `error_message` are likewise unused.
- **Q: What happens after the third failure?**
  A: BullMQ moves the job to failed (retained by default since `removeOnFail` isn't set), and the `failed` listener persists `Notification.status = FAILED` with `provider_outcome = DEFINITIVE_FAILURE` and `lastError` — unless `job.data.providerOutcome` indicates known success or unknown, in which case it persists `SENT` or `DELIVERY_UNKNOWN` respectively.

**Trade-offs:**
- **Chosen:** Small fixed attempt count with short exponential backoff in BullMQ.
- **Alternatives:** Error classification (retry only 5xx/network/429; fail fast on 4xx), longer backoff with jitter and a max delay cap, dead-letter queue plus manual replay, per-channel retry policies (SMS/email rate limits differ).
- **Limitations:** No jitter, no permanent-error short-circuit, no DLQ, no relay-side backoff, unused DB retry columns.

---

### Q9.2 — How does the provider contract classify outcomes, and why does that matter for retries?

**Interview-ready answer:**
"I defined a small contract in `src/providers/provider.contract.js` with three outcomes: `DEFINITIVE_SUCCESS`, `DEFINITIVE_FAILURE`, and `OUTCOME_UNKNOWN`, plus helper constructors `providerSuccess()`, `providerFailure()`, `providerUnknown()`. That forces every provider to answer the question 'do we actually know what happened?' instead of just throwing. A definitive success lets the worker persist `SENT` and prevent any resend. A definitive failure means the provider rejected it, so retrying or terminal `FAILED` is safe. An unknown outcome — a timeout, socket reset, or response without an ID — means the provider *may* have accepted it, so blindly resending risks duplicate delivery; instead I record `DELIVERY_UNKNOWN` with `provider_outcome = OUTCOME_UNKNOWN` and stop."

**Codebase reference:**
- `src/providers/provider.contract.js`, `src/providers/email.provider.js:112-208`, `src/services/notificationSender.service.js:20-37`, `src/workers/notificationJobProcessor.js:90-130`.

**Deeper explanation:**
This is the classic **ambiguous failure** problem in distributed systems. A network timeout on an HTTP POST does not tell you whether the server received the request, processed it, and failed to respond, or never received it at all. Treating all exceptions as "not sent" causes duplicates; treating all exceptions as "sent" causes lost notifications. A three-valued outcome model explicitly represents uncertainty so the worker can choose a safer policy. In `resendSend()`, `isNetworkOrTimeoutError()` and `!isDefinitiveResendError()` route ambiguous errors to `providerUnknown()`, while 4xx status codes and definitive indicators like `'invalid recipient'` route to `providerFailure()`. Missing `RESEND_API_KEY`/`RESEND_FROM_EMAIL` is a definitive configuration failure.

**Follow-up questions (with answers):**
- **Q: What does `sendNotification()` do when it gets `OUTCOME_UNKNOWN`?**
  A: It checks the provider's declared capabilities: if `supportsOutcomeLookup` is true it calls `lookupOutcome()`; if the result is still unknown and `supportsIdempotency` is true it calls `provider.send()` one more time with the same `requestIdentity` (`src/services/notificationSender.service.js:24-34`). For `emailProvider` both flags are true. In the mock provider, `lookupOutcome()` reads the in-memory `mockOutcomes` map; in Resend, `lookupOutcome()` is not implemented and always returns `OUTCOME_UNKNOWN`, so the resend path is taken with `idempotencyKey`.
- **Q: Is `OUTCOME_UNKNOWN` terminal in the worker?**
  A: Yes — `persistUnknown()` sets `Notification.status = DELIVERY_UNKNOWN` and `provider_outcome = OUTCOME_UNKNOWN` and returns normally, so BullMQ marks the job completed and does not retry.
- **Q: What does `isDefinitiveResendError()` consider definitive?**
  A: `statusCode` in `[400, 500)` or message substrings like `'invalid api key'`, `'unauthorized'`, `'forbidden'`, `'from email not verified'`, `'domain not verified'`, `'invalid recipient'`, `'missing required'`. Everything else — including 5xx — becomes `OUTCOME_UNKNOWN`. That's conservative but means a 503 from Resend is never retried by BullMQ; it goes straight to `DELIVERY_UNKNOWN`.

**Trade-offs:**
- **Chosen:** Three-valued outcome contract with capability flags (`supportsOutcomeLookup`, `supportsIdempotency`).
- **Alternatives:** Provider webhooks for asynchronous delivery confirmations, a reconciliation job calling a provider's `GET /emails/:id` endpoint, or classifying 5xx as retryable with idempotency keys.
- **Limitations:** No Resend outcome lookup, no HTTP timeout configured on the Resend client, mock provider state is process-local, 5xx treated as unknown/terminal rather than retryable.

---

### Q9.3 — How are definitive provider failures handled on retry and after exhaustion?

**Interview-ready answer:**
"When a provider returns `DEFINITIVE_FAILURE`, `processNotificationJob` throws `new Error(providerResult.error || 'Definitive provider failure')`. BullMQ catches that and schedules a retry per `attempts: 3` / exponential backoff 2s. On each retry the worker reloads `Notification` from PostgreSQL — status is `PROCESSING`, `provider_outcome` is still `PENDING` — so `knownSuccess` and `knownUnknown` are both false, `markProcessing` returns true for `PROCESSING`, and the provider is called again. Once `job.attemptsMade >= job.opts.attempts`, the `failed` listener calls `persistTerminalNotificationState()` with `NotificationStatus.FAILED`, `ProviderOutcome.DEFINITIVE_FAILURE`, and `error.message` in `lastError`."

**Codebase reference:**
- `src/workers/notificationJobProcessor.js:129`, `src/workers/notification.worker.js:57-94`, `src/workers/terminalNotificationState.js`.
- `src/providers/sms.provider.js`, `push.provider.js`, `webhook.provider.js` — always return `providerSuccess()` if payload fields match.

**Deeper explanation:**
Note that retrying `PROCESSING` rows is by design: there is no `attempts` counter persisted on `Notification`, so the worker relies entirely on BullMQ's `attemptsMade`. That also means if BullMQ job metadata is lost, you lose retry history — the Postgres `Notification.attempts` column stays 0 forever **[Gap]**. Another quirk: definitive failures are retried just like transient ones, which is wasteful for permanent errors like invalid recipient.

**Follow-up questions (with answers):**
- **Q: Could a `DEFINITIVE_FAILURE` become `SENT` on a later retry?**
  A: Yes, if the "failure" was actually a transient condition misclassified as definitive — for example a provider quirk. Conversely, if the provider genuinely rejected the recipient, all 3 attempts fail and the notification ends `FAILED`.
- **Q: What does `lastError` contain different from `provider_outcome`?**
  A: `lastError` is only written by `persistTerminalNotificationState()` on the final failure; it stores `error?.message`. On a `SENT_PERSISTENCE_PENDING` downgrade to `DELIVERY_UNKNOWN`, `lastError` holds the *database* persistence error, not the provider error.
- **Q: Are there dead-letter queues or manual replay endpoints?**
  A: No **[Gap]**. Failed jobs stay in BullMQ's failed set by default (no `removeOnFail`), and `Notification.status = FAILED` is visible via `GET /api/notifications`, but there's no API to requeue a failed notification.

**Trade-offs:**
- **Chosen:** Uniform retry for all thrown errors, terminal status written by listener.
- **Alternatives:** Distinguish retryable vs non-retryable errors (custom `NonRetryableError` class), DLQ + replay API, per-channel retry budgets.
- **Limitations:** Wasted retries on 4xx, no retry counter in Postgres, no DLQ/replay.

---

### Q9.4 — What happens when the worker's terminal state write fails?

**Interview-ready answer:**
"If `persistTerminalNotificationState()` throws inside the `failed` listener, I catch it and log `'Terminal notification state <id> could not be persisted'` with the database error message; I don't crash the worker. That leaves `Notification` in whatever state it was in — usually `PROCESSING` or `PENDING` — even though the BullMQ job is exhausted. This is a real gap: there's no reconciliation process that scans for notifications stuck in `PENDING`/`PROCESSING` past a threshold and either retries or marks them `DELIVERY_UNKNOWN`. In a production deployment I'd add that sweeper, plus alerting on the log line."

**Codebase reference:**
- `src/workers/notification.worker.js:94-99`, `src/workers/terminalNotificationState.js`, `scripts/monitor-backlog.js`.

**Deeper explanation:**
The `failed` event listener is a *last resort* persistence path outside BullMQ's retry machinery: throwing from the listener would be an uncaught event-emitter error rather than a job retry. Catching and logging avoids killing the worker, but converts a DB outage into silent backlog. `scripts/monitor-backlog.js` can show you `PROCESSING`/`PENDING` counts every 10 seconds, so an operator could spot it, but nothing acts automatically.

**Follow-up questions (with answers):**
- **Q: What's the difference between `DELIVERY_UNKNOWN` and `FAILED` here?**
  A: `FAILED` means the provider definitively rejected the notification; `DELIVERY_UNKNOWN` means we can't be sure whether it was delivered. If the DB write fails during terminal persistence, we don't even get to write either — the row is simply stale.
- **Q: How would you build the reconciliation sweeper?**
  A: A periodic query for `Notification` where `status IN ('PENDING','PROCESSING')` and `createdAt < now() - interval` (e.g., 15 min), join to `OutboxEvent` and check whether a BullMQ job exists / what `attemptsMade` is. If no job exists and provider outcome is unknown, either re-enqueue with the deterministic `jobId` or mark `DELIVERY_UNKNOWN` after operator review. Marked **[Proposed]** — not implemented.

**Trade-offs:**
- **Chosen:** Catch-and-log in the `failed` listener to keep the worker alive.
- **Alternatives:** Retry the terminal write with backoff, emit a metric/alert and push to a dead-letter table, or make the reconciliation sweeper authoritative.
- **Limitations:** Silent stale rows after DB outages; no automatic recovery for terminal-persistence failure.

---

## 10. Distributed Systems and Consistency Guarantees

### Q10.1 — What delivery semantics does NotifyX actually provide? Is it "exactly once"?

**Interview-ready answer:**
"I describe it as **at-least-once job processing with layered idempotency**, not exactly-once delivery. In distributed systems, exactly-once delivery across a database, a queue, and an external provider isn't achievable without the provider participating in a transaction or honoring a durable idempotency key. What I *can* guarantee: the API→outbox hop is atomic, so no accepted notification is lost; the outbox→queue hop is idempotent through the conditional claim and `jobId = outboxEventId`; and the worker→provider hop avoids known-bad duplicates through `Notification.provider_outcome`, `job.data.providerOutcome`, terminal-status short-circuiting, and `idempotencyKey: notification.id` for Resend. With the placeholder SMS/PUSH/WEBHOOK providers or an exhausted Redis/DB window, duplicates are still possible."

**Codebase reference:**
- `src/services/notification.service.js:126-153`, `src/relays/outbox.relay.js:82-107`, `src/workers/notificationJobProcessor.js:61-130`, `src/providers/email.provider.js:174-180`.

**Deeper explanation:**
The precise terminology matters in interviews:
- **At-most-once:** never duplicate, but may lose messages.
- **At-least-once:** never lose, but may duplicate.
- **Exactly-once:** usually means *effectively once* — at-least-once delivery plus idempotent state transitions so the observable side effect happens once.

NotifyX's side-effect boundary is the external provider, so effectively-once depends on provider idempotency. Resend gets `idempotencyKey`; the other three providers are placeholders with `supportsIdempotency: false`. Also, `DELIVERY_UNKNOWN` is the system's explicit admission that it cannot place a message in either "delivered" or "not delivered".

**Follow-up questions (with answers):**
- **Q: If Resend honors `idempotencyKey`, why do you still need `Notification.provider_outcome`?**
  A: Because provider idempotency windows are finite and provider-specific, and you also want your own database to reflect that a retry must not call the provider at all — saving cost and latency. `provider_outcome` is our local durable knowledge; `idempotencyKey` is the cross-system safety net.
- **Q: What consistency model does `GET /api/notifications/:notificationId` give clients?**
  A: It's a read from PostgreSQL, so it's consistent with whatever the worker has committed — no cache. But because delivery is asynchronous and can end in `DELIVERY_UNKNOWN`, a client can't assume "no SENT yet" means "not delivered".
- **Q: Are there idempotent read endpoints?**
  A: `GET` is naturally read-idempotent; cursor pagination validates that the cursor belongs to the project and matches filters, returning 400 `INVALID_CURSOR` otherwise. Note the `AppError` import bug in that controller currently turns that 400 into a 500 **[Gap]**.

**Trade-offs:**
- **Chosen:** At-least-once + idempotency + explicit `DELIVERY_UNKNOWN`.
- **Alternatives:** Two-phase commit/XA (not supported by most SaaS providers), transactional messaging with provider webhooks and periodic reconciliation, or a push-based provider that accepts a client-generated message ID as the primary dedup key.
- **Limitations:** Placeholder providers have no idempotency; no ingest dedup; no provider outcome lookup for Resend.

---

### Q10.2 — Why is the database the source of truth rather than Redis or BullMQ?

**Interview-ready answer:**
"PostgreSQL has ACID transactions and is where both the business record (`Notification`) and the publish intent (`OutboxEvent`) are committed together. Redis and BullMQ are operational infrastructure: they coordinate *when* and *by whom* work executes, and they hold transient retry state, but they're not where I store the authoritative status of a notification. That's why the worker loads `Notification` by `entity_id` on every job, why `apiKeyMiddleware` checks key and project status against Postgres on every request, and why a Redis outage doesn't erase the outbox backlog."

**Codebase reference:**
- `src/services/notification.service.js`, `src/workers/notificationJobProcessor.js:9-13`, `src/middlewares/apiKey.middleware.js:19-26`, `src/relays/outbox.relay.js:73-93`.

**Deeper explanation:**
Databases optimize for durability and transactional consistency; queues optimize for throughput, delivery coordination, and delayed/retry scheduling. Mixing their roles causes trouble: if BullMQ were authoritative, a Redis flush would silently erase accepted notifications; if PostgreSQL were the only executor, you'd reimplement job locking, backoff, and rate limiting. The outbox pattern is precisely the bridge that lets each system do what it's good at while keeping the durable truth in one place.

**Follow-up questions (with answers):**
- **Q: Then why is `job.data.providerOutcome` allowed to be authoritative on retry?**
  A: It's authoritative *only* about the fact that the provider returned `DEFINITIVE_SUCCESS` when Postgres failed to record it — a narrow, temporary bridge across a DB failure window. It doesn't replace `Notification.status` as the system's reported state.
- **Q: What if Postgres is down completely?**
  A: API writes fail, relay claims fail, worker `loadNotification` fails (BullMQ retries those job errors), and terminal state writes fail with the logging caveat we discussed. Nothing can make progress until Postgres recovers — that's an unavoidable dependency, not a design flaw.

**Trade-offs:**
- **Chosen:** Postgres authoritative, Redis/BullMQ operational.
- **Alternatives:** Event sourcing with an append-only event store, or making the queue the system of record with Redis AOF + replication.
- **Limitations:** Every worker job does a Postgres `findUnique` plus updates; no caching of `Notification`; DB is a single availability domain unless replicated.

---

### Q10.3 — What are the consistency boundaries and failure windows across the whole system?

**Interview-ready answer:**
"There are four boundaries. One, **API transaction**: `Notification` + `OutboxEvent` are atomic — no partial state. Two, **relay claim**: conditional `UPDATE ... RETURNING *` with lease is atomic at the row level — no two relays claim the same event. Three, **relay publish**: `queue.add()` and `outboxEvent.update(PUBLISHED)` are *not* atomic; I order enqueue first and use `jobId = outboxEventId` so the double-publish window is safe, and if the update fails I reset to `PENDING`. Four, **worker delivery**: the provider call and Postgres status update are *not* atomic; I record `provider_outcome` in Postgres and `job.data`, short-circuit retries on known outcomes, and use provider idempotency as the final guard. Any claim of 'strong consistency' beyond boundary one would be wrong."

**Codebase reference:**
- `src/services/notification.service.js:126-153`, `src/relays/outbox.relay.js:82-125`, `src/workers/notificationJobProcessor.js:88-129`, `src/workers/notification.worker.js:57-100`.

**Deeper explanation:**
A good way to reason about such a system is to enumerate every crash point and ask "what state is persisted, and can it be recovered?" The outbox pattern eliminates the hardest crash window (API committed but nothing queued) by reducing it to a local transaction. The remaining windows are bounded by idempotent operations and lease-based recovery rather than eliminated — because the fundamental impossibility is that you cannot atomically commit a local DB transaction and an external HTTP call.

**Follow-up questions (with answers):**
- **Q: Which failure window worries you most in production?**
  A: Redis losing queued jobs while `OutboxEvent` says `PUBLISHED`, and worker crashes after a provider accepts a message but before any outcome is recorded with a non-idempotent provider. Both need reconciliation and/or durable provider idempotency.
- **Q: Do you use `SERIALIZABLE` isolation anywhere?**
  A: No; everything runs on PostgreSQL's default `READ COMMITTED`. That's sufficient because all concurrency control is done via conditional updates and unique indexes rather than range predicates.

**Trade-offs:**
- **Chosen:** Local ACID where possible, idempotency + leases at cross-system boundaries.
- **Alternatives:** Sagas with compensating actions (not really applicable to "send an email"), distributed locks (adds a dependency without solving provider atomicity).
- **Limitations:** No global transaction, no automatic reconciliation of `PUBLISHED`-but-never-delivered events.

---

### Q10.4 — What assumptions about clocks, ordering, and process restarts does the design make?

**Interview-ready answer:**
"I assume all processes' clocks are roughly synchronized, because `claimEvent()` and `reclaimStaleClaims()` compare `claimed_at` in PostgreSQL against `Date.now() - LEASE_DURATION_MS` computed in Node. Actually, `claimEvent()` sets `claimed_at = NOW()` in PostgreSQL but compares against a JavaScript `Date` — so if the relay host's clock drifts ahead of the database server's clock, leases could expire early and cause duplicate claims; if it drifts behind, recovery is delayed. Ordering-wise, the relay uses `created_at ASC` for fairness, not strict FIFO delivery — BullMQ workers can complete jobs out of order. And I assume processes can be killed at any instruction, which is why the recovery paths exist."

**Codebase reference:**
- `src/relays/outbox.relay.js:55-66,82-93` — `NOW()` vs `new Date(Date.now() - LEASE_DURATION_MS)`.
- `src/relays/outbox.relay.js:74-79` — `ORDER BY "created_at" ASC`.
- `src/workers/notification.worker.js:49-53`, `src/workers/notificationJobProcessor.js:24`.

**Deeper explanation:**
Mixing database time (`NOW()`) with application time (`Date.now()`) in the same comparison is a subtle distributed-systems smell. A cleaner design computes the threshold inside SQL as `NOW() - INTERVAL '10 minutes'` (or passes a DB-sourced timestamp), eliminating clock skew between the relay host and the DB host. Similarly, `processing_started_at` uses JS `new Date()` while `published_at` uses JS `new Date()` and `claimed_at` uses SQL `NOW()`, so timestamps across tables aren't guaranteed comparable under skew.

**Follow-up questions (with answers):**
- **Q: Can the relay ever process events out of order?**
  A: Yes. The relay claims in `created_at` order, but publishes with concurrency 3, and the worker processes up to 5 jobs concurrently per process. So delivery order is not guaranteed.
- **Q: What happens if clock skew makes the lease expire while a relay is still publishing?**
  A: Another relay can reclaim the same event and call `queue.add()` with the same `jobId`, so no duplicate queue entry, but both relays will try to `update` the event to `PUBLISHED`. That's benign.

**Trade-offs:**
- **Chosen:** Application-computed lease threshold; best-effort ordering.
- **Alternatives:** Compute all thresholds in SQL (`NOW() - ...`), use DB time everywhere, or adopt monotonic timers/leases from a consensus service.
- **Limitations:** Clock-skew sensitivity; no ordering guarantee.

---

## 11. System Design and Scalability

### Q11.1 — How would you scale NotifyX from the current ~100 notifications/minute to 100,000 notifications/minute?

**Interview-ready answer:**
"First I'd be honest that 100,000/min is about 1,667/sec — roughly 1,000× the benchmarked 100/min target (`docs/benchmark/100-notification-per-minute.md`), so this isn't a config tweak. I'd tackle it layer by layer. At ingest: remove the per-request DB lookup for API keys via a short-TTL cache with explicit revocation invalidation, replace the two-round-trip `INCR`/`EXPIRE` rate limiter with one Lua script or token bucket, and consider batch ingestion (`POST /notifications/bulk`) to amortize transaction overhead. In PostgreSQL: add the composite `(projectId, createdAt DESC, id DESC)` index on `Notification`, tune Prisma pool sizes per process (the benchmark already showed 2/300 interactive transaction-start failures), and eventually partition `Notification` and `OutboxEvent` by time or `projectId`. In the outbox: replace N sequential `claimEvent()` updates with a single `SELECT ... FOR UPDATE SKIP LOCKED LIMIT N` batch claim, make relay constants env-driven, and run multiple relay replicas — which is safe today because claims are conditional and `jobId` is deterministic. In the queue/workers: split BullMQ queues by channel so SMS/PUSH placeholders can't starve email, add `removeOnComplete` retention, use BullMQ rate limiters against provider quotas, and scale worker replicas horizontally. Finally, providers themselves become the bottleneck: 1,667 emails/sec requires provider rate-limit negotiation, circuit breakers, and backpressure from the queue depth back to ingest."

**Codebase reference:**
- `src/middlewares/apiKey.middleware.js`, `src/middlewares/rateLimit.middleware.js`, `src/services/notification.service.js`, `src/relays/outbox.relay.js`, `src/workers/notification.worker.js`, `prisma/schema.prisma`, `docs/benchmark/100-notification-per-minute.md`.

**Deeper explanation:**
Let's do the back-of-the-envelope on the current relay ceiling: `MAX_EVENTS_PER_CYCLE = 10` every `POLL_INTERVAL_MS = 3000` gives ~200 events/min per relay instance (~3.3/s), and `RELAY_PUBLICATION_CONCURRENCY = 3` publish tasks in parallel. So at 100,000/min you'd need on the order of 500 relay instances with the current constants — absurd, which is why batch claiming and configurable constants come first. On the API side, project defaults are `rateLimit: 1000/min` and `dailyQuota: 10000/day` per project, so a single project literally cannot submit 100,000/min without raising those fields and exposing a way to configure them. The Prisma interactive transaction per POST (two inserts, ~5s maxWait default) is another throughput ceiling; batch transactions or pre-generated IDs would help.

**Follow-up questions (with answers):**
- **Q: Can you safely run multiple relay and worker replicas right now?**
  A: Relay yes (conditional claim + deterministic jobId). Worker yes (BullMQ locks distribute jobs). API yes (stateless, apart from the dev-mode in-memory rate-limit fallback which isn't shared across replicas). So horizontal scaling is architecturally possible; the per-instance throughput constants and DB indexes are the blockers.
- **Q: What would be the first bottleneck you'd actually hit?**
  A: Probably the relay's 10 events / 3s ceiling, followed by PostgreSQL interactive-transaction contention on the API and the `Notification.projectId`-only index for reads. At ~1,667/s, 500 relay replicas is obviously the wrong answer — batch `SKIP LOCKED` claiming is the first fix.
- **Q: Would you keep Redis as the queue at that scale?**
  A: Yes, with Redis Cluster or a properly provisioned single high-throughput instance with AOF, plus retention policies on completed jobs. Moving to Kafka would be an option if you needed long-term event log replay and multiple independent consumer groups, but it adds operational weight and doesn't fix provider throttling.

**Trade-offs:**
- **Chosen now:** Simple polling outbox, single queue, DB-backed auth/key checks, per-request transaction. Great for correctness and a ~100/min target.
- **Needed at 100k/min:** Batch claiming, caching for auth/key checks, partitioning, per-channel queues, provider rate limiting, backpressure.
- **Limitations:** Current defaults (`rateLimit: 1000/min`, `dailyQuota: 10000/day`, relay 10/3s, worker concurrency 5) cap throughput by orders of magnitude.

---

### Q11.2 — How would you handle backpressure when providers are slower than ingestion?

**Interview-ready answer:**
"Right now the backpressure is implicit: the relay claims at most 10 events per 3 seconds and the worker has bounded concurrency, so a slow provider causes BullMQ's waiting set to grow while PostgreSQL holds `PENDING` outbox rows. There's no feedback from queue depth to the API, so ingestion keeps accepting requests until project `rateLimit`/`dailyQuota` kicks in. For a real production system I'd add explicit backpressure: monitor BullMQ queue depth and oldest-job age, enforce per-channel worker rate limits and concurrency caps, reject or shed load at the API with 429/503 when the queue exceeds a threshold, and add circuit breakers per provider so a failing provider doesn't consume all worker slots."

**Codebase reference:**
- `src/relays/outbox.relay.js:6-7,140-152` — `MAX_EVENTS_PER_CYCLE`, `RELAY_PUBLICATION_CONCURRENCY`.
- `src/workers/notification.worker.js:49-53` — `concurrency`, `lockDuration`.
- `src/middlewares/rateLimit.middleware.js`, `prisma/schema.prisma:53-54` — quotas.

**Deeper explanation:**
Backpressure is about preventing unbounded queues from turning a slow dependency into a system-wide outage. In a queue-based architecture, the queue *absorbs* bursts but does not create infinite capacity — memory, Redis disk, and end-to-end latency degrade as depth grows. The key metrics are queue length, oldest waiting job age, active job count, and provider error/latency rate. Notice that the current `MAX_EVENTS_PER_CYCLE` caps relay-to-queue flow, not API-to-database flow, so the outbox table itself is the shock absorber today.

**Follow-up questions (with answers):**
- **Q: Does `MAX_EVENTS_PER_CYCLE = 10` provide backpressure?**
  A: Only between PostgreSQL and BullMQ, and it's fixed, not adaptive. Docs describe it as backpressure, but a fixed rate limit doesn't react to worker slowness — if the worker stalls, BullMQ's backlog still grows at up to ~200 events/min per relay.
- **Q: What about per-channel isolation?**
  A: Not implemented — all four types go to `'notification-queue'`. A slow or broken SMS/PUSH placeholder provider (each sleeps 1000ms) competes with email jobs in the same queue. Separate queues per channel with independent worker pools would isolate them **[Proposed]**.

**Trade-offs:**
- **Chosen:** Fixed relay cap + queue backlog as buffer.
- **Alternatives:** Adaptive poll rate based on queue depth, token-bucket API admission control, per-channel queues and workers, Kafka with consumer lag-based throttling.
- **Limitations:** No queue-depth metrics or admission control; single shared queue; no provider circuit breakers.

---

### Q11.3 — What are the main limitations of the current architecture?

**Interview-ready answer:**
"I'd group them into four buckets. **Correctness gaps:** no ingest idempotency; no Redis publish reconciliation for `PUBLISHED` events; `PROCESSING` has no DB lease/reaper; no provider outcome lookup for Resend; mock provider state is process-local. **Throughput ceilings:** relay hardcoded at 10 events / 3s and 3 concurrent publishes; worker concurrency 5; API key and rate-limit DB/Redis calls on every request; `Notification.projectId`-only index. **Operational gaps:** hardcoded relay config, no structured metrics or alerting, no DLQ or replay, no per-channel queues, intermittent Prisma transaction-start errors observed in the benchmark, and test/docs drift (dead columns, incorrect claims in `docs/IMPLEMENTATION_SUMMARY_FINAL.md`). **Security/product gaps:** no caching with invalidation, no key scopes/expiry, `User.status` and `Project.status` not fully enforced in all paths, broken Zod error handling and missing `AppError` import, and placeholder SMS/PUSH/Webhook providers with payload field mismatches."

**Codebase reference:**
- Across `src/`, `prisma/schema.prisma`, `docs/benchmark/100-notification-per-minute.md`, `test/`.

**Deeper explanation:**
Being able to list your own system's limitations precisely is one of the strongest signals in a project-based interview. It shows you actually built and debugged it rather than copying a design doc. I'd prioritize fixes in this order: (1) correctness bugs that return 500 instead of 400 (`validate.middleware.js`, `notification.controller.js`), (2) SMS/PUSH payload mismatch, (3) reconciliation sweeper and `processing_started_at` lease or BullMQ lock tuning, (4) batch claiming + configurable constants, (5) indexes and metrics.

**Follow-up questions (with answers):**
- **Q: Which single change gives the best correctness-per-effort ratio?**
  A: Fixing the Zod `.errors` → `.issues` line and importing `AppError` in `notification.controller.js` — two tiny fixes that eliminate spurious 500s. For architectural correctness, a reconciliation sweeper for stale `PENDING`/`PROCESSING` notifications and `PUBLISHED` outbox events with no terminal notification is the highest-value addition.
- **Q: If you could redesign one thing from scratch, what would it be?**
  A: I'd make the worker's `provider_outcome` ledger a first-class table (`provider_attempts` with a stable `request_key`) written *before* calling the provider, and add a reconciliation loop that polls ambiguous outcomes. That would turn `DELIVERY_UNKNOWN` from a dead end into a resolvable state.

**Trade-offs:**
- **Chosen (implicitly):** Optimize for a clear, demonstrable 100/min pipeline with strong DB atomicity.
- **Cost:** Redis and provider failure modes need manual/reconciliation handling; performance work is deferred.

---

## 12. Security, Rate Limiting and Production Readiness

### Q12.1 — Compare the two rate limiters and their failure modes.

**Interview-ready answer:**
"`authRateLimit(type)` protects `/register`, `/login`, and `/refresh` with configurable per-IP and, for login, per-email limits in a 60-second window. It hashes IP and normalized email into Redis keys with SHA-256 (first 16 hex chars), and increments atomically with a Lua script so the TTL is always set. If Redis fails, development mode falls back to a process-local `Map` and fails open; production returns 503 fail-closed. `rateLimiterMiddleware` protects the notification POST and list routes using `Project.rateLimit` (default 1000/min) and `Project.dailyQuota` (default 10000/day) with keys `rate_limit:${projectId}:minute` and `:daily`, using separate `INCR` and `EXPIRE` calls and forwarding errors to `next(error)` → 500. Notably `GET /api/notifications/:notificationId` isn't rate-limited at all."

**Codebase reference:**
- `src/middlewares/authRateLimit.middleware.js:6-208`, `src/middlewares/rateLimit.middleware.js:4-41`, `src/routes/auth.routes.js:53,82,108`, `src/routes/notification.route.js:12-14`.

**Deeper explanation:**
The two limiters protect different threat models: auth limits defend against credential stuffing and brute force, where fail-open is dangerous and email-level limits stop distributed IP attacks against one account; project limits defend API keys against abuse and enforce per-tenant quotas. The Lua script vs `INCR`+`EXPIRE` difference is a real correctness gap in the project limiter, and the `NODE_ENV !== 'production'` dev fallback means a misconfigured deployment silently loses distributed auth protection. Also, auth limits are applied *before* Zod validation (line order in `auth.routes.js`), so malformed requests still consume quota — good for abuse resistance.

**Follow-up questions (with answers):**
- **Q: Why hash the IP and email in Redis keys?**
  A: It avoids storing raw PII in Redis (useful if Redis dumps or backups leak) and prevents invalid characters in key names; 16 hex chars of SHA-256 (64 bits) keeps collision probability negligible at this scale.
- **Q: What happens when `NODE_ENV` is unset in production?**
  A: `IS_DEVELOPMENT` is true, so auth limiting fails open to an in-memory map per API replica — an attacker can bypass the limit by spreading requests across replicas. Set `NODE_ENV=production` explicitly **[Gap]**.
- **Q: Are there `Retry-After` or `X-RateLimit-*` headers?**
  A: No — both limiters just return JSON messages with 429. Adding standard headers would help well-behaved clients.

**Trade-offs:**
- **Chosen:** Atomic Lua fixed-window for auth; simple non-atomic counters for projects.
- **Alternatives:** Sliding-window or token bucket for both, Redis Cell (`CL.THROTTLE`), or API-gateway-level rate limiting.
- **Limitations:** Non-atomic project counters, boundary bursts, no rate-limit headers, missing single-notification route limit, dev fallback footgun.

---

### Q12.2 — What security measures are implemented at the HTTP layer, and what's missing?

**Interview-ready answer:**
"I use `helmet()` for standard security headers, `cors()` for CORS, `morgan('dev')` for request logging, and `express.json()` for body parsing in `src/app.js`. Authentication uses Argon2id password hashing, a 32-byte minimum HS256 JWT secret with issuer/audience checks, 32-byte opaque refresh tokens stored only as SHA-256 hashes, and SHA-256-hashed API keys with unique `keyHash` indexes. Ownership is checked in the project and API-key controllers by adding `userId` to the query. The `User`, `Project`, and `APIKey` status fields are checked where relevant. Missing pieces include an unrestricted `cors()` (allows any origin), raw error messages in `errorHandler`, no `User.status` check in authentication, no session revocation for issued access tokens, and no request ID or audit logging."

**Codebase reference:**
- `src/app.js:17-20`, `src/middlewares/error.middleware.js`, `src/middlewares/auth.middleware.js`, `src/middlewares/apiKey.middleware.js`, `src/services/token.service.js`, `src/services/password.service.js`.

**Deeper explanation:**
Security is layered: transport/HTTP headers (Helmet), identity (JWT + opaque refresh + API keys), credential storage (Argon2id for passwords, SHA-256 for high-entropy tokens), authorization (ownership predicates), and abuse control (rate limiters). The weakest links are configuration and completeness: `cors()` with no origin allowlist permits any website to make credentialed calls if a user's token is in a browser; and `errorHandler` returning `err.message` can expose SQL/Prisma details.

**Follow-up questions (with answers):**
- **Q: Why is `cors()` with no options risky?**
  A: By default it reflects any `Origin` with `Access-Control-Allow-Origin: *`. For a dashboard API using bearer tokens this isn't automatically catastrophic (tokens aren't cookies), but combined with browser-based token storage it widens the XSS/CSRF attack surface. An explicit origin allowlist is better.
- **Q: Are API keys scoped or expiring?**
  A: No. Every key has full access to its project's notification endpoints and never expires unless manually revoked or its project is disabled.
- **Q: Is there protection against replay of `POST /api/notifications`?**
  A: Only rate limits; no idempotency key or nonce. A captured API key can replay requests until revoked.

**Trade-offs:**
- **Chosen:** Pragmatic Express security defaults + strong credential hashing + DB-backed revocation.
- **Alternatives:** Origin allowlist, rate/scope/expiry per API key, mTLS, API gateway with WAF, audit log of sensitive actions.
- **Limitations:** Open CORS, verbose errors, no audit trail, no MFA, no `User.status` enforcement.

---

### Q12.3 — How are secrets and sensitive data handled, and what would you improve for production?

**Interview-ready answer:**
"Secrets come from `.env` via `dotenv`: `DATABASE_URL`, `REDIS_URL`, `JWT_ACCESS_SECRET`, `EMAIL_PROVIDER`, and for Resend `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. `token.service.js` refuses to start if `JWT_ACCESS_SECRET` is missing or under 32 bytes. `loadEmailProviderConfig()` in `src/config/email.config.js` validates `EMAIL_PROVIDER` and requires the Resend key and from-address when that provider is selected. Plaintext API keys and refresh tokens are returned to the client once and never stored; only hashes go in PostgreSQL. Sensitive values don't appear in Redis rate-limit keys because those are SHA-256-hashed. For production I'd add a startup config validation module that checks every required variable in every process, structured redacting logs, secret rotation support (JWT `kid` with grace period), and proper secret injection instead of `.env` files."

**Codebase reference:**
- `.env.example`, `src/config/email.config.js`, `src/services/token.service.js:5-17`, `src/services/password.service.js`, `src/services/apikey.service.js`, `src/middlewares/authRateLimit.middleware.js:30-32`.

**Deeper explanation:**
A notable operational subtlety: `token.service.js` throws at module import time if `JWT_ACCESS_SECRET` is missing or short — so the API process fails fast at startup, which is good. But BullMQ's `Queue` and `Worker` connections pass `{ url: process.env.REDIS_URL }`, which is `undefined` if unset; ioredis then falls back to localhost defaults rather than failing loudly. Also, `emailProviderConfig` and the Resend client are lazily cached in module state, so changing `EMAIL_PROVIDER` or `RESEND_API_KEY` requires a process restart.

**Follow-up questions (with answers):**
- **Q: Are notification payloads logged anywhere?**
  A: The API uses `morgan('dev')` (method, path, status, latency — not bodies). The mock email provider logs `"Mock email sent for notification <id>"` and optionally appends `{ requestIdentity, outcome, pid, timestamp }` to `MOCK_PROVIDER_REQUEST_LOG`, not the payload. No payload content is logged by the worker or relay.
- **Q: How would you rotate `JWT_ACCESS_SECRET` with zero downtime?**
  A: Add a `kid` header to issued tokens and verify against a map of `{ currentSecret, previousSecret }` during a grace window equal to `ACCESS_TOKEN_EXPIRY` (15 min), then drop the old secret.
- **Q: What about encrypting `Notification.payload` at rest?**
  A: Not implemented. Payloads can contain PII (email addresses, phone numbers, webhook data), so for a production SaaS I'd consider column-level encryption or at least strict retention/deletion policies.

**Trade-offs:**
- **Chosen:** Env-based config, fail-fast JWT secret check, hash-only storage of credentials.
- **Alternatives:** AWS Secrets Manager/Vault, KMS envelope encryption for payloads, short-lived dynamically issued credentials.
- **Limitations:** `.env` file handling, no config validation in relay/worker, no secret rotation grace period, payload at rest unencrypted.

---

### Q12.4 — What does "production readiness" look like for NotifyX today?

**Interview-ready answer:**
"Honestly, it's partially ready. What's solid: three independent processes with signal handlers and cleanup, DB-backed durable outbox, atomic claim and deterministic job IDs, bounded worker concurrency, Argon2id + hashed tokens/keys, auth and project rate limiting with fail-closed production behavior on auth, and a JSON relay-cycle log line. What's not ready: hardcoded relay constants, no structured metrics or alerting, no dead-letter queue or reconciliation sweeper, no readiness/liveness checks beyond a static `/health` and `/test-db`, no TLS/termination or origin allowlist configured in code, two known 500-instead-of-400 bugs, placeholder providers for SMS/PUSH/Webhook, and an unresolved intermittent Prisma transaction-start error under load. I would not claim it's fully production-ready without addressing those."

**Codebase reference:**
- `src/server.js:11-36`, `src/relay.js`, `src/worker.js`, `src/relays/outbox.relay.js:20-21,228-252`, `src/middlewares/error.middleware.js`, `src/middlewares/validate.middleware.js`, `docs/benchmark/100-notification-per-minute.md`.

**Deeper explanation:**
A useful production-readiness checklist: (1) config validation in all three processes, (2) liveness and readiness probes that check DB and Redis/BullMQ, (3) structured logs with correlation IDs, (4) metrics and alerts on queue depth, outbox `PENDING`/`CLAIMED` age, `DELIVERY_UNKNOWN` rate, and terminal-persistence failures, (5) DLQ and manual replay, (6) reconciliation sweeper, (7) retention/cleanup for BullMQ completed jobs and old `Notification`/`OutboxEvent` rows, (8) loading tests and connection-pool tuning, (9) fixing known 500 bugs and provider payload mismatches. I can speak to which of these exist and which are **[Proposed]**.

**Follow-up questions (with answers):**
- **Q: Is `/health` a good readiness probe?**
  A: No — `src/server.js:11-13` always returns `{ status: 'OK' }` without checking PostgreSQL or Redis. `/test-db` calls `prisma.$connect()` and returns 500 on failure, which is a better DB probe, but neither covers BullMQ/Redis or relay/worker liveness.
- **Q: How would you alert on stuck notifications?**
  A: Alert when `OutboxEvent` has `PENDING`/`CLAIMED` rows older than, say, 5 minutes, when BullMQ `waiting`/`failed` counts grow, or when `Notification` rows sit in `PROCESSING` past the lock duration. `scripts/monitor-backlog.js` is a manual 10-second snapshot of notification statuses — a starting point, not an alerting system.

**Trade-offs:**
- **Chosen:** Minimal built-in observability (console logs + one JSON cycle summary + manual monitor script) to keep the project focused.
- **Alternatives:** Prometheus `prom-client`, OpenTelemetry tracing across API→relay→worker→provider, a dead-letter UI, automated reconciliation cron.
- **Limitations:** No alerting, no correlation IDs, no DLQ, no automated recovery of terminal-persistence failures.

---

## 13. Debugging, Monitoring and Observability

### Q13.1 — What observability exists today, and how would you instrument the pipeline?

**Interview-ready answer:**
"Today I have four sources of visibility. The API uses `morgan('dev')` for request lines and `errorHandler` prints `err.stack`. The relay emits one structured JSON line per cycle via `logCycleSummary()` — `type: 'relay_cycle'`, fetch/claim/BullMQ/published-update timings, `candidatesFetched`, `claimedCount`, `successes`, `failures`, and `totalCycleDurationMs` — plus a log line when `reclaimStaleClaims()` revokes stale claims. The worker logs `completed`, `failed` (after exhausting attempts), `error`, and terminal-persistence failures. And `scripts/monitor-backlog.js` prints `Notification` status counts every 10 seconds. For production instrumentation I'd add correlated request/notification IDs propagated from API → outbox → job → worker → provider, Prometheus metrics for outbox age, queue depth, provider outcome counts and latency histograms, and alerts on `DELIVERY_UNKNOWN` spikes and stale `CLAIMED`/`PROCESSING` rows."

**Codebase reference:**
- `src/relays/outbox.relay.js:20-22,67-69,203-225`, `src/workers/notification.worker.js:55-102`, `src/middlewares/error.middleware.js`, `src/app.js:19`, `scripts/monitor-backlog.js`, `scripts/load-test.js`.

**Deeper explanation:**
The relay's cycle summary is the most useful built-in diagnostic: because it separates `fetchDurationMs`, claim durations, BullMQ push duration, and Postgres `PUBLISHED` update duration, you can tell whether a slowdown is in the `SELECT`, the conditional claim updates, Redis, or the DB update. What's missing is the worker's perspective (provider latency and outcome distribution) and any long-lived lag metric on the outbox.

**Follow-up questions (with answers):**
- **Q: How do you tell whether a notification was actually delivered?**
  A: Query `Notification.status`, `provider_outcome`, `provider_outcome_at`, and `lastError` via `GET /api/notifications/:notificationId` or directly in PostgreSQL. `SENT` + `DEFINITIVE_SUCCESS` is confirmed; `DELIVERY_UNKNOWN` means uncertain; `FAILED` + `DEFINITIVE_FAILURE` means the provider rejected it. Note `SAFE_FIELDS` in `notification.service.js` exposes these fields in the API response but hides `attempts`, `provider_request_key`, and `processing_started_at`.
- **Q: Can you trace one notification across all three processes today?**
  A: Partially — you can correlate on `notification.id` / `entity_id` / `outboxEventId` across the `relay_cycle` JSON logs, worker logs, and the database, but there's no correlation/request ID header or structured log context, so it's manual grep work.

**Trade-offs:**
- **Chosen:** Lightweight console/JSON logging, no external telemetry dependency.
- **Alternatives:** Pino structured logger with `asyncLocalStorage` correlation IDs, OpenTelemetry spans for provider calls, Prometheus + Grafana dashboards.
- **Limitations:** No metrics endpoint, no tracing, no alerting, unredacted stack traces on errors.

---

### Q13.2 — A user says "my notification never arrived." Walk me through your debugging procedure.

**Interview-ready answer:**
"I'd trace the notification by ID through each stage of the pipeline in order. First, query `Notification` and its `OutboxEvent` by `entity_id` in PostgreSQL: does the row exist at all? If not, the API never committed — check the API logs, `x-api-key` status, project status, and rate-limit 429s. If it exists with `status = PENDING`, check `OutboxEvent.status`: `PENDING` means the relay hasn't claimed it (is the relay process running? check `relay_cycle` JSON logs for `candidatesFetched`/`claimedCount` and errors); `CLAIMED` means a relay claimed it and may have crashed before `PUBLISHED` — it will recover after the 10-minute lease via `reclaimStaleClaims()`; `PUBLISHED` means a BullMQ job was added. Next, check BullMQ job state for job ID equal to `outboxEvent.id` — is it waiting, active, delayed, or failed? If `Notification.status = PROCESSING`, check `provider_outcome`: `DEFINITIVE_SUCCESS` with `PROCESSING` means we hit `SENT_PERSISTENCE_PENDING` and a DB failure is blocking `SENT`. If `DELIVERY_UNKNOWN`, the provider outcome is ambiguous and I'd check `MOCK_PROVIDER_REQUEST_LOG` or the Resend dashboard for that `idempotencyKey`. If `FAILED`, `lastError` tells me why. Finally, check `config/email.config.js` and `.env` for `EMAIL_PROVIDER` and Resend credentials, and verify whether the payload matched the provider's required fields — especially for SMS/PUSH where validation and provider field names disagree."

**Codebase reference:**
- `prisma/schema.prisma:73-110`, `src/relays/outbox.relay.js:20-22,203-225`, `src/workers/notificationJobProcessor.js`, `src/workers/notification.worker.js:57-100`, `src/providers/email.provider.js`, `src/providers/sms.provider.js`, `src/providers/push.provider.js`, `src/services/notification.service.js:105-124`.

**Deeper explanation:**
Debugging an asynchronous pipeline is essentially a state-machine bisection: each persisted status narrows which hop failed. The reason I check `OutboxEvent.status` separately from `Notification.status` is that they're written by different processes: the API writes both as `PENDING`, the relay updates only `OutboxEvent`, and the worker updates only `Notification`. A mismatch between them is the key signal — for example `OutboxEvent = CLAIMED` with a 15-minute-old `claimed_at` points to a relay crash; `OutboxEvent = PUBLISHED` with `Notification = PENDING` and no BullMQ job points to Redis data loss.

**Follow-up questions (with answers):**
- **Q: What would you look for in `relay_cycle` logs?**
  A: `failures > 0` with `console.error('Failed to publish outbox event ...')` indicates Redis/DB errors on publish; `avgBullmqMs` rising indicates Redis latency; `claimedCount` stuck at 0 with `candidatesFetched = 50` would suggest repeated claim contention (another relay is winning) or lease issues; `"Revoked N stale outbox claims"` indicates a relay crashed or was killed while holding claims.
- **Q: How could you reproduce a controlled failure locally?**
  A: The mock email provider has env switches: `MOCK_PROVIDER_OUTCOME=UNKNOWN`, `MOCK_PROVIDER_FAIL_ATTEMPTS=2`, `MOCK_PROVIDER_DELAY_MS`, and `MOCK_PROVIDER_REQUEST_LOG` to record `(requestIdentity, outcome, pid, timestamp)` across worker restarts. `EMAIL_PROVIDER=mock` avoids calling Resend. That's how you can test retries, unknown outcomes, and duplicate provider invocations.
- **Q: What if `Notification.status = PENDING` but no `OutboxEvent` exists?**
  A: That should be impossible through the API because of the atomic transaction — if you see it, someone inserted/updated the row outside the service or a migration corrupted data. That's a good "know your invariants" answer.

**Trade-offs:**
- **Chosen:** Manual correlated inspection using DB status + deterministic IDs + log lines.
- **Alternatives:** A `/debug/notification/:id` admin endpoint that joins notification, outbox, BullMQ job, and provider lookup; log aggregation by `notificationId`.
- **Limitations:** No unified trace view; no alerting; no admin replay endpoint.

---

### Q13.3 — How is the backend tested, and what are the gaps in the test suite?

**Interview-ready answer:**
"`npm test` runs Node's built-in test runner (`node --test test/*.test.js`) — 141 tests, 139 passing and 2 skipped locally because they require `NOTIFYX_REDIS_TEST_URL`. The suite covers controllers and services with mocked Prisma: notification creation validation and transactional writes, notification get/list pagination and cursor validation, project CRUD and ownership, API-key listing/revocation/rotation and ownership, auth config and email provider behavior, the provider contract, `notificationJobProcessor` crash/recovery paths, and relay concurrency helpers. The gaps are significant: the crash harness scripts (`test/process-crash-harness.mjs`, `test/harness-*.mjs`, `relay-crash-preload.mjs`) are partially unfinished — `test/harness-verification.mjs` calls `terminate` with reversed arguments and calls a nonexistent `waitForExit` — and `test/relay-concurrency.test.js` tests a *copied* `runWithConcurrency` implementation rather than importing the relay's real helper, which is why the real bug on task failure isn't caught. There are no end-to-end integration tests against real PostgreSQL + Redis in the default `npm test` run."

**Codebase reference:**
- `package.json:12`, `test/*.test.js`, `test/process-crash-harness.mjs`, `test/harness-verification.mjs`, `test/relay-concurrency.test.js:4-25`, `test/relay-duplicate-publication.test.js:5-7`, `scripts/load-test.js`.

**Deeper explanation:**
Unit tests with mocked Prisma are great for fast feedback on validation logic, ownership checks, and the job processor's state transitions — `test/notificationJobProcessor.test.js` is particularly strong on `SENT_PERSISTENCE_PENDING` and crash-recovery behavior. But mocks can't catch real concurrency, transaction isolation, or Prisma SQL issues; the benchmark's intermittent `Transaction API error` is exactly the kind of thing mocks won't reveal. Testing the actual relay process crash points (before claim, after claim, after `queue.add`, before `PUBLISHED`) requires real Postgres + Redis and deterministic injection hooks.

**Follow-up questions (with answers):**
- **Q: Why does `relay-duplicate-publication.test.js` skip by default?**
  A: It needs an isolated Redis URL (`NOTIFYX_REDIS_TEST_URL`) because it calls `queue.obliterate({ force: true })` — running against a shared/dev Redis would destroy real queues. That's a responsible guard.
- **Q: Which tests would you add first?**
  A: (1) Integration test of `claimEvent()` with two concurrent relays against real Postgres; (2) crash-injection tests at each relay step using the preload hooks; (3) a real test calling the relay's exported `runWithConcurrency` (or refactoring it into its own module) with failing tasks; (4) end-to-end email test with `EMAIL_PROVIDER=mock` + `MOCK_PROVIDER_REQUEST_LOG` verifying no duplicate `requestIdentity` success lines.

**Trade-offs:**
- **Chosen:** Fast unit tests with mocked Prisma plus manual/load-test verification.
- **Alternatives:** Testcontainers for ephemeral Postgres/Redis in CI, property-based tests for state transitions, chaos testing with process kills.
- **Limitations:** No CI integration suite, broken harness file, copied helper in concurrency test, no real crash-recovery verification in `npm test`.

---

## 14. Difficult Interviewer Follow-ups and Architectural Trade-offs

### Q14.1 — "Why not just call `queue.add()` directly from the Express controller? The outbox and relay look like over-engineering."

**Interview-ready answer:**
"For a toy project, direct enqueue is absolutely fine, and I'd agree it's simpler. The reason I added the outbox is the failure mode where PostgreSQL commits the `Notification` row but `queue.add()` fails — Redis down, network blip, process crash between the two calls. With direct enqueue, that notification exists in my database, the client got a 201, and nobody will ever send it. There's no transaction across PostgreSQL and Redis to roll it back. The outbox turns that cross-system dual write into one local transaction: I write `Notification` and `OutboxEvent` together, and the relay retries publishing until it succeeds. The cost is an extra table, an extra process, and up to 3 seconds of latency. For a system where 'accepted means eventually delivered' matters, I think that trade is worth it; if losing an occasional notification were acceptable, I'd drop the outbox."

**Codebase reference:**
- `src/services/notification.service.js:126-153`, `src/relays/outbox.relay.js`, `src/controllers/notification.controller.js:8-22`.

**Deeper explanation:**
This is the fundamental reason outbox patterns exist. A common interviewer trap is to suggest "just wrap it in a try/catch and retry `queue.add()`" — that doesn't work because a crash or timeout after the DB commit leaves no in-process state to retry from, and retrying from the controller after a client disconnect isn't reliable. The durable outbox row is the *recoverable* retry state. Another counter-argument is "use Redis transactions" — but a Redis `MULTI` can't include a PostgreSQL commit.

**Follow-up questions (with answers):**
- **Q: Doesn't the outbox just move the dual-write problem to the relay (`queue.add` + mark `PUBLISHED`)?**
  A: It moves it to a *safe* place. The relay's two steps are made idempotent by `jobId = outboxEventId` and lease-based re-claiming, so retrying after any crash produces the same single job. In the API path, retrying `queue.add()` can't be made safe without a durable record — which is exactly what the outbox is.
- **Q: How much latency does the outbox add?**
  A: `POLL_INTERVAL_MS = 3000` on average ~1.5s, up to 3s, before the job is enqueued, plus provider time. That's the explicit price of durability; `LISTEN/NOTIFY` wake-ups or a shorter poll interval would reduce it.

**Trade-offs:**
- **Chosen:** Outbox + relay — correctness over minimal latency/complexity.
- **Alternatives:** Direct enqueue with a best-effort reconciliation query over recent `PENDING` notifications, or Postgres-native queue polling without Redis.
- **When another approach is better:** Low-value fire-and-forget telemetry where loss is acceptable, or very low-latency requirements where a WAL-tailing CDC outbox is preferred.

---

### Q14.2 — "You claim duplicate prevention. Prove it — what are the exact failure cases where a user still gets two messages?"

**Interview-ready answer:**
"I can list them honestly. First, at ingest there's no idempotency key, so if a client's POST times out after commit and it retries, that's two `Notification` rows and two sends. Second, if a worker calls a provider and crashes before recording any outcome, BullMQ redelivers and calls the provider again — Resend deduplicates on `idempotencyKey: notification.id`, but the mock provider's in-memory map is wiped on restart, and SMS/PUSH/WEBHOOK placeholders have no idempotency at all. Third, if a relay's lease expires while it's still alive (clock skew or a long stall) and a second relay publishes, `jobId` prevents a second *job*, so that case is covered. Fourth, if Redis is flushed after `job.updateData()` recorded `DEFINITIVE_SUCCESS` and before `Notification.provider_outcome` was committed, the DB has no memory of success. So my honest answer is: duplicate *enqueue* is prevented robustly; duplicate *provider calls* are prevented in the common paths but not all paths."

**Codebase reference:**
- `src/services/notification.service.js:126-153`, `src/relays/outbox.relay.js:82-107`, `src/workers/notificationJobProcessor.js:85-116`, `src/providers/email.provider.js:58-59,179`, `src/providers/sms.provider.js`, `src/providers/push.provider.js`, `src/providers/webhook.provider.js`.

**Deeper explanation:**
Interviewers love this question because "exactly-once" is often asserted loosely. The correct framing is to enumerate the side-effect boundary and show where idempotency keys actually exist. In NotifyX, the stable request identity is `notification.id`; passing it as `idempotencyKey` to Resend is the only cross-system deduplication that survives a provider call. Everything else is local-state deduplication (DB status, job data, deterministic job ID).

**Follow-up questions (with answers):**
- **Q: What would you implement to close the ingest gap?**
  A: Require an `Idempotency-Key` header on `POST /api/notifications`, store `SHA-256(projectId + key)` in a unique column with the resulting `Notification.id`, and inside the same transaction return the existing notification on conflict instead of creating a new one. That makes client retries safe.
- **Q: What would you implement to close the provider gap for non-email channels?**
  A: Require each channel provider to expose `supportsIdempotency` and `requestIdentity` semantics (e.g., Twilio's idempotency or a client-generated message ID), plus a `provider_attempts` ledger written before the call.

**Trade-offs:**
- **Chosen:** Stable `notification.id` as idempotency identity, no ingest dedup.
- **Alternatives:** Full idempotency-key table, per-provider request IDs persisted before calls, exactly-once-capable brokers (still can't solve the external provider hop).
- **Limitations:** Duplicate delivery remains theoretically possible on crash windows and non-idempotent placeholder providers.

---

### Q14.3 — "If you had one day to improve this codebase, what would you fix first?"

**Interview-ready answer:**
"First, the two bugs that turn client errors into 500s: `validate.middleware.js` using `error.errors` instead of `error.issues` for Zod v4, and `notification.controller.js` throwing `AppError` without importing it. Those are ten-minute fixes with immediate correctness impact. Second, the SMS/PUSH payload field mismatch between `createNotification()` validation and the placeholder providers, so those channels don't fail on valid requests. Third, I'd fix `runWithConcurrency()` so one failed publish doesn't abort the cycle or leave unhandled rejections, and make the relay constants env-driven. Fourth, I'd add a reconciliation sweeper for stale `PENDING`/`PROCESSING` notifications and `PUBLISHED` outbox events with no terminal status, plus a dead-letter path. That sequence is: fix broken behavior, then fix reliability gaps, then add observability."

**Codebase reference:**
- `src/middlewares/validate.middleware.js:29-32`, `src/controllers/notification.controller.js:1,49,61,68`, `src/services/notification.service.js:110-119`, `src/providers/sms.provider.js:9-10`, `src/providers/push.provider.js:9-10`, `src/relays/outbox.relay.js:24-44,200`, `src/workers/notification.worker.js:94-99`.

**Deeper explanation:**
Prioritizing by impact-per-effort is a valuable interview signal: correctness bugs first (wrong HTTP status, broken error handling), then silent failures (reconciliation, concurrency helper), then performance/scalability. Notice that the "flashy" scalability work (100k/min, Kafka, partitioning) comes last — because at current scale the system's real risks are correctness and observability, not raw throughput.

**Follow-up questions (with answers):**
- **Q: What about the intermittent Prisma transaction-start error from the benchmark?**
  A: I'd investigate that too, but I wouldn't claim a fix without evidence. I'd start by separating Prisma connection pools per process/role (the benchmark doc mentions app names were configured), checking pool size vs. concurrent API requests, and adding metrics on transaction wait time before changing pool parameters blindly.
- **Q: Would you migrate off Prisma to raw SQL for performance?**
  A: No, not as a first move. Prisma's interactive transaction overhead is manageable at ~100/min, and the conditional claim is already raw SQL where needed. If profiling showed Prisma query generation or connection management as the bottleneck at high RPS, I'd consider `prisma.$executeRaw` for hot paths or a lighter driver, but only with measurements.

**Trade-offs:**
- **Chosen:** Incremental hardening of the existing architecture.
- **Alternatives:** Rewrite the relay with `FOR UPDATE SKIP LOCKED` and batch claiming in the same pass; replace mock/placeholder providers with real adapters.
- **Limitations:** A one-day pass won't solve ingest idempotency or full production observability.

---

### Q14.4 — "Why do you mix Prisma ORM with raw SQL in the relay? Isn't that inconsistent?"

**Interview-ready answer:**
"It's intentional division of labor. Prisma is great for typed CRUD and interactive transactions in the API and worker — creating `Notification` + `OutboxEvent` atomically, reading notifications, updating statuses. The one thing I need in the relay is a single atomic conditional `UPDATE ... RETURNING *` with an explicit `WHERE` on status and lease expiry, and Prisma's fluent API doesn't return the updated rows from `updateMany`. So I dropped to parameterized `$queryRaw` for `claimEvent()` and the `SELECT ... LIMIT 50` fetch, while keeping Prisma for `reclaimStaleClaims()` and the `PUBLISHED` update. That's not inconsistency; it's using the right tool for a specific PostgreSQL primitive."

**Codebase reference:**
- `src/relays/outbox.relay.js:55-93,117-124,172-181`, `src/services/notification.service.js:126-153`.

**Deeper explanation:**
The underlying PostgreSQL primitive is `UPDATE ... WHERE ... RETURNING *`, which combines compare-and-swap with fetching the claimed row in one round trip and one lock acquisition. Prisma added `updateManyAndReturn` in newer versions, so it may be possible to express this without raw SQL today — but the raw SQL is explicit, parameterized via tagged template literals, and makes the locking/lease conditions crystal clear to a reviewer.

**Follow-up questions (with answers):**
- **Q: How do you know your raw SQL is safe from injection?**
  A: `$queryRaw` with tagged template literals binds `${outboxEventId}` and `${staleBefore}` as query parameters; only `$queryRawUnsafe` interpolates raw strings. `fetchAvailableEventsRaw()` has no interpolated values.
- **Q: Why cast `"status"::text`?**
  A: To compare the PostgreSQL enum column with a string literal without a type error in raw SQL. The trade-off is losing enum checking at the SQL layer, so I keep the string values aligned with `OutboxStatus`.

**Trade-offs:**
- **Chosen:** Prisma for CRUD/transactions, parameterized raw SQL for atomic claim.
- **Alternatives:** All raw SQL via `pg` (maximum control, loses typed client), Prisma's `updateManyAndReturn` (if available in the pinned version), `FOR UPDATE SKIP LOCKED` batch claim.
- **Limitations:** Two query styles to maintain; enum cast in raw SQL; schema drift risk with hand-written migration indexes.

---

### Q14.5 — "Your docs claim features the code doesn't have. How do you defend that in an interview?"

**Interview-ready answer:**
"I'd own it directly rather than defend the stale docs. The design docs in `docs/` describe an earlier revision of the outbox/worker — for example, periodic reclamation every 30 cycles, worker-side `OutboxEvent` updates, and `delay_until`-based retry — while the current source has per-cycle reclamation, relay-side `PUBLISHED` marking, and BullMQ-based retries. When I prepare for an interview I verify against `src/` and `prisma/schema.prisma`, not the summary docs, and I explicitly separate what's implemented from what's proposed. In practice this is a lesson about documentation drift: design notes should be treated as historical context, and the code plus tests are the contract. If I were maintaining this repo properly, I'd update or archive the stale docs and add the missing reconciliation features rather than let the docs overstate the guarantees."

**Codebase reference:**
- `docs/IMPLEMENTATION_SUMMARY_FINAL.md`, `docs/ADVERSARIAL_FINDINGS.md`, `docs/CODE_REVIEW_FINDINGS.md` vs. `src/relays/outbox.relay.js`, `src/workers/notification.worker.js`, `src/workers/notificationJobProcessor.js`, `prisma/schema.prisma`.

**Deeper explanation:**
This question tests engineering maturity more than architecture. Claiming "exactly-once delivery" because a doc says so is an instant red flag when the interviewer opens `notificationJobProcessor.js` and sees no `OutboxEvent` writes. Being able to say "here's what the code does, here's what the docs used to describe, here's the gap, and here's how I'd close it" demonstrates that you understand your own system at the implementation level.

**Follow-up questions (with answers):**
- **Q: Which doc claim is the most dangerous to believe?**
  A: "Exactly-once delivery" — because it hides the real ambiguity of provider timeouts and can lead to unsafe product assumptions (e.g., billing per notification without checking `provider_outcome`). The second most dangerous is that `delay_until`/`attempts` on `OutboxEvent` are used for retry/backoff, when retries actually live only in BullMQ.
- **Q: What would you do to prevent future drift?**
  A: Generate architecture docs from code where possible, put contract tests on documented guarantees (e.g., a test asserting no duplicate provider calls on `SENT_PERSISTENCE_PENDING`), and mark historical design docs with a date and "superseded by" pointer.

**Trade-offs:**
- **Chosen:** Acknowledge drift, ground answers in source.
- **Alternatives:** Rewrite docs to match code before the interview (worth doing!), or remove stale docs from the repo.
- **Limitations:** Until updated, the repo's own docs can mislead collaborators.

---

## 15. Scenario-Based Questions (Progressive, Failure-First)

These are the exact "what if X breaks?" questions interviewers use to test whether you understand the failure boundaries. Each is self-contained but cross-references the detailed Q&A above.

---

### S15.1 — What happens if Redis goes down after a notification is persisted?

**Interview-ready answer:**
"The notification and its `OutboxEvent` are already committed in PostgreSQL, so the accepted request isn't lost. New API requests will fail in `rateLimiterMiddleware` with a 500 because it passes Redis errors straight to `next(error)`, so ingestion degrades but the committed outbox rows stay `PENDING`. When the relay tries `pushJobToBullMQ()`, `queue.add()` throws; the per-event catch in `relayCycle()` logs the error and resets the event to `PENDING` with `claimed_at: null`, so it will be retried on the next 3-second cycle once Redis recovers. Already-enqueued BullMQ jobs live in Redis, so if Redis loses data on restart without AOF persistence, those `PUBLISHED` events won't be re-published automatically — that's a real gap needing a reconciliation sweeper."

**Codebase reference:**
- `src/services/notification.service.js:126-153`, `src/middlewares/rateLimit.middleware.js:9-40`, `src/relays/outbox.relay.js:95-107,159-201`, `src/config/redis.js:21-34`.

**Deeper explanation:**
Split the impact by hop: API→Postgres is unaffected; Postgres→relay is unaffected (outbox row exists); relay→Redis fails and is recoverable because the event is reset to `PENDING`; Redis→worker and worker→provider are blocked until Redis returns. Note also that `ensureRedisConnected()` only checks `isOpen`, so post-connection Redis death produces per-command errors rather than a clean reconnect signal. See Q5.3 for the full analysis.

**Follow-up questions (with answers):**
- **Q: Does the API fail open or closed on Redis failure?**
  A: The project `rateLimiterMiddleware` forwards the error → 500, so effectively fail-closed (no unthrottled requests get through). Auth limiting is fail-closed only when `NODE_ENV=production`; otherwise it fails open with an in-memory map.
- **Q: How do you prevent thrashing while Redis is down?**
  A: Today there's no circuit breaker — the relay retries every 3 seconds. I'd add a cooldown/backoff on consecutive publish failures and an alert when `relay_cycle` logs `failures > 0`.

**Trade-offs:**
- **Chosen:** Reset failed publish to `PENDING` for immediate retry; rely on outbox durability.
- **Alternatives:** `delay_until` backoff on `OutboxEvent` (column exists, unused), circuit breaker, or Postgres-only worker fallback.
- **Limitations:** No Redis persistence configured in code; no reconciliation of `PUBLISHED`-but-lost jobs.

---

### S15.2 — What happens if the relay publishes a job but crashes before marking the outbox event as `PUBLISHED`?

**Interview-ready answer:**
"The event is left in `CLAIMED` with `claimed_at` set. On every cycle `reclaimStaleClaims()` checks for `CLAIMED` rows older than `LEASE_DURATION_MS` (10 minutes) and resets them to `PENDING`, so after up to 10 minutes another relay claims it and calls `pushJobToBullMQ()` again. Because `jobId` is deterministically `outboxEventId`, that second `queue.add()` doesn't create a duplicate job — BullMQ returns the existing job. Then the relay updates the event to `PUBLISHED`. So the system converges without duplicate delivery, but the outbox row carries a 10-minute lag in that crash window."

**Codebase reference:**
- `src/relays/outbox.relay.js:4,55-71,82-107,159-182,131`.

**Deeper explanation:**
This is why both the lease *and* the deterministic job ID are needed. The lease provides liveness (a crashed relay doesn't hold the event forever); the deterministic job ID provides safety (reclaiming doesn't enqueue a second job). Without the lease, the event is stuck forever; without `jobId`, recovery would create a duplicate BullMQ job. Notice that `reclaimStaleClaims()` runs at the start of every cycle, so recovery doesn't require a relay restart.

**Follow-up questions (with answers):**
- **Q: Why 10 minutes for a step that takes milliseconds?**
  A: It's a very conservative hardcoded lease (`LEASE_DURATION_MS = 10 * 60 * 1000`). I'd reduce it to something like 30–60 seconds and make it env-configurable, so crash recovery is faster while still exceeding normal publish duration by a wide margin.
- **Q: Could two relays both publish and both try to set `PUBLISHED`?**
  A: If clock skew expired the lease early, yes — but both call `queue.add()` with the same `jobId`, so no duplicate job, and the `PUBLISHED` updates are idempotent.

**Trade-offs:**
- **Chosen:** Lease + deterministic jobId; enqueue-before-mark ordering.
- **Alternatives:** Shorter lease, `FOR UPDATE SKIP LOCKED` (no long-lived claim row at all), or a transactional DB→broker outbox with CDC.
- **Limitations:** 10-minute worst-case outbox lag on this crash; hardcoded lease.

---

### S15.3 — How do you prevent duplicate notification delivery?

**Interview-ready answer:**
"I use four layers. One, the outbox row has a unique UUID per accepted notification, created in the same transaction as the `Notification`, so each accepted request maps to one event. Two, the relay's conditional `claimEvent()` ensures one relay owns an event and `jobId = outboxEventId` makes `queue.add()` idempotent on re-publish. Three, the worker returns immediately if `Notification.status` is already `SENT`, `FAILED`, or `DELIVERY_UNKNOWN`, and `markProcessing()` uses a conditional `updateMany` from `PENDING`; once a provider outcome is known I record it in `Notification.provider_outcome` and `job.data.providerOutcome` so retries never call the provider again. Four, for email I pass `idempotencyKey: notification.id` to Resend. I'm careful not to call this exactly-once — a client retry with no idempotency key, or a crash after a provider accepts a message with no outcome recorded, can still duplicate."

**Codebase reference:**
- `src/services/notification.service.js:126-153`, `src/relays/outbox.relay.js:82-107`, `src/workers/notificationJobProcessor.js:15-30,61-130`, `src/providers/email.provider.js:174-180`.

**Deeper explanation:**
Duplicate prevention has to be applied at each hop because failures occur at each hop: API→DB (client retries), DB→queue (relay retries), queue→provider (worker retries / BullMQ redelivery). The stable identity across all of them is `notification.id`. See Q8.1 and Q14.2 for the exact residual failure windows.

**Follow-up questions (with answers):**
- **Q: Why not just deduplicate on payload hash?**
  A: Two legitimately identical notifications (e.g., two "password reset" emails in a minute) would be wrongly collapsed. You need an explicit client-provided idempotency key, not content-based dedup.
- **Q: Does the mock provider help verify this?**
  A: `mockRequests` deduplicates by `requestIdentity` in memory within a process, and `MOCK_PROVIDER_REQUEST_LOG` writes one line per successful send with `requestIdentity` and `pid` — useful for detecting duplicate sends across worker restarts.

**Trade-offs:**
- **Chosen:** Layered idempotency anchored on `notification.id`; no ingest idempotency key.
- **Alternatives:** `Idempotency-Key` header + unique `(projectId, key)` index, durable `provider_attempts` ledger, provider webhooks for outcome confirmation.
- **Limitations:** Placeholder providers and process-local mock state provide no cross-restart dedup.

---

### S15.4 — What happens if two workers attempt to process the same job?

**Interview-ready answer:**
"Normally BullMQ prevents that with a per-job lock — one worker holds the job for `lockDuration` (default 5 minutes) and renews it while processing, so another worker can't take it until the lock expires. If the lock does expire due to a crash or long stall, the redelivered job goes through my application guards: `processNotificationJob` loads `Notification`, short-circuits terminal statuses, and `markProcessing()` only allows one `PENDING → PROCESSING` transition, though it deliberately permits an already-`PROCESSING` row to proceed so crash recovery works. If both are inside the provider call before either records an outcome, Resend's `idempotencyKey: notification.id` is the final guard; with the placeholder providers there is no such guard."

**Codebase reference:**
- `src/workers/notification.worker.js:49-53`, `src/workers/notificationJobProcessor.js:15-30,61-88`, `src/providers/email.provider.js:179`.

**Deeper explanation:**
Queue-level mutual exclusion and application-level idempotency solve different problems: the lock handles normal duplicate consumption, while the DB/provider guards handle stale redeliveries, lock expiry, and manual re-enqueue. Because `markProcessing()` returns `true` for `PROCESSING`, the DB guard is intentionally weaker than the queue lock — that's the price of not having a DB-side lease/reaper. See Q8.4.

**Follow-up questions (with answers):**
- **Q: Can you make `PROCESSING` exclusive in the DB?**
  A: Yes — add `locked_until`/`locked_by` and require `status = 'PROCESSING' AND (locked_until IS NULL OR locked_until < now)` with a heartbeat, plus a reaper. That's a **[Proposed]** improvement.
- **Q: Does worker `concurrency: 5` mean one worker processes 5 jobs at once?**
  A: Yes, per `npm run worker` process; running N processes gives N × 5 concurrent jobs.

**Trade-offs:**
- **Chosen:** BullMQ lock + lightweight DB guard + provider idempotency.
- **Alternatives:** DB advisory locks keyed on `notification.id`, or per-job lease with heartbeat.
- **Limitations:** Overlap possible on lock expiry; no DB-side exclusivity for `PROCESSING`.

---

### S15.5 — How does the system recover from `SENT_PERSISTENCE_PENDING`?

**Interview-ready answer:**
"`SENT_PERSISTENCE_PENDING` is thrown by `processNotificationJob` when the provider returned `DEFINITIVE_SUCCESS` but writing that outcome or `SENT` to PostgreSQL failed. Before throwing, the processor writes `providerOutcome: 'DEFINITIVE_SUCCESS'` into the BullMQ job via `job.updateData()`, and in the first branch it may already have committed `Notification.provider_outcome = DEFINITIVE_SUCCESS`. On the next BullMQ retry, `knownSuccess` checks both `job.data.providerOutcome` and `notification.provider_outcome` and calls `persistSent()` directly — no provider resend. If all three attempts are exhausted and `SENT` still isn't committed, the worker's `failed` listener tries `persistSent()` once more; if the DB is still down, it persists `Notification.status = DELIVERY_UNKNOWN` with `provider_outcome = DEFINITIVE_SUCCESS` and `lastError`, so the notification is never falsely marked `FAILED`."

**Codebase reference:**
- `src/workers/notificationJobProcessor.js:32-48,71-116`, `src/workers/notification.worker.js:57-94`, `src/workers/terminalNotificationState.js`, `test/notificationJobProcessor.test.js:21-61,95-129,188-249`.

**Deeper explanation:**
The pattern is "record the external outcome durably in two places before declaring a local persistence failure". Postgres `provider_outcome` survives Redis loss; BullMQ `job.data` survives Postgres failure. Having either one is enough to avoid re-invoking the provider. The `DELIVERY_UNKNOWN` + `DEFINITIVE_SUCCESS` combination is an honest representation of "the provider got it, but our status write failed", and it's what an operator would reconcile manually.

**Follow-up questions (with answers):**
- **Q: Why not just mark `SENT` even if the DB write failed?**
  A: You can't — the DB write is what failed. Marking `SENT` in memory would be lost on crash.
- **Q: What if `job.updateData()` fails too?**
  A: Then only the DB `provider_outcome` can save you (if it succeeded before the `SENT` write failed). If neither persisted, a retry may call the provider again, protected only by Resend's idempotency key.

**Trade-offs:**
- **Chosen:** Dual-write provider outcome + retry short-circuit + honest downgrade.
- **Alternatives:** Write-ahead `provider_attempts` ledger before calling the provider, or manual reconciliation of `DELIVERY_UNKNOWN` with `DEFINITIVE_SUCCESS`.
- **Limitations:** Depends on Redis durability for job data; no automatic reconciliation of the `DELIVERY_UNKNOWN` downgrade.

---

### S15.6 — What happens if a worker crashes halfway through processing?

**Interview-ready answer:**
"It breaks down by how far it got. Before the provider call: `Notification` is `PENDING` or `PROCESSING` with `provider_outcome = PENDING`; after `lockDuration` (5 min) BullMQ redelivers the job and `markProcessing` lets it run. After a `DEFINITIVE_SUCCESS` but before `SENT`: `provider_outcome` and/or `job.data.providerOutcome` tells the retry it's already sent, so it just persists `SENT`. After `OUTCOME_UNKNOWN`: `persistUnknown()` has already marked `DELIVERY_UNKNOWN` and the job completes with no further retries. If the crash happens *during* the provider call with no outcome recorded, the redelivered job calls the provider again — Resend deduplicates on `idempotencyKey: notification.id`; the mock provider's in-memory map is lost on restart; placeholders have no dedup."

**Codebase reference:**
- `src/workers/notification.worker.js:49-53`, `src/workers/notificationJobProcessor.js:61-130`, `src/providers/email.provider.js:58-59,174-180`.

**Deeper explanation:**
There's no way to atomically combine an external HTTP call with a local DB update, so you pick the ordering that minimizes the worst error. Here, the worst error is duplicate delivery after a known success — mitigated by recording `provider_outcome` and `job.data.providerOutcome` before throwing on persistence failure. The remaining unavoidable window is "provider accepted, process died before any outcome was written", which is precisely why provider idempotency keys exist.

**Follow-up questions (with answers):**
- **Q: What happens to a `PROCESSING` notification whose job never gets redelivered (e.g., Redis lost the job)?**
  A: It stays in `PROCESSING` forever — there's no lease reaper on `processing_started_at` and no reconciliation job **[Gap]**.
- **Q: Does `worker.close()` on SIGTERM wait for the in-flight provider call?**
  A: Yes, BullMQ's `worker.close()` waits for active jobs to finish (up to its internal timeout) before closing connections, so graceful shutdown is safer than SIGKILL.

**Trade-offs:**
- **Chosen:** Rely on BullMQ lock expiry + dual outcome recording + provider idempotency.
- **Alternatives:** DB lease column + reaper, write-ahead intent table, shorter `lockDuration` + provider timeouts.
- **Limitations:** No DB-side lease/reaper; mock provider state lost on restart.

---

### S15.7 — How do you handle a provider timeout when the provider may already have accepted the notification?

**Interview-ready answer:**
"I never assume a timeout means 'not sent'. In `email.provider.js`, `resendSend()` catches errors and classifies network/timeout indicators — `ETIMEDOUT`, `ECONNRESET`, socket hang up, etc. — and anything that isn't a definitive 4xx-style rejection as `providerUnknown()`. `sendNotification()` then tries `provider.lookupOutcome()` if the provider declares `supportsOutcomeLookup`; for the mock provider that reads the in-memory outcome map and can recover `DEFINITIVE_SUCCESS`, while for Resend `lookupOutcome()` is explicitly not implemented and returns `OUTCOME_UNKNOWN`. If the outcome is still unknown and `supportsIdempotency` is true, `sendNotification()` calls `provider.send()` once more with the same `requestIdentity = notification.id` — so Resend receives the same `idempotencyKey`. If it's still unknown, the worker persists `DELIVERY_UNKNOWN` and `provider_outcome = OUTCOME_UNKNOWN` and does not retry further."

**Codebase reference:**
- `src/providers/email.provider.js:112-208,236-246`, `src/providers/provider.contract.js`, `src/services/notificationSender.service.js:20-37`, `src/workers/notificationJobProcessor.js:118-127`.

**Deeper explanation:**
A timeout is an *ambiguous outcome*, not a failure — this is one of the most important concepts in notification system design. The three-valued provider contract exists specifically so the worker can distinguish "definitely didn't send" (safe to retry), "definitely sent" (safe to mark SENT), and "don't know" (do not blindly retry). The ideal resolution is either an outcome lookup API from the provider or a provider webhook; NotifyX implements the lookup hook for the mock provider but leaves it unimplemented for Resend, relying on `idempotencyKey` instead.

**Follow-up questions (with answers):**
- **Q: What if Resend returns a 200 with no `data.id`?**
  A: `resendSend()` treats that as `providerUnknown('Resend accepted the request but returned no email ID')` (`src/providers/email.provider.js:203-207`), so it goes through the same unknown path rather than falsely claiming success.
- **Q: Is there an explicit HTTP timeout on the Resend client?**
  A: No **[Gap]** — `new Resend(apiKey)` is created with default client settings, so timeout behavior depends on the SDK/Node defaults and the network stack. Adding an explicit timeout (e.g., 10s) would bound ambiguity windows and worker lock occupancy.
- **Q: Could `DELIVERY_UNKNOWN` be resolved later?**
  A: Not automatically today. A **[Proposed]** improvement is a periodic reconciliation job or provider webhook handler that updates `DELIVERY_UNKNOWN` rows when the provider reports a final outcome.

**Trade-offs:**
- **Chosen:** Classify ambiguity, attempt lookup, safe idempotent replay, then terminal `DELIVERY_UNKNOWN`.
- **Alternatives:** Retry all timeouts aggressively (duplicates), never retry (lost notifications), or provider webhooks as the authoritative delivery channel.
- **Limitations:** No Resend outcome lookup, no explicit provider timeout, `DELIVERY_UNKNOWN` is terminal with no resolver.

---

### S15.8 — Two concurrent JWT refresh requests arrive with the same refresh token

**Interview-ready answer:**
"Both requests first call `findValidSession()` outside any transaction, so both can read the same still-valid session. The serialization happens inside `prisma.$transaction` in `refresh()`: each runs a conditional `authSession.updateMany` with `where: { refreshTokenHash, revokedAt: null, expiresAt: { gte: now } }` and checks `updated.count === 1`. PostgreSQL row-locks that session row, so the first transaction revokes it and creates the replacement session, while the second sees `count === 0`, returns `null`, and gets a 401 `INVALID_REFRESH_TOKEN`. So refresh rotation is atomic and single-use — no two access/refresh token pairs are issued from one token. The security gap is that I don't implement refresh-token reuse detection: I don't distinguish 'legitimate client retried' from 'stolen token replayed', so I don't revoke the whole token family or the newly issued session. And the stateless JWT access token isn't tied to the session ID, so an already-issued access token stays valid until its 15-minute expiry even after rotation or logout."

**Codebase reference:**
- `src/services/auth.service.js:119-176`, `src/services/token.service.js:74-111,118-135`, `prisma/migrations/20261219101521_add_single_active_session_index/migration.sql`, `src/config/token.config.js` / `src/middlewares/auth.middleware.js` (JWT verification).

**Deeper explanation:**
This is the compare-and-swap pattern again, applied to session state. `findValidSession()` is only an early fast-fail; the authoritative check is the conditional `updateMany` inside the transaction. The partial unique index `AuthSession_userId_active_unique WHERE "revokedAt" IS NULL` additionally guarantees that no two active sessions for the same user can coexist, and because the old session is revoked *inside the same transaction* before the new one is inserted, the index is satisfied — the index and the rotation logic are mutually consistent. What's missing is replay/family detection (the usual defense is storing the successor token hash on the revoked row and revoking the entire chain when a revoked token is presented).

**Follow-up questions (with answers):**
- **Q: If an attacker wins the race, what does the legitimate client see?**
  A: A 401 on its refresh call, and its session is now the attacker's replacement token. Because there's no reuse detection or device binding, the legitimate user would have to log in again; we wouldn't automatically revoke the attacker's session. **[Gap]**
- **Q: Can two *different* refresh tokens for the same user be rotated concurrently?**
  A: Under the single-active-session rule that shouldn't occur, because login/refresh always revokes prior sessions. If it did occur (for example, pre-existing multiple active rows before the index migration), both transactions would revoke their own row and race to insert a new active row; one would hit the partial unique index and get an unhandled `P2002` → 500.
- **Q: How do you make logout effective immediately for the access token?**
  A: Either shorten JWT expiry (already 15 min), check a session ID / denylist in `authMiddleware` on every request, or switch to opaque access tokens looked up in Redis/Postgres — trading stateless scalability for instant revocation.

**Trade-offs:**
- **Chosen:** Stateless short-lived JWT + single-use opaque refresh token with atomic conditional rotation.
- **Alternatives:** Refresh-token families with reuse detection, Redis-backed token denylist, rotating access tokens.
- **Limitations:** No reuse detection, no immediate access-token revocation, `createAuthSession()` on login is not transactional (see S15.13).

---

### S15.9 — Scale the system to 100,000 notifications per minute

**Interview-ready answer:**
"First I'd do the arithmetic: 100,000/min is about 1,667 notifications/second, or two database rows per notification (~3,334 inserts/s) before any reads. The current relay caps at `MAX_EVENTS_PER_CYCLE = 10` every `POLL_INTERVAL_MS = 3000` — roughly 3.3 events/s per relay process, so it's three to four orders of magnitude short; even running 500 relay processes would saturate the database and Redis long before reaching the target. My first move is to replace polling with CDC or `LISTEN/NOTIFY` plus **batch claiming** using `SELECT ... FOR UPDATE SKIP LOCKED LIMIT N` and a single bulk `queue.addBulk()` instead of 3 queries per event. Second, remove fixed per-row concurrency limits and make batch size, polling, and worker concurrency env-driven. Third, partition `Notification` and `OutboxEvent` by time and/or `projectId`, and scale API instances behind a load balancer with a bounded Prisma connection pool per process. Fourth, shard delivery across multiple BullMQ queues or move to a partitioned log like Kafka/SQS, with horizontally scaled worker processes — at ~200 ms provider latency and concurrency 5, one worker process does ~25 jobs/s, so ~70 processes are needed just for throughput, before provider rate limits. Fifth, replace the non-atomic `INCR`+`EXPIRE` project limiter with the Lua script already used by auth limiting, and move quota enforcement to a atomic Lua token bucket. I'd also introduce ingest idempotency, a real reconciliation sweeper, and metrics before attempting the migration."

**Codebase reference:**
- `src/relays/outbox.relay.js:4-10,73-106,127-201`, `src/workers/notification.worker.js:49-53`, `src/services/notification.service.js:126-153`, `src/middlewares/rateLimit.middleware.js:9-40`, `src/middlewares/authRateLimit.middleware.js`, `prisma/schema.prisma:73-110`, `docs/benchmark/100-notification-per-minute.md`.

**Deeper explanation:**
The key insight is that the outbox pattern itself *does* scale — WAL-based CDC outboxes (Debezium, or Postgres logical replication) handle tens of thousands of events per second — but this particular *implementation* is a 3-second poll loop that claims and publishes at most 10 rows per cycle with 3+ DB/Redis round trips per row. At 1,667/s, you also can't keep the `status = 'PENDING'` index hot with per-row `UPDATE ... RETURNING` under high contention; `SKIP LOCKED` batch claiming lets N relay instances claim disjoint sets without blocking each other. On the delivery side, provider quotas become the real ceiling: Resend and SMS providers have their own rate limits, so backpressure must be explicit (bounded queues, per-provider concurrency caps, throttling) rather than letting BullMQ grow unboundedly. The benchmark in `docs/benchmark/100-notification-per-minute.md` is ~100/min — 1,000× smaller than 100,000/min — and already showed intermittent `Transaction API error` under load, so I would not extrapolate from it without profiling.

**Follow-up questions (with answers):**
- **Q: Would you keep BullMQ at this scale?**
  A: For 100k/min I'd first try sharded BullMQ queues (e.g., N queues by `projectId` hash) with `addBulk` and scaled workers — BullMQ can handle this with proper sharding and Redis sizing. If we needed ordering/retention/replay across billions of events, I'd move to Kafka with consumer groups, keeping Postgres as the durable outbox/source of truth. Either way the `jobId = outboxEventId` idempotency key stays.
- **Q: How do you stop a single noisy project from starving everyone else?**
  A: Per-project rate limits (already present via `rateLimit`/`dailyQuota`, but implemented with non-atomic Redis `INCR`), plus fair-queueing/sharding by project and per-project worker concurrency caps. Today a single project can fill the shared queue.
- **Q: What about the API's `INCR` + `EXPIRE` rate-limit race at high RPS?**
  A: At 1,667+ RPS, the gap between `INCR` and `EXPIRE` widens under load and can leave a key with no TTL, permanently blocking that project. The Lua-based limiter in `authRateLimit.middleware.js` fixes this atomically; I'd reuse that pattern for project limits.

**Trade-offs:**
- **Chosen (at current scale):** Simple polling relay + single BullMQ queue + small worker pool — easy to reason about and operate.
- **Target-scale design:** CDC/`SKIP LOCKED` batch relay, sharded queues or Kafka, partitioned Postgres, Lua rate limiting, horizontal workers.
- **Limitations / costs:** CDC adds operational complexity and replica/WAL lag; sharding adds routing and rebalancing; at this scale you need backpressure and provider capacity planning, not just more processes.

---

### S15.10 — What are the main limitations of the current architecture?

**Interview-ready answer:**
"I'd group them into correctness, durability, operability, and scale. **Correctness:** `validate.middleware.js` reads `error.errors` instead of Zod v4's `error.issues`, and `notification.controller.js` throws an unimported `AppError` — both turn 400s into 500s; SMS/PUSH validation fields (`to`, `deviceId`) don't match what the placeholder providers read (`phoneNumber`, `devicetoken`/`title`); project `rateLimit` uses non-atomic `INCR`+`EXPIRE`; `User.status`/`ProjectStatus.PAUSED` are partially unenforced; `register()` and `createAuthSession()` are non-atomic. **Durability/reliability:** there's no ingest idempotency key, so client retries duplicate notifications; `PROCESSING` has no DB lease or reaper; there's no reconciliation sweep for stale `PENDING`/`PROCESSING` rows or `PUBLISHED` outbox events whose Redis job was lost; there's no dead-letter path; `SENT` notifications are never inspected for provider-side bounces; `lookupOutcome()` isn't implemented for Resend and there's no explicit provider HTTP timeout. **Operability:** all relay constants are hardcoded, `runWithConcurrency()` rethrows into `Promise.race` and aborts a whole cycle on one failed publish, `publishClaimedEvent()` is dead code, there's no correlation ID/metrics/alerting, and `ensureRedisConnected()` only checks `isOpen`. **Scale and hygiene:** the relay does ~3.3 events/s per process, `docs/` claims features that aren't in `src/`, schema and hand-written migration SQL have drifted (`delay_until` index), and the crash-test harness is unfinished. I'd fix the correctness bugs first, then add reconciliation and observability, then scale the relay."

**Codebase reference:**
- `src/middlewares/validate.middleware.js:29-32`, `src/controllers/notification.controller.js:1,49,61,68`, `src/services/notification.service.js:105-124`, `src/middlewares/rateLimit.middleware.js:18-26`, `src/relays/outbox.relay.js:4-10,24-44,109-125,200`, `src/workers/notificationJobProcessor.js`, `src/config/redis.js`, `src/providers/email.provider.js:236-246`, `prisma/schema.prisma` vs `prisma/migrations/0_init/migration.sql`, `test/harness-verification.mjs`.

**Deeper explanation:**
The most important distinction is between *gaps in features* and *bugs in implemented behavior*. A missing dead-letter queue is a gap you can plan around; a Zod error handler returning 500 is a live defect. Interviewers respect a candidate who can make that separation and prioritize accordingly. The system's core design — outbox + conditional claim + deterministic job ID + three-valued provider outcomes — is sound; most limitations are in hardening and operations around that core rather than a fundamentally wrong architecture. See Section 0 and Q14.3 for the full verified list and fix order.

**Follow-up questions (with answers):**
- **Q: Which single limitation worries you most in production?**
  A: The missing reconciliation of `PUBLISHED` outbox events after Redis data loss, combined with no ingest idempotency. Together they mean that an accepted notification can either be silently lost (Redis flush) or duplicated (client retry) without any automatic detection. I'd build a sweeper that compares recent `Notification`/`OutboxEvent`/BullMQ states and alerts on divergence.
- **Q: Are the placeholder providers production-ready?**
  A: No — SMS, PUSH, and WEBHOOK are stubs (no real delivery, no idempotency, no outcome lookup), and the field-name mismatch means valid API requests can reach the provider with `undefined` recipient fields. Only EMAIL with `EMAIL_PROVIDER=resend` has a real adapter.

**Trade-offs:**
- **Chosen:** Pragmatic MVP demonstrating the outbox, idempotency, and ambiguous-outcome patterns across three processes.
- **Alternatives:** Managed queue service (SQS/PubSub) + managed scheduler, or a full CDC outbox with durable provider webhooks.
- **Limitations:** Not production-hardened for scale, security edge cases, or operational recovery without the fixes above.

---

### S15.11 — The relay crashes after claiming an outbox event but before `queue.add()`

**Interview-ready answer:**
"That event stays in `CLAIMED` with `claimed_at` set and no BullMQ job exists. On the next relay cycle — every 3 seconds — `reclaimStaleClaims()` looks for `CLAIMED` rows whose `claimed_at` is older than `LEASE_DURATION_MS` (10 minutes), resets them to `PENDING` with `claimed_at: null`, and logs `Revoked N stale outbox claims`. A subsequent cycle fetches and claims it again and calls `pushJobToBullMQ()` with `jobId: outboxEventId`, so the notification is delivered, just with up to 10 minutes of added latency. If the crash happened slightly later — *after* `queue.add()` but *before* the `PUBLISHED` update — the same lease recovery runs, but the second `queue.add()` uses the same deterministic `jobId`, so BullMQ returns the existing job rather than creating a duplicate. In the non-SIGKILL failure case where `pushJobToBullMQ()` throws, the per-event catch resets the event straight to `PENDING` for immediate retry, though because `runWithConcurrency()` rethrows on failure, that error aborts the rest of the current cycle and its other claimed events wait for the lease."

**Codebase reference:**
- `src/relays/outbox.relay.js:4-10,55-71,82-107,159-201,228-250`, `src/relays/outbox.relay.js:109-125` (unused `publishClaimedEvent()`).

**Deeper explanation:**
This is the outbox lease's core purpose: a claim is a *timed ownership token*, not a permanent state transition. Two independent mechanisms make recovery safe: `claimEvent()`'s conditional `WHERE status = 'PENDING' AND (claimed_at IS NULL OR claimed_at < staleBefore)` guarantees only one live owner, and `jobId = outboxEventId` makes the side effect (enqueue) idempotent across re-claims. Note the actual publish path is `processClaimedEvent()` inside `relayCycle()`; `publishClaimedEvent()` at line 109 is dead code with identical logic. Also note a subtle clock boundary: `claimed_at` is set by PostgreSQL `NOW()`, while `staleBefore` is computed with `Date.now()` in Node, so clock skew between the app server and DB server shifts lease expiry.

**Follow-up questions (with answers):**
- **Q: Why not just reclaim immediately on restart instead of waiting 10 minutes?**
  A: You can't safely reclaim another process's claim on restart without knowing whether that process is truly dead or merely slow — that's what the lease resolves. Shortening the lease (e.g., 30–60 s, env-configurable) is the practical improvement; using `FOR UPDATE SKIP LOCKED` removes the persisted claim row entirely.
- **Q: What if the relay crashes while `runWithConcurrency` is awaiting `Promise.race` on other tasks?**
  A: All claimed events in that cycle remain `CLAIMED` and are recovered by `reclaimStaleClaims()` after the lease — no data loss, just latency. Fixing `runWithConcurrency()` to collect failures without rethrowing (or to reject only after all tasks settle) prevents one bad publish from stalling the rest of the batch.

**Trade-offs:**
- **Chosen:** Durable `CLAIMED` + 10-minute lease + deterministic `jobId`.
- **Alternatives:** `FOR UPDATE SKIP LOCKED` transactions (no crash-window claim rows), WAL-tailing CDC publisher, shorter lease with heartbeat.
- **Limitations:** Up to 10 minutes of worst-case delay after a hard crash; DB/app clock skew affects lease timing; no alert on stale claims beyond a console log.

---

### S15.12 — A project is disabled or its API key is rotated while notifications are in flight

**Interview-ready answer:**
"An already-accepted notification keeps going. At ingest, `apiKeyMiddleware` hashes `x-api-key` with SHA-256, looks up the key and its project, and requires both `key.status === 'ACTIVE'` and `project.status === 'ACTIVE'`, so any request arriving *after* revocation or `DELETE /api/projects/:projectId` is rejected with 403. `deleteProjectController` atomically sets `Project.status = DISABLED` and revokes all active keys in one transaction; `rotateApiKey` atomically conditionally revokes the old key and creates a new one in one transaction. Neither touches the outbox or BullMQ, and the worker doesn't re-check key or project status before calling the provider — which is intentional from a 'accepted means eventually delivered' standpoint, but it means disabling a project is **not** a kill switch for in-flight sends. If I needed an immediate stop, I'd add a project-status check in the relay/worker (or a cache-backed deny list with short TTL) and a way to cancel or dead-letter queued jobs for that project."

**Codebase reference:**
- `src/middlewares/apiKey.middleware.js:9-47`, `src/controllers/project.controller.js:147-199`, `src/services/apikey.service.js:37-89`, `src/controllers/apikey.controller.js`, `src/relays/outbox.relay.js:95-107`, `src/workers/notificationJobProcessor.js`.

**Deeper explanation:**
There's a deliberate boundary between *authentication* (a request-time decision) and *delivery* (an asynchronous consequence of an already-committed notification). Rotating a key invalidates future requests but cannot and should not retroactively invalidate committed work unless you explicitly want cancellation semantics. Two important concurrency details: `rotateApiKey` uses a conditional `updateMany` on `status: 'ACTIVE'` inside `$transaction` with `maxWait: 5000, timeout: 10000`, so two simultaneous rotations of the same key let exactly one win and the other gets `KEY_NOT_ACTIVE` — no double key issuance. And `apiKeyMiddleware` checks `project.status != 'ACTIVE'`, so `PAUSED` is blocked too, even though no endpoint appears to set `PAUSED` today **[Gap]**.

**Follow-up questions (with answers):**
- **Q: How does a client rotate without a gap in service?**
  A: Today `rotateApiKey` revokes the old key immediately, so the client must swap to the new key atomically on its side; there's no overlap/grace period **[Gap]**. A safer design supports two active keys with an expiry on the old one, or a dual-key handoff window.
- **Q: Should a disabled project's queued notifications be deleted or failed?**
  A: Deleting loses audit history; I'd cancel or mark them `FAILED`/`CANCELLED` with a reason while keeping the rows, or hold them in a paused state that a re-enable can resume. Note `NotificationStatus` has no `CANCELLED` value today **[Gap]**.
- **Q: What happens if an API key is rotated in the middle of a request that already passed the middleware?**
  A: The request continues — the middleware already attached `req.project` and `req.apiKey`, and the notification transaction only uses `project.Id`. That's normal request-scoped authentication behavior.

**Trade-offs:**
- **Chosen:** Auth checked only at ingest; delivery decoupled from key/project status.
- **Alternatives:** Delivery-time status check, per-project cancel/pause kill switch, overlapping rotation grace window.
- **Limitations:** No immediate stop for in-flight sends; no overlap during rotation; no `CANCELLED` status.

---

### S15.13 — Two concurrent registrations with the same email, or two concurrent logins for the same user

**Interview-ready answer:**
"Both are read-then-write races that the database unique constraints catch, but the code doesn't translate those constraint violations into clean HTTP errors. In `register()`, two requests can both pass `findUnique({ where: { email } })`, both hash the password with Argon2id, and both call `prisma.user.create`; `User.email` is unique, so one succeeds and the other throws Prisma `P2002`, which `errorHandler` turns into a 500 with the raw Prisma message instead of the intended 409 `EMAIL_EXISTS`. For concurrent logins, `createAuthSession()` first runs `updateMany` to revoke all active sessions for the user and then `create`s a new one — two separate non-transactional statements. Because of the partial unique index `AuthSession_userId_active_unique WHERE "revokedAt" IS NULL`, only one `create` can win; the other hits `P2002` → 500. Depending on interleaving, the second login's revoke can also revoke the first login's freshly created session, which is consistent with the single-active-session policy but shows why revoke + insert belongs in one transaction. By contrast, `refresh()` already does its conditional revoke + `create` inside `$transaction`, so it handles this correctly."

**Codebase reference:**
- `src/services/auth.service.js:23-66,76-112,119-176`, `src/services/token.service.js:74-93`, `src/middlewares/error.middleware.js:1-8`, `prisma/schema.prisma:20-41`, `prisma/migrations/20261219101521_add_single_active_session_index/migration.sql:1-4`, `prisma/migrations/0_init/migration.sql:104`.

**Deeper explanation:**
This is a textbook illustration of why application-level 'check then insert' is not concurrency control: under READ COMMITTED, both transactions see no existing row, and only the unique index resolves the race. The right fix has two parts: (1) make the whole operation atomic (`user.create` + `authSession.create` in one `$transaction` for registration; revoke + create in one `$transaction` for login, reusing the pattern already in `refresh()`), and (2) catch `P2002` and map it to 409 `EMAIL_EXISTS` for registration or retry/re-login for session contention. An even cleaner session design replaces 'revoke all then insert' with an atomic upsert of the single active row keyed by `userId WHERE revokedAt IS NULL`, eliminating the transient window where the user has zero active sessions.

**Follow-up questions (with answers):**
- **Q: Why does the Argon2id hash make the registration race worse?**
  A: `hashPassword()` runs *before* the insert and takes tens of milliseconds of CPU, widening the window between the `findUnique` check and `create`, so concurrent duplicate registrations are more likely in practice.
- **Q: Does the partial unique index also break login if there's an expired-but-unrevoked session row?**
  A: Yes — the index only cares about `revokedAt IS NULL`, not `expiresAt`. `createAuthSession()` revokes all rows with `revokedAt: null` before creating, so expired rows are cleaned up in that path, but a periodic cleanup of expired sessions is still advisable **[Proposed]**.
- **Q: Is single-active-session even the right product policy?**
  A: It's a deliberate choice to keep the refresh-token surface small (one active refresh token per user), enforced in the DB rather than just in code. If we wanted multi-device sessions, I'd drop the partial unique index, add token-family IDs, and implement reuse detection per family instead.

**Trade-offs:**
- **Chosen:** Database unique constraints as the final authority + single active session per user.
- **Alternatives:** `INSERT ... ON CONFLICT DO NOTHING` / Prisma `create` with `P2002` mapping, transactional revoke-and-create, atomic active-session upsert, multi-device token families.
- **Limitations:** Unhandled `P2002` → 500 and non-atomic session creation today; no reuse/family detection (see S15.8).

---

## Quick Reference: Interview Defense Checklist

- **Three processes, one contract:** API (ingest + auth + quotas) → Postgres `Notification` + `OutboxEvent` in one transaction → relay (lease + `jobId`) → Redis/BullMQ → worker (idempotency + three-valued provider outcome) → provider.
- **Crash points I can walk through:** before commit (nothing exists), after commit before claim (`PENDING`, relay picks up), after claim before `queue.add` (`CLAIMED`, 10-min lease recovery), after `queue.add` before `PUBLISHED` (`jobId` dedup), during provider call (idempotency key / `OUTCOME_UNKNOWN`), after success before `SENT` (`SENT_PERSISTENCE_PENDING` + `job.data.providerOutcome` + `provider_outcome`).
- **Honest guarantees:** at-least-once enqueue with idempotent job creation; provider call deduplicated on the common Resend path; *not* exactly-once delivery.
- **Known code bugs I will name unprompted if relevant:** `error.errors` vs `error.issues`, unimported `AppError`, stray `next()` in `apikey.controller.js:29`, `runWithConcurrency` rethrow, SMS/PUSH field mismatch, non-atomic project `INCR`+`EXPIRE`, unhandled `P2002` in `register()`/`createAuthSession()`, missing Resend `lookupOutcome()`, no explicit provider timeout.
- **Implemented vs proposed:** every resilience or scale feature beyond the verified source is explicitly labeled **[Gap]** or **[Proposed]**; stale `docs/` claims are called out rather than repeated.

