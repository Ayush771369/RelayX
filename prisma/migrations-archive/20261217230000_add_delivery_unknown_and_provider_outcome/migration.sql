ALTER TYPE "NotificationStatus" ADD VALUE 'DELIVERY_UNKNOWN';

CREATE TYPE "ProviderOutcome" AS ENUM (
    'PENDING',
    'DEFINITIVE_SUCCESS',
    'DEFINITIVE_FAILURE',
    'OUTCOME_UNKNOWN'
);

ALTER TABLE "Notification"
ADD COLUMN "provider_request_key" TEXT,
ADD COLUMN "provider_outcome" "ProviderOutcome" NOT NULL DEFAULT 'PENDING',
ADD COLUMN "provider_outcome_at" TIMESTAMP(3);
