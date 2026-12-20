import { prisma } from '../config/prisma.client.js';
import { OutboxStatus } from '@prisma/client';
import { AppError } from '../utils/appError.js';


const getNotificationById = async (notificationId, projectId) => {
    const notification = await prisma.notification.findFirst({
        where: {
            id: notificationId,
            projectId,
        },
        select: {
            id: true,
            type: true,
            status: true,
            createdAt: true,
            updatedAt: true,
            payload: true,
            provider: true,
            provider_outcome: true,
            provider_outcome_at: true,
        },
    });

    if (!notification) {
        throw new AppError('Notification not found', 404, 'NOTIFICATION_NOT_FOUND');
    }

    return notification;
};

const createNotification = async (project, data) => {
    const {type, payload} = data;
    if (!type || !payload) {
        throw new Error('Invalid notification data');
    }

    if (type === 'EMAIL') {
        if(!payload.to || !payload.subject || !payload.body) {
            throw new Error('Invalid email notification payload');
        }
    }
    if (type === 'SMS') {
        if(!payload.to || !payload.message) {
            throw new Error('Invalid SMS notification payload');
        }
    }
    if (type === 'PUSH') {
        if(!payload.deviceId || !payload.message) {
            throw new Error('Invalid push notification payload');
        }
    }
    if(type === "WEBHOOK") {
        if(!payload.url || !payload.event || !payload.data) {
            throw new Error('Invalid webhook notification payload');
        }
    }

    // Atomic transaction: create Notification + OutboxEvent together
    const result = await prisma.$transaction(async (tx) => {
        // 1. Create Notification record
        const notification = await tx.notification.create({
            data: {
                projectId: project.Id,
                type,
                payload,
                status: 'PENDING',
            },
        });

        // 2. Create OutboxEvent linked to the notification
        const outboxEvent = await tx.outboxEvent.create({
            data: {
                entity_type: 'notification',
                entity_id: notification.id,
                event_type: `notification_${type}_send`,
                payload: {
                    ...payload,
                    notificationId: notification.id,
                },
                status: OutboxStatus.PENDING,
            },
        });

        return { notification, outboxEvent };
    });

    return result;
};


export {
    createNotification,
    getNotificationById,
};