import { createNotification, getNotificationById } from '../services/notification.service.js';

const createNotificationController = async (req, res, next) => {
    try {
        const project = req.project; // Assume project is attached to req
        const body = req.body;
        const notification = await createNotification(project, body);

        // create db record if valid notification
        return res.status(201).json(notification);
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

export { createNotificationController, getNotificationController };