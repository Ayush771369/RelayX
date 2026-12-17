import 'dotenv/config';
import { NotificationStatus } from '@prisma/client';
import { Worker } from 'bullmq';
import { prisma } from '../config/prisma.client.js';
import { sendNotification } from '../services/notificationSender.service.js';

const NOTIFICATION_QUEUE_NAME = 'notification-queue';
const MAX_ATTEMPTS = 3;
const BACKOFF_DELAY_MS = 2000;

let worker;

async function loadNotification(entityId) {
    const notification = await prisma.notification.findUnique({
        where: { id: entityId }
    });
    if (!notification) {
        throw new Error(`Notification ${entityId} not found`);
    }
    return notification;
}

async function markProcessing(notification) {
    if (notification.status === NotificationStatus.SENT ||
        notification.status === NotificationStatus.FAILED) {
        return false;
    }

    if (notification.status === NotificationStatus.PENDING) {
        const updated = await prisma.notification.updateMany({
            where: { id: notification.id, status: NotificationStatus.PENDING },
            data: {
                status: NotificationStatus.PROCESSING,
                processing_started_at: notification.processing_started_at ?? new Date()
            }
        });
        return updated.count === 1;
    }

    return notification.status === NotificationStatus.PROCESSING;
}

async function processNotificationJob(job) {
    const { outboxEventId, entity_id: entityId } = job.data;
    if (!outboxEventId || !entityId) {
        throw new Error('Notification job is missing outboxEventId or entity_id');
    }

    const notification = await loadNotification(entityId);
    if (notification.status === NotificationStatus.SENT ||
        notification.status === NotificationStatus.FAILED) {
        return { notificationId: notification.id, status: notification.status };
    }

    const canProcess = await markProcessing(notification);
    if (!canProcess) return { notificationId: notification.id, status: notification.status };

    try {
        await sendNotification(notification);
    } catch (providerError) {
        throw providerError;
    }

    try {
        await prisma.notification.update({
            where: { id: notification.id },
            data: { status: NotificationStatus.SENT }
        });
    } catch (databaseError) {
        console.error(
            `Provider succeeded but notification ${notification.id} status could not be persisted`,
            databaseError.message
        );
        throw new Error(`AMBIGUOUS_PROVIDER_SUCCESS:${notification.id}`, { cause: databaseError });
    }

    return { notificationId: notification.id, status: NotificationStatus.SENT };
}

export async function startWorker() {
    if (worker) return worker;

    worker = new Worker(NOTIFICATION_QUEUE_NAME, processNotificationJob, {
        connection: { url: process.env.REDIS_URL },
        concurrency: Number(process.env.NOTIFICATION_WORKER_CONCURRENCY || 5),
        lockDuration: Number(process.env.NOTIFICATION_WORKER_LOCK_DURATION_MS || 300000)
    });

    worker.on('completed', (job) => {
        console.log(`Notification job ${job.id} completed`);
    });

    worker.on('failed', async (job, error) => {
        if (!job) return;
        const maxAttempts = job.opts.attempts ?? MAX_ATTEMPTS;
        if (job.attemptsMade < maxAttempts) return;

        const entityId = job.data?.entity_id;
        if (!entityId) return;

        try {
            await prisma.notification.update({
                where: { id: entityId },
                data: {
                    status: NotificationStatus.FAILED,
                    lastError: error?.message ?? 'Notification delivery failed'
                }
            });
        } catch (databaseError) {
            console.error(
                `Failed job ${job.id} exhausted retries, but FAILED status could not be persisted`,
                databaseError.message
            );
        }
    });

    worker.on('error', (error) => {
        console.error('Notification worker error:', error.message);
    });

    return worker;
}

export async function stopWorker() {
    if (worker) {
        await worker.close();
        worker = undefined;
    }
}

export { MAX_ATTEMPTS, BACKOFF_DELAY_MS };
