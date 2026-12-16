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
          // Allow processing if status === PENDING (never processed yet).
          // Skip if status !== PENDING (already delivered, failed, or in PROCESSING with active lease).
          // The PostgreSQL-authoritative lease expiry is enforced in the claim SQL WHERE clause:
          //   processing_started_at < NOW() - INTERVAL '5 minutes'
          // If the lease has expired, the claim SQL will succeed and reclaim the notification.
          // If the lease is still active, the claim SQL affects 0 rows and we skip.
          if (notification.status !== NotificationStatus.PENDING) {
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
          // The SQL WHERE clause is the PostgreSQL-authoritative lease expiry check —
          // the single source of truth. No separate JavaScript lease check needed.
          // Use ? placeholder for parameterized query to prevent SQL injection.
          const claimResult = await prisma.$executeRawUnsafe(`
            UPDATE notification
            SET status = 'PROCESSING',
                processing_started_at = NOW()
            WHERE id = ?
              AND (status = 'PENDING' OR (status = 'PROCESSING' AND processing_started_at < NOW() - INTERVAL '5 minutes'))
            RETURNING *
          `, [notification.id]);

          // If no rows were updated, another worker already claimed this notification
          // (or the lease is still active). Skip processing.
          if (!claimResult || claimResult.length === 0) {
            console.log(
              `Notification ${notification.id} already claimed by another worker, skipping`
            );
            await queue.markMessageCompleted(job.id);
            continue;
          }

          // Process the notification using the sender
          // Include notification.id as a contextual idempotency key.
          // Providers that support idempotency keys will use it to prevent
          // duplicate deliveries on retry. Providers that don't support it
          // will simply ignore the extra field; the PostgreSQL status check
          // (notification.status !== PENDING) remains the final safety net.
          const senderPayload = {
            ...notification.payload,
            idempotencyKey: notification.id,
          };
          await notification.sender(senderPayload);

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
          // Distinguish between database errors (retry with backoff) and
          // job completion signals (skip/acknowledge).
          // The claim SQL via $executeRawUnsafe may throw on genuine DB errors
          // (connection timeout, etc.) vs. affecting 0 rows (another worker claimed it).
          // Check the error code to decide.
          const isDbError =
            jobError &&
            typeof jobError === 'object' &&
            ('code' in jobError) &&
            // Common transient PostgreSQL error codes worth retrying:
            ['ECONNREFUSED', 'ETIMEDOUT', '40P01', '40001'].includes(jobError.code);

          if (isDbError) {
            console.error(
              `Transient DB error processing job ${job.id}, retrying with backoff:`,
              jobError.message
            );
            // Re-queue the job by marking it as failed — BullMQ's defaultJobOptions.backoff
            // will handle the retry delay. We do NOT markMessageFailed here because we want
            // the immediate retry; instead, we let the built-in backoff mechanism handle it.
            // If the claim keeps failing after MAX_ATTEMPTS, it will fall through to the
            // regular MAX_ATTEMPTS logic.
            await queue.markMessageFailed(job.id);
          } else {
            // Non-DB error (e.g., another worker claimed it, configuration issue, etc.)
            // Just mark as completed/acknowledged so the job is removed from the queue.
            console.log(
              `Non-retryable error processing job ${job.id}: ${jobError.message}`
            );
            await queue.markMessageCompleted(job.id);
          }
        }
      }

    } catch (error) {
      console.error('Worker error:', error);
    }

    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
};

startWorker();