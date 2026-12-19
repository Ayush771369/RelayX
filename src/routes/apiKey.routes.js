import { Router } from 'express';
import { generateApiKey, listApiKeysController, revokeApiKeyController, rotateApiKeyController } from '../controllers/apiKey.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';

const router = Router();
router.post('/projects/:projectId/apikeys', authenticate, generateApiKey);
router.get('/projects/:projectId/apikeys', authenticate, listApiKeysController);
router.delete('/projects/:projectId/apikeys/:apiKeyId', authenticate, revokeApiKeyController);
router.post('/projects/:projectId/apikeys/:apiKeyId/rotate', authenticate, rotateApiKeyController);

export default router;
