import { Router } from 'express';
import { generateApiKey, listApiKeysController } from '../controllers/apiKey.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';

const router = Router();
router.post('/projects/:projectId/apikeys', authenticate, generateApiKey);
router.get('/projects/:projectId/apikeys', authenticate, listApiKeysController);

export default router;
