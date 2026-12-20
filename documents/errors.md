# Errors

NotifyX returns errors as JSON with a consistent top-level structure.

## Response structure

```json
{
  "success": false,
  "message": "Human-readable error message"
}
```

The HTTP status code is taken from the error's `status` property, defaulting to `500` when absent.

## Verified status codes and error codes

| Status | Code | Where it occurs | Notes |
|---|---|---|---|
| 200 | — | GET by ID, list, API-key list/revoke/rotate | Success |
| 201 | — | Create notification, create API key | Success |
| 400 | `MISSING_NOTIFICATION_DATA` | Create notification: `type` or `payload` missing | |
| 400 | `UNSUPPORTED_NOTIFICATION_TYPE` | Create notification: unknown `type` | |
| 400 | `INVALID_EMAIL_NOTIFICATION_PAYLOAD` | Create notification: EMAIL missing required fields | |
| 400 | `INVALID_SMS_NOTIFICATION_PAYLOAD` | Create notification: SMS missing required fields | |
| 400 | `INVALID_PUSH_NOTIFICATION_PAYLOAD` | Create notification: PUSH missing required fields | |
| 400 | `INVALID_WEBHOOK_NOTIFICATION_PAYLOAD` | Create notification: WEBHOOK missing required fields | |
| 400 | `INVALID_LIMIT` | List notifications: `limit` not a positive integer | |
| 400 | `INVALID_STATUS` | List notifications: invalid `status` filter | |
| 400 | `INVALID_TYPE` | List notifications: invalid `type` filter | |
| 400 | `INVALID_CURSOR` | List notifications: cursor not found for project/filters | |
| 400 | `VALIDATION_ERROR` | Zod validation failures (body/query/params) | Code only present when middleware includes it |
| 401 | (message only) | API key missing | No stable code |
| 401 | `TOKEN_REQUIRED` | JWT missing or malformed | |
| 401 | `INVALID_TOKEN` | JWT invalid or expired | |
| 403 | (message only) | API key invalid / revoked / project inactive | No stable code |
| 404 | `NOTIFICATION_NOT_FOUND` | GET by ID: missing or cross-project | |
| 404 | `PROJECT_NOT_FOUND` | Project or API-key management | |
| 404 | `API_KEY_NOT_FOUND` | API-key revoke/rotate | |
| 409 | `KEY_NOT_ACTIVE` | Rotate non-active API key | |
| 429 | (message only) | Rate limit exceeded (per-project minute/daily quota) | |
| 500 | `INTERNAL_ERROR` | Unexpected server error | Default when `status` is absent |

## Important caveats

- **Error codes are not guaranteed in every response.** The global error handler responds with `{ success: false, message }`. A machine-readable `code` is only present when the throwing middleware or controller attaches it via `AppError`. Some plain `Error` throws in the codebase carry no `status` or `code` and surface as 500.
- Some authentication and rate-limit errors return a message only, with no stable error code.
- The error message text may vary; do not depend on exact wording. Depend on HTTP status and, where present, the documented `code`.
- No `Retry-After` header is returned with 429 responses by the implementation.

## What this documentation does not cover

- Production deployment URL.
- Exactly-once delivery or guaranteed delivery times.
- Errors from third-party delivery providers beyond the persisted `provider_outcome` field.
