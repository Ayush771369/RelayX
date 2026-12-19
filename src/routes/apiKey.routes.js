import { Router } from 'express';
import { generateApiKey } from '../controllers/apiKey.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';

const router = Router();
router.post('/projects/:projectId/apikeys', authenticate, generateApiKey);

export default router;
