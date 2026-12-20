# Authentication

NotifyX uses two distinct authentication mechanisms, depending on which part of the API you are calling:

| Mechanism | Used for | Header |
|---|---|---|
| API key | Notification endpoints (`POST`, `GET /api/notifications*`) | `x-api-key` |
| JWT access token | Project and API-key management (`/api/projects/*`, `/api/projects/:projectId/apikeys*`) | `Authorization: Bearer <token>` |

Do not mix them: notification endpoints will not accept a JWT, and management endpoints will not accept an `x-api-key`.

## 1. API-key authentication (notification endpoints)

Send your project's active API key as the raw header value:

```sh
curl http://localhost:3000/api/notifications \
  -H "x-api-key: sk_live_<64 hex characters>"
```

The server hashes the value with SHA-256 and matches it against `keyHash` for the project's API keys. The matched project is attached to the request and scopes all notification queries.

API key behavior:
- Format: `sk_live_` followed by 64 lowercase hex characters (32 random bytes).
- Only `ACTIVE` keys on an `ACTIVE` project are accepted.
- Revoked keys return 403.
- Missing key returns 401.
- Invalid key returns 403.

## 2. JWT authentication (project and API-key management)

Project creation, retrieval, update, deletion, and API-key management require a JWT access token:

```sh
curl http://localhost:3000/api/projects/:projectId/apikeys \
  -H "Authorization: Bearer <jwt-access-token>"
```

The token is verified and `req.user` (`{ userId, email }`) is attached. Missing or malformed `Authorization: Bearer <token>` returns 401 (`TOKEN_REQUIRED`). An invalid or expired token returns 401 (`INVALID_TOKEN`).

## API-key management

All management endpoints are JWT-authenticated and require that the project belongs to the authenticated user.

### Create an API key

`POST /api/projects/:projectId/apikeys`

Response (201):

```json
{
  "message": "API key generated successfully, You will not see it again",
  "apiKey": "sk_live_<64 hex characters>"
}
```

The plaintext API key is returned **only once**. It is not stored in recoverable form; only the SHA-256 hash (`keyHash`) is persisted. Save it immediately — you will not see it again.

### List API keys

`GET /api/projects/:projectId/apikeys`

Response (200):

```json
{
  "success": true,
  "data": [
    {
      "Id": "550e8400-e29b-41d4-a716-446655440000",
      "keyPrefix": "sk_live_aaaa....",
      "status": "ACTIVE",
      "createdAt": "2024-01-01T10:00:00.000Z",
      "updatedAt": "2024-01-01T10:00:00.000Z"
    }
  ],
  "message": "API keys retrieved successfully"
}
```

Only `keyPrefix` (first 8 characters + `...`) is returned. The full key and `keyHash` are never exposed.

### Revoke an API key

`DELETE /api/projects/:projectId/apikeys/:apiKeyId`

Response (200):

```json
{
  "success": true,
  "data": {
    "Id": "...",
    "keyPrefix": "sk_live_aaaa....",
    "status": "REVOKED",
    "createdAt": "...",
    "updatedAt": "..."
  },
  "message": "API key revoked successfully"
}
```

Revoking an already-revoked key is idempotent and returns 200 with `status: "REVOKED"`.

### Rotate an API key

`POST /api/projects/:projectId/apikeys/:apiKeyId/rotate`

Atomically revokes the old active key and creates a replacement.

Response (200):

```json
{
  "success": true,
  "data": {
    "apiKey": "sk_live_<new 64 hex characters>"
  },
  "message": "API key rotated successfully. Save this key now — you will not see it again."
}
```

The new plaintext key is returned once. Rotating a non-active key returns 409 (`KEY_NOT_ACTIVE`); a nonexistent key returns 404 (`API_KEY_NOT_FOUND`).

## Errors relevant to authentication

| Status | Meaning | Code |
|---|---|---|
| 401 | API key missing | (message only) |
| 401 | JWT missing or malformed | `TOKEN_REQUIRED` |
| 401 | JWT invalid or expired | `INVALID_TOKEN` |
| 403 | API key invalid | (message only) |
| 403 | API key revoked | (message only) |
| 403 | Project missing or inactive | (message only) |
| 404 | Project not found / not owned by user | `PROJECT_NOT_FOUND` |
| 404 | API key not found | `API_KEY_NOT_FOUND` |
| 409 | Cannot rotate non-active key | `KEY_NOT_ACTIVE` |

## What this documentation does not cover

- JWT issuance (login/token endpoints are not part of the notification surface documented here).
- Production deployment URL or token signing keys.
- Exactly-once delivery or guaranteed delivery times.
