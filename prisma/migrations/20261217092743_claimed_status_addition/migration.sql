-- AlterEnum
ALTER TYPE "OutboxStatus" ADD VALUE 'CLAIMED';

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "processing_started_at" TIMESTAMP(3);

-- RenameIndex
ALTER INDEX "OutboxEvent_status_created_idx" RENAME TO "OutboxEvent_status_created_at_idx";
