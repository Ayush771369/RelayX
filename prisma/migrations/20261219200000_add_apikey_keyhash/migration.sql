-- Add keyHash column for hashed API key storage (nullable initially)
ALTER TABLE "APIKey" ADD COLUMN "keyHash" TEXT;

-- Add unique constraint on keyHash
CREATE UNIQUE INDEX "APIKey_keyHash_key" ON "APIKey" ("keyHash");
