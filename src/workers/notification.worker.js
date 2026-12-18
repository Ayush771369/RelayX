import 'dotenv/config';
import { NotificationStatus, ProviderOutcome } from '@prisma/client';
import { Worker } from 'bullmq';
import { prisma } from '../config/prisma.client.js';
import { sendNotification } from '../services/notificationSender.service.js';
import { ProviderOutcomeType } from '../providers/provider.contract.js';
import { createNotificationJobProcessor } from './notificationJobProcessor.js';
import { persistTerminalNotificationState } from './terminalNotificationState.js';

const NOTIFICATION_QUEUE_NAME = process.env.NOTIFICATION_QUEUE_NAME || 'notification-queue';
const MAX_ATTEMPTS = 3;
const BACKOFF_DELAY_MS = 2000;

let worker;

async function loadNotification(entityId) {
    const notification = await prisma.notification.findUnique({ where: { id: entityId } });
    if (!notification) throw new Error(`Notification ${entityId} not found`);
    return notification;
}

async function persistSent(notification) {
    await prisma.notification.update({
        where: { id: notification.id },
        data: { status: NotificationStatus.SENT }
    });
}

async function persistTerminalFailure(notificationId, status, providerOutcome, error) {
    await persistTerminalNotificationState({
        prisma,
        notificationId,
        status,
        providerOutcome,
        error
    });
}

export const processNotificationJob = createNotificationJobProcessor({
    prisma,
    sendNotification,
    NotificationStatus,
    ProviderOutcome
});

export async function startWorker() {
    if (worker) return worker;

    worker = new Worker(NOTIFICATION_QUEUE_NAME, processNotificationJob, {
        connection: { url: process.env.REDIS_URL },
        concurrency: Number(process.env.NOTIFICATION_WORKER_CONCURRENCY || 5),
        lockDuration: Number(process.env.NOTIFICATION_WORKER_LOCK_DURATION_MS || 300000)
    });

    worker.on('completed', job => console.log(`Notification job ${job.id} completed`));

    worker.on('failed', async (job, error) => {
        if (!job) return;
        const maxAttempts = job.opts.attempts ?? MAX_ATTEMPTS;
        if (job.attemptsMade < maxAttempts) return;

        const entityId = job.data?.entity_id;
        if (!entityId) return;

        try {
            if (job.data?.providerOutcome === ProviderOutcomeType.DEFINITIVE_SUCCESS) {
                try {
                    await persistSent(await loadNotification(entityId));
                } catch {
                    await persistTerminalFailure(
                        entityId,
                        NotificationStatus.DELIVERY_UNKNOWN,
                        ProviderOutcome.DEFINITIVE_SUCCESS,
                        error
                    );
                }
                return;
            }
            if (job.data?.providerOutcome === ProviderOutcomeType.OUTCOME_UNKNOWN) {
                await persistTerminalFailure(
                    entityId,
                    NotificationStatus.DELIVERY_UNKNOWN,
                    ProviderOutcome.OUTCOME_UNKNOWN,
                    error
                );
                return;
            }
            await persistTerminalFailure(
                entityId,
                NotificationStatus.FAILED,
                ProviderOutcome.DEFINITIVE_FAILURE,
                error
            );
        } catch (databaseError) {
            console.error(
                `Terminal notification state ${entityId} could not be persisted`,
                databaseError.message
            );
        }
    });

    worker.on('error', error => console.error('Notification worker error:', error.message));
    return worker;
}

export async function stopWorker() {
    if (worker) {
        await worker.close();
        worker = undefined;
    }
}

export { MAX_ATTEMPTS, BACKOFF_DELAY_MS };
