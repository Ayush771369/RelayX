# Notifications

Create, retrieve, and list notifications for the project associated with your API key.

## Authentication

All notification endpoints require the `x-api-key` header:

```sh
curl http://localhost:3000/api/notifications \
  -H "x-api-key: sk_live_<64 hex characters>"
```

Every query is scoped to the project that owns the API key. You cannot see or create notifications for another project.

## Create a notification

`POST /api/notifications`

Request body:

```json
{
  "type": "EMAIL",
  "payload": { ... }
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `type` | string | Yes | One of `EMAIL`, `SMS`, `PUSH`, `WEBHOOK` |
| `payload` | object | Yes | Type-specific payload (see below) |

The notification is created with status `PENDING`. Internal fields (`lastError`, `attempts`, `provider_request_key`) are never returned.

### Type-specific required payload fields

| Type | Required payload fields | Example |
|---|---|---|
| `EMAIL` | `to`, `subject`, `body` | `{ "to": "a@b.com", "subject": "Hi", "body": "There" }` |
| `SMS` | `to`, `message` | `{ "to": "+15550000000", "message": "Hello" }` |
| `PUSH` | `deviceId`, `message` | `{ "deviceId": "dev-1", "message": "Hello" }` |
| `WEBHOOK` | `url`, `event`, `data` | `{ "url": "https://example.com/hook", "event": "order_created", "data": { "orderId": "123" } }` |

### Valid request example (EMAIL)

```sh
curl http://localhost:3000/api/notifications \
  -X POST \
  -H "Content-Type: application/json" \
  -H "x-api-key: sk_live_<64 hex characters>" \
  -d '{
    "type": "EMAIL",
    "payload": {
      "to": "user@example.com",
      "subject": "Welcome",
      "body": "Thanks for signing up."
    }
  }'
```

Response (201):

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "EMAIL",
  "status": "PENDING",
  "createdAt": "2024-01-01T10:00:00.000Z",
  "updatedAt": "2024-01-01T10:00:00.000Z",
  "payload": { "to": "user@example.com", "subject": "Welcome", "body": "Thanks for signing up." },
  "provider": null,
  "provider_outcome": "PENDING",
  "provider_outcome_at": null
}
```

### Creation errors

| Status | Code | Cause |
|---|---|---|
| 400 | `MISSING_NOTIFICATION_DATA` | `type` or `payload` missing |
| 400 | `UNSUPPORTED_NOTIFICATION_TYPE` | `type` not one of `EMAIL, SMS, PUSH, WEBHOOK` |
| 400 | `INVALID_EMAIL_NOTIFICATION_PAYLOAD` | EMAIL missing `to`, `subject`, or `body` |
| 400 | `INVALID_SMS_NOTIFICATION_PAYLOAD` | SMS missing `to` or `message` |
| 400 | `INVALID_PUSH_NOTIFICATION_PAYLOAD` | PUSH missing `deviceId` or `message` |
| 400 | `INVALID_WEBHOOK_NOTIFICATION_PAYLOAD` | WEBHOOK missing `url`, `event`, or `data` |

## Get a notification by ID

`GET /api/notifications/:notificationId`

Response (200):

```json
{
  "success": true,
  "data": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "type": "EMAIL",
    "status": "SENT",
    "createdAt": "2024-01-01T10:00:00.000Z",
    "updatedAt": "2024-01-01T10:00:00.000Z",
    "payload": { "to": "a@b.com", "subject": "Hi", "body": "There" },
    "provider": "smtp",
    "provider_outcome": "DEFINITIVE_SUCCESS",
    "provider_outcome_at": "2024-01-01T10:05:00.000Z"
  },
  "message": "Notification retrieved successfully"
}
```

Response (404):

```json
{
  "success": false,
  "message": "Notification not found"
}
```

A 404 is also returned when the notification belongs to a different project — existence of other projects' notifications is not disclosed.

## List notifications

`GET /api/notifications`

Returns all notifications for the API key's project, newest first.

### Query parameters

| Parameter | Type | Default | Max | Description |
|---|---|---|---|---|
| `limit` | integer | 20 | 100 | Page size (positive integer) |
| `cursor` | string | — | — | Exclusive cursor: a notification `id` from a previous page |
| `status` | string | — | — | Filter: `PENDING`, `PROCESSING`, `SENT`, `FAILED`, `DELIVERY_UNKNOWN` |
| `type` | string | — | — | Filter: `EMAIL`, `SMS`, `PUSH`, `WEBHOOK` |

### Ordering

Results are ordered deterministically by `createdAt DESC`, then `id DESC` as a tiebreak.

### Cursor pagination

The cursor is exclusive: pass the last `id` from the previous page as `cursor` to continue after it. The cursor is validated against the current project and active filters; an unknown or cross-project cursor returns 400 (`INVALID_CURSOR`).

Response shape:

```json
{
  "success": true,
  "data": [ { ...notification fields... } ],
  "pagination": {
    "limit": 20,
    "nextCursor": "550e8400-e29b-41d4-a716-446655440000",
    "hasMore": true
  }
}
```

- `nextCursor` is the last returned notification's `id` when more pages remain, otherwise `null`.
- `hasMore` is `true` when additional pages exist.
- Each notification object contains only safe fields: `id`, `type`, `status`, `createdAt`, `updatedAt`, `payload`, `provider`, `provider_outcome`, `provider_outcome_at`.

### Example: page 1

```sh
curl "http://localhost:3000/api/notifications?limit=2" \
  -H "x-api-key: sk_live_<64 hex characters>"
```

```json
{
  "success": true,
  "data": [ { ... }, { ... } ],
  "pagination": { "limit": 2, "nextCursor": "...", "hasMore": true }
}
```

### Example: page 2 (using the previous page's nextCursor)

```sh
curl "http://localhost:3000/api/notifications?limit=2&cursor=<nextCursor>" \
  -H "x-api-key: sk_live_<64 hex characters>"
```

### List errors

| Status | Code | Cause |
|---|---|---|
| 400 | `INVALID_LIMIT` | `limit` is not a positive integer |
| 400 | `INVALID_STATUS` | `status` not one of the allowed values |
| 400 | `INVALID_TYPE` | `type` not one of the allowed values |
| 400 | `INVALID_CURSOR` | `cursor` not found for this project and filters |

## What this documentation does not cover

- Production base URL or uptime guarantees.
- Exactly-once delivery or guaranteed delivery times.
- Rate-limit response headers (rate limiting is applied per project but no `Retry-After` header is documented by the implementation).
