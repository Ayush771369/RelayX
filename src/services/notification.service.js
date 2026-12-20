import { prisma } from '../config/prisma.client.js';
import { OutboxStatus, NotificationStatus, NotificationType } from '@prisma/client';
import { AppError } from '../utils/appError.js';

const SAFE_FIELDS = {
  id: true,
  type: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  payload: true,
  provider: true,
  provider_outcome: true,
  provider_outcome_at: true,
};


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

const listNotifications = async (
  projectId,
  { limit, cursor, status, type } = {},
  tx = prisma
) => {
  // Validate cursor belongs to the same project and matches active filters.
  if (cursor) {
    const cursorNotification = await tx.notification.findFirst({
      where: {
        id: cursor,
        projectId,
        ...(status ? { status } : {}),
        ...(type ? { type } : {}),
      },
      select: { id: true },
    });

    if (!cursorNotification) {
      throw new AppError(
        'Invalid cursor: notification not found for this project and filters',
        400,
        'INVALID_CURSOR'
      );
    }
  }

  const result = await tx.notification.findMany({
    where: {
      projectId,
      ...(status ? { status } : {}),
      ...(type ? { type } : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor } } : {}),
    select: SAFE_FIELDS,
  });

  const hasMore = result.length > limit;
  const data = hasMore ? result.slice(0, limit) : result;
  const nextCursor = hasMore ? data[limit - 1].id : null;

  return { data, nextCursor, hasMore };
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
    listNotifications,
};