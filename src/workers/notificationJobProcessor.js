import { ProviderOutcomeType } from '../providers/provider.contract.js';

export function createNotificationJobProcessor({
    prisma,
    sendNotification,
    NotificationStatus,
    ProviderOutcome
}) {
    async function loadNotification(entityId) {
        const notification = await prisma.notification.findUnique({ where: { id: entityId } });
        if (!notification) throw new Error(`Notification ${entityId} not found`);
        return notification;
    }

    async function markProcessing(notification) {
        if ([NotificationStatus.SENT, NotificationStatus.FAILED, NotificationStatus.DELIVERY_UNKNOWN]
            .includes(notification.status)) return false;
        if (notification.status === NotificationStatus.PENDING) {
            const updated = await prisma.notification.updateMany({
                where: { id: notification.id, status: NotificationStatus.PENDING },
                data: {
                    status: NotificationStatus.PROCESSING,
                    provider_request_key: notification.provider_request_key ?? notification.id,
                    processing_started_at: notification.processing_started_at ?? new Date()
                }
            });
            return updated.count === 1;
        }
        return notification.status === NotificationStatus.PROCESSING;
    }

    async function persistProviderOutcome(notification, outcome) {
        await prisma.notification.update({
            where: { id: notification.id },
            data: {
                provider_request_key: notification.provider_request_key ?? notification.id,
                provider_outcome: outcome,
                provider_outcome_at: new Date()
            }
        });
    }

    async function persistSent(notification) {
        await prisma.notification.update({
            where: { id: notification.id },
            data: { status: NotificationStatus.SENT }
        });
    }

    async function persistUnknown(notification) {
        await prisma.notification.update({
            where: { id: notification.id },
            data: {
                status: NotificationStatus.DELIVERY_UNKNOWN,
                provider_outcome: ProviderOutcome.OUTCOME_UNKNOWN,
                provider_outcome_at: new Date()
            }
        });
    }

    return async function processNotificationJob(job) {
        const { entity_id: entityId } = job.data;
        if (!entityId) throw new Error('Notification job is missing entity_id');

        const notification = await loadNotification(entityId);
        if ([NotificationStatus.SENT, NotificationStatus.FAILED, NotificationStatus.DELIVERY_UNKNOWN]
            .includes(notification.status)) {
            return { notificationId: notification.id, status: notification.status };
        }

        const knownSuccess = job.data.providerOutcome === ProviderOutcomeType.DEFINITIVE_SUCCESS ||
            notification.provider_outcome === ProviderOutcome.DEFINITIVE_SUCCESS;
        const knownUnknown = job.data.providerOutcome === ProviderOutcomeType.OUTCOME_UNKNOWN ||
            notification.provider_outcome === ProviderOutcome.OUTCOME_UNKNOWN;

        if (knownSuccess) {
            await persistSent(notification);
            return { notificationId: notification.id, status: NotificationStatus.SENT };
        }
        if (knownUnknown) {
            await persistUnknown(notification);
            return { notificationId: notification.id, status: NotificationStatus.DELIVERY_UNKNOWN };
        }

        const canProcess = await markProcessing(notification);
        if (!canProcess) return { notificationId: notification.id, status: notification.status };

        const handoffMs = Date.now() - notification.createdAt.getTime();
        console.log(
            `notification_handoff notificationId=${notification.id} type=${notification.type} ` +
            `projectId=${notification.projectId} handoffMs=${handoffMs}`
        );

        const providerResult = await sendNotification(notification, notification.id);

        if (providerResult.outcome === ProviderOutcomeType.DEFINITIVE_SUCCESS) {
            try {
                await persistProviderOutcome(notification, ProviderOutcome.DEFINITIVE_SUCCESS);
            } catch (databaseError) {
                await job.updateData({
                    ...job.data,
                    providerOutcome: ProviderOutcomeType.DEFINITIVE_SUCCESS,
                    providerExecutionComplete: true,
                    providerRequestIdentity: notification.id
                });
                throw new Error(`SENT_PERSISTENCE_PENDING:${notification.id}`, { cause: databaseError });
            }

            await job.updateData({
                ...job.data,
                providerOutcome: ProviderOutcomeType.DEFINITIVE_SUCCESS,
                providerExecutionComplete: true,
                providerRequestIdentity: notification.id
            });

            try {
                await persistSent(notification);
            } catch (databaseError) {
                throw new Error(`SENT_PERSISTENCE_PENDING:${notification.id}`, { cause: databaseError });
            }
            return { notificationId: notification.id, status: NotificationStatus.SENT };
        }

        if (providerResult.outcome === ProviderOutcomeType.OUTCOME_UNKNOWN) {
            await job.updateData({
                ...job.data,
                providerOutcome: ProviderOutcomeType.OUTCOME_UNKNOWN,
                providerExecutionComplete: true,
                providerRequestIdentity: notification.id
            });
            await persistUnknown(notification);
            return { notificationId: notification.id, status: NotificationStatus.DELIVERY_UNKNOWN };
        }

        throw new Error(providerResult.error || 'Definitive provider failure');
    };
}
