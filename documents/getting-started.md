# Getting started

NotifyX is a notification sending backend. Developers authenticate with an API key and send notifications for a project. This guide walks through authenticating and sending your first notification.

## Base URL

Run the server locally:

```sh
npm run dev
# or
npm start
```

The server listens on `PORT` (default `3000`):

```
http://localhost:3000
```

All notification endpoints are mounted under `/api`. Do not invent a production base URL; this documentation covers local development only.

## Prerequisites

Before calling notification endpoints you need:

1. A project (created through the project management API).
2. An active API key belonging to that project (see [Authentication](authentication.md)).
3. The plaintext API key value — it is returned only once when created or rotated.

## Authenticate

Notification endpoints use the `x-api-key` header. Send the raw plaintext key as the header value:

```sh
curl http://localhost:3000/api/notifications \
  -H "x-api-key: sk_live_<64 hex characters>"
```

The server hashes the key with SHA-256 and looks it up against the project's active API keys. Revoked or inactive keys are rejected (403).

## Send your first notification

Example: create an email notification.

Request:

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
  "payload": {
    "to": "user@example.com",
    "subject": "Welcome",
    "body": "Thanks for signing up."
  },
  "provider": null,
  "provider_outcome": "PENDING",
  "provider_outcome_at": null
}
```

The notification is created with status `PENDING`. Internal fields (`lastError`, `attempts`, `provider_request_key`) are not returned.

## Next steps

- See [Authentication](authentication.md) for API-key create/list/revoke/rotate.
- See [Notifications](notifications.md) for all notification types, GET by ID, and listing with cursor pagination.
- See [Errors](errors.md) for status codes and error handling.

## What this documentation does not cover

- Production deployment URL or uptime guarantees.
- Exactly-once delivery or guaranteed delivery times.
- Delivery provider selection or retry behavior beyond persistence of the `PENDING` record.
