import {Router} from 'express';
import authRoutes from './auth.routes.js';

const router = Router();

// Sample route
router.get('/', (req, res) => {
    res.status(200).json({message: 'Welcome to the Notification API'});
});

// Auth routes
router.use('/auth', authRoutes);

export default router;