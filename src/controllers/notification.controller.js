import {
  createNotification,
  getNotificationById,
  listNotifications,
} from '../services/notification.service.js';
import { NotificationStatus, NotificationType } from '@prisma/client';

const createNotificationController = async (req, res, next) => {
    try {
        const project = req.project; // Assume project is attached to req
        const body = req.body;
        const result = await createNotification(project, body);

        return res.status(201).json({
            success: true,
            data: result.notification,
            message: 'Notification created successfully',
        });
    } catch (error) {
        next(error);
    }
};

const getNotificationController = async (req, res, next) => {
    try {
        const project = req.project;
        const { notificationId } = req.params;
        const notification = await getNotificationById(notificationId, project.Id);

        return res.status(200).json({
            success: true,
            data: notification,
            message: 'Notification retrieved successfully',
        });
    } catch (error) {
        next(error);
    }
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const parseLimit = (raw) => {
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_LIMIT;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new AppError('limit must be a positive integer', 400, 'INVALID_LIMIT');
  }
  return Math.min(parsed, MAX_LIMIT);
};

const listNotificationsController = async (req, res, next) => {
  try {
    const project = req.project;
    const { limit, cursor, status, type } = req.query;

    if (status !== undefined && !Object.values(NotificationStatus).includes(status)) {
      throw new AppError(
        `Invalid status. Allowed: ${Object.values(NotificationStatus).join(', ')}`,
        400,
        'INVALID_STATUS'
      );
    }

    if (type !== undefined && !Object.values(NotificationType).includes(type)) {
      throw new AppError(
        `Invalid type. Allowed: ${Object.values(NotificationType).join(', ')}`,
        400,
        'INVALID_TYPE'
      );
    }

    const parsedLimit = parseLimit(limit);

    const { data, nextCursor, hasMore } = await listNotifications(project.Id, {
      limit: parsedLimit,
      cursor,
      status,
      type,
    });

    return res.status(200).json({
      success: true,
      data,
      pagination: {
        limit: parsedLimit,
        nextCursor: nextCursor ?? null,
        hasMore,
      },
    });
  } catch (error) {
    next(error);
  }
};

export { createNotificationController, getNotificationController, listNotificationsController };