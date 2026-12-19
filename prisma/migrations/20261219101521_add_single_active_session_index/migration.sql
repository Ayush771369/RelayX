-- Add partial unique index to enforce single active session per user
-- Only one session per user where revokedAt IS NULL (i.e., not revoked)
CREATE UNIQUE INDEX "AuthSession_userId_active_unique" ON "AuthSession" ("userId")
WHERE "revokedAt" IS NULL;
