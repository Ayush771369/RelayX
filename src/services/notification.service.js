import { prisma } from '../config/prisma.client.js';
import { OutboxStatus, NotificationStatus, NotificationType } from '@prisma/client';
import { AppError } from '../utils/appError.js';
import crypto from 'crypto';

const SUPPORTED_TYPES = Object.values(NotificationType);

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
};const getNotificationById = async (notificationId, projectId) => {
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

const createNotification = async (project, data, tx = prisma) => {
    const {type, payload} = data;
    if (!type || !payload) {
        throw new AppError('Missing notification type or payload', 400, 'MISSING_NOTIFICATION_DATA');
    }

    if (!SUPPORTED_TYPES.includes(type)) {
        throw new AppError(
            `Unsupported notification type '${type}'. Supported: ${SUPPORTED_TYPES.join(', ')}`,
            400,
            'UNSUPPORTED_NOTIFICATION_TYPE'
        );
    }

    if (type === 'EMAIL') {
        if (!payload.to || !payload.subject || !payload.body) {
            throw new AppError('Invalid email notification payload', 400, 'INVALID_EMAIL_NOTIFICATION_PAYLOAD');
        }
    }
    if (type === 'SMS') {
        if (!payload.to || !payload.message) {
            throw new AppError('Invalid SMS notification payload', 400, 'INVALID_SMS_NOTIFICATION_PAYLOAD');
        }
    }
    if (type === 'PUSH') {
        if (!payload.deviceId || !payload.message) {
            throw new AppError('Invalid push notification payload', 400, 'INVALID_PUSH_NOTIFICATION_PAYLOAD');
        }
    }
    if (type === 'WEBHOOK') {
        if (!payload.url || !payload.event || !payload.data) {
            throw new AppError('Invalid webhook notification payload', 400, 'INVALID_WEBHOOK_NOTIFICATION_PAYLOAD');
        }
    }

    // Single-round-trip atomic write: insert Notification + OutboxEvent in one
    // SQL statement via a CTE. Preserves full ACID atomicity (both inserts
    // commit or roll back together) while cutting 4 WAN round trips down to 1.
    const notificationId = crypto.randomUUID();
    const outboxEventId = crypto.randomUUID();
    const eventType = `notification_${type}_send`;
    const outboxPayload = { ...payload, notificationId };
    const payloadJson = JSON.stringify(payload);
    const outboxPayloadJson = JSON.stringify(outboxPayload);

    const [row] = await tx.$queryRaw`
        WITH new_notification AS (
            INSERT INTO "Notification" ("id", "projectId", "type", "payload", "status", "createdAt", "updatedAt")
            VALUES (${notificationId}, ${project.Id}, ${type}::"NotificationType", ${payloadJson}::jsonb, 'PENDING'::"NotificationStatus", NOW(), NOW())
            RETURNING "id" AS "n_id", "projectId" AS "n_projectId", "type" AS "n_type",
                      "payload" AS "n_payload", "status" AS "n_status",
                      "createdAt" AS "n_createdAt", "updatedAt" AS "n_updatedAt"
        ),
        new_outbox AS (
            INSERT INTO "OutboxEvent" ("id", "entity_type", "entity_id", "event_type", "payload", "status", "created_at")
            SELECT ${outboxEventId}, 'notification', "n_id", ${eventType}, ${outboxPayloadJson}::jsonb, 'PENDING'::"OutboxStatus", NOW()
            FROM new_notification
            RETURNING "id" AS "o_id", "entity_type" AS "o_entity_type", "entity_id" AS "o_entity_id",
                      "event_type" AS "o_event_type", "payload" AS "o_payload", "status" AS "o_status",
                      "created_at" AS "o_created_at"
        )
        SELECT
            n."n_id", n."n_projectId", n."n_type", n."n_payload", n."n_status", n."n_createdAt", n."n_updatedAt",
            o."o_id", o."o_entity_type", o."o_entity_id", o."o_event_type", o."o_payload", o."o_status", o."o_created_at"
        FROM new_notification n CROSS JOIN new_outbox o
    `;

    const parseJson = (value) => {
        if (typeof value === 'string') {
            try { return JSON.parse(value); } catch { return value; }
        }
        return value;
    };

    const notification = {
        id: row.n_id,
        projectId: row.n_projectId,
        type: row.n_type,
        payload: parseJson(row.n_payload),
        status: row.n_status,
        createdAt: row.n_createdAt,
        updatedAt: row.n_updatedAt,
    };

    const outboxEvent = {
        id: row.o_id,
        entity_type: row.o_entity_type,
        entity_id: row.o_entity_id,
        event_type: row.o_event_type,
        payload: parseJson(row.o_payload),
        status: row.o_status,
        created_at: row.o_created_at,
    };

    return { notification, outboxEvent };
};


export {
    createNotification,
    getNotificationById,
    listNotifications,
};