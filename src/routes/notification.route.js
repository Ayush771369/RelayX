import { Router } from 'express';
import {
  createNotificationController,
  getNotificationController,
  listNotificationsController,
} from '../controllers/notification.controller.js';
import apiKeyMiddleware from '../middlewares/apiKey.middleware.js';
import rateLimiterMiddleware from '../middlewares/rateLimit.middleware.js';

const router = Router();

router.post('/notifications', apiKeyMiddleware, rateLimiterMiddleware, createNotificationController);
router.get('/notifications', apiKeyMiddleware, rateLimiterMiddleware, listNotificationsController);
router.get('/notifications/:notificationId', apiKeyMiddleware, getNotificationController);
export default router;