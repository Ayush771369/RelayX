import { Router } from 'express';
import authRoutes from './auth.routes.js';
import projectRoutes from './project.routes.js';

const router = Router();

// Sample route
router.get('/', (req, res) => {
    res.status(200).json({ message: 'Welcome to the Notification API' });
});

// Auth routes
router.use('/auth', authRoutes);

// Project routes
router.use('/projects', projectRoutes);

export default router;