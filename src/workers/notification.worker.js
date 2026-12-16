import 'dotenv/config';
import { NotificationStatus } from '@prisma/client';
import { prisma } from '../config/prisma.client.js';
import { Queue } from 'bullmq';

const BATCH_SIZE = 10;
const MAX_ATTEMPTS = 3;
const POLL_INTERVAL_MS = 2000;
const NOTIFICATION_QUEUE_NAME = 'notification-queue';
const PROCESSING_LEASE_MS = 5 * 60 * 1000; // 5 minutes - must be less than relay's 10-min lease
const BULLMQ_VISIBILITY_TIMEOUT = 5 * 60 * 1000; // 5 minutes - less than 10-min relay lease
const BULLMQ_LOCK_DURATION = 5 * 60 * 1000; // 5 minutes in milliseconds

const startWorker = async () => {
  console.log('Notification worker started');

  const queue = new Queue(NOTIFICATION_QUEUE_NAME, {
    connection: { url: process.env.REDIS_URL },
    // Visibility timeout less than 10-min relay lease (10 * 60 * 1000 ms)
    // so crashed jobs become visible for other workers/relay recovery before
    // the relay's 10-min lease expires and revokes the claim.
    visibilityTimeout: BULLMQ_VISIBILITY_TIMEOUT,
    // lockDuration: 300000 (5 minutes in milliseconds).
    // BullMQ automatically extends this lock in the background (every lockDuration / 2 by default)
    // as long as the Node.js event loop isn't frozen.
    // If the worker crashes, the lock expires after 5 minutes, BullMQ marks the job as stalled,
    // and another worker picks it up.
    lockDuration: BULLMQ_LOCK_DURATION,
    defaultJobOptions: {
      attempts: MAX_ATTEMPTS,
      backoff: {
        retries: 3,
        delay: 2000
      }
    }
  });

  while (true) {
    try {
      // Fetch jobs from BullMQ queue
      const jobs = await queue.getMessages(BATCH_SIZE);

      if (jobs.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        continue;
      }

      // Process each job
      for (const job of jobs) {
        try {
          const { outboxEventId, entity_type, entity_id, event_type, payload } = job.data;

          // Look up the outbox event to find associated notification
          const outboxEvent = await prisma.outboxEvent.findUnique({
            where: { id: outboxEventId },
            include: { notification: true }
          });

          if (!outboxEvent || !outboxEvent.notification) {
            console.error(`Outbox event ${outboxEventId} not found or has no notification`);
            // Mark job as completed so it's not retried indefinitely
            await queue.add('process-notification', job.data, { attempts: 1 });
            await queue.markMessageCompleted(job.id);
            continue;
          }

          const notification = outboxEvent.notification;

          // IDEMPOTENCY CHECK & CLAIM:
          // Allow processing if:
          // 1. status === PENDING (never processed yet)
          // 2. status === PROCESSING and processing_started_at is older than PROCESSING_LEASE_MS
          //    (stale claim from a previous worker crash) - allows recovery
          // Skip if status === SENT (already delivered) or FAILED (already failed).
          // This prevents duplicate sends while allowing recovery of stale processing.
          if (
            notification.status !== NotificationStatus.PENDING &&
            !(
              notification.status === NotificationStatus.PROCESSING &&
              notification.processing_started_at &&
              Date.now() - notification.processing_started_at.getTime() > PROCESSING_LEASE_MS
            )
          ) {
            console.log(
              `Notification ${notification.id} already processed (status: ${notification.status}), skipping`
            );
            await queue.markMessageCompleted(job.id);
            continue;
          }

          // CLAIM the notification with conditional update:
          // Atomically set status=PROCESSING and processing_started_at only if:
          // - status is PENDING (new claim), OR
          // - status is PROCESSING and lease has expired (stale claim recovery)
          // Uses raw SQL conditional UPDATE to prevent two workers from claiming the same notification.
          const claimResult = await prisma.$executeRawUnsafe(`
            UPDATE notification
            SET status = 'PROCESSING',
                processing_started_at = NOW()
            WHERE id = ${notification.id}
              AND (status = 'PENDING' OR (status = 'PROCESSING' AND processing_started_at < NOW() - INTERVAL '5 minutes'))
            RETURNING *
          `);

          // If no rows were updated, another worker already claimed this notification
          // (or the lease is still active). Skip processing.
          if (!claimResult || claimResult.length === 0) {
            console.log(
              `Notification ${notification.id} already claimed by another worker, skipping`
            );
            await queue.markMessageCompleted(job.id);
            continue;
          }

          // Mark notification as PROCESSING (we already claimed it above)
          // This is a formality since the raw SQL already set status=PROCESSING,
          // but we also ensure processing_started_at is properly set.
          await prisma.notification.update({
            where: { id: notification.id },
            data: { status: NotificationStatus.PROCESSING, processing_started_at: new Date() },
          });

          // Process the notification using the sender
          try {
            await notification.sender(notification.payload || {});

            // Update notification status from PROCESSING to SENT
            await prisma.notification.update({
              where: { id: notification.id },
              data: {
                status: NotificationStatus.SENT,
                sentAt: new Date(),
              },
            });

            // Update OutboxEvent status to PUBLISHED
            await prisma.outboxEvent.update({
              where: { id: outboxEventId },
              data: { status: 'PUBLISHED' }
            });

            // Mark the BullMQ message as completed
            await queue.markMessageCompleted(job.id);

            console.log(`Processed notification ${notification.id} from outbox ${outboxEventId}`);
          } catch (sendError) {
            // Notification send failed
            const nextAttempt = (job.attempts || 0) + 1;

            // Update OutboxEvent attempts and status
            await prisma.outboxEvent.update({
              where: { id: outboxEventId },
              data: { attempts: nextAttempt }
            });

            if (nextAttempt >= MAX_ATTEMPTS) {
              // Mark as failed after max attempts
              await prisma.outboxEvent.update({
                where: { id: outboxEventId },
                data: { status: 'FAILED' }
              });

              // Update notification status to FAILED
              await prisma.notification.update({
                where: { id: notification.id },
                data: {
                  status: NotificationStatus.FAILED,
                  lastError: sendError.message,
                },
              });
            }

            // Mark the BullMQ message as failed (will be retried)
            await queue.markMessageFailed(job.id);

            console.error(`Failed to send notification ${notification.id} (attempt ${nextAttempt}):`, sendError.message);
          }

        } catch (jobError) {
          console.error(`Error processing job ${job.id}:`, jobError.message);
          // Mark as failed
          await queue.markMessageFailed(job.id);
        }
      }

    } catch (error) {
      console.error('Worker error:', error);
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
};

startWorker();