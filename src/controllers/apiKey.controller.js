// controller logic for managing API keys
import { createApiKey, rotateApiKey } from '../services/apikey.service.js';
import { prisma } from '../config/prisma.client.js';
import { AppError } from '../utils/appError.js';
import { invalidateApiKeyCache } from '../middlewares/apiKey.middleware.js';

const generateApiKey = async (req, res, next) => {
    try {
        const { projectId } = req.params;
        const userId = req.user.userId;

        if (!projectId) {
            return res.status(400).json({ message: 'Project ID is required' });
        }

        // Verify project exists and belongs to authenticated user
        const project = await prisma.project.findUnique({
            where: { Id: projectId },
            select: { Id: true, userId: true }
        });

        if (!project || project.userId !== userId) {
            // Return 404 to avoid exposing another user's project existence
            throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
        }

        const newApiKey = await createApiKey(projectId);
        res.status(201).json({ message: 'API key generated successfully, You will not see it again', apiKey: newApiKey });

        next();
    } catch (error) {
        next(error);
    }
};

const listApiKeysController = async (req, res, next) => {
    try {
        const { projectId } = req.params;
        const userId = req.user.userId;

        // Verify project ownership (same pattern as other controllers)
        const project = await prisma.project.findFirst({
            where: { Id: projectId, userId },
            select: { Id: true },
        });

        if (!project) {
            throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
        }

        // Fetch API keys for project (includes key to compute prefix, excludes keyHash)
        const apiKeys = await prisma.aPIKey.findMany({
            where: { projectId },
            select: {
                Id: true,
                key: true,
                status: true,
                createdAt: true,
                updatedAt: true,
                // NEVER include: keyHash
            },
            orderBy: { createdAt: 'desc' },
        });

        // Transform to safe response (never return key or keyHash)
        const safeApiKeys = apiKeys.map(key => ({
            Id: key.Id,
            keyPrefix: key.key ? `${key.key.substring(0, 8)}...` : 'sk_live_...',
            status: key.status,
            createdAt: key.createdAt,
            updatedAt: key.updatedAt,
        }));

        res.status(200).json({
            success: true,
            data: safeApiKeys,
            message: 'API keys retrieved successfully',
        });
    } catch (error) {
        next(error);
    }
};

const revokeApiKeyController = async (req, res, next) => {
    try {
        const { projectId, apiKeyId } = req.params;
        const userId = req.user.userId;

        // Verify project ownership
        const project = await prisma.project.findFirst({
            where: { Id: projectId, userId },
            select: { Id: true },
        });

        if (!project) {
            throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
        }

        // Find API key belonging to this project
        const apiKey = await prisma.aPIKey.findFirst({
            where: { Id: apiKeyId, projectId },
            select: { Id: true, status: true, key: true, keyHash: true, createdAt: true, updatedAt: true },
        });

        if (!apiKey) {
            throw new AppError('API key not found', 404, 'API_KEY_NOT_FOUND');
        }

        // If already revoked, return success (idempotent)
        if (apiKey.status === 'REVOKED') {
            const safeApiKey = {
                Id: apiKey.Id,
                keyPrefix: apiKey.key ? `${apiKey.key.substring(0, 8)}...` : 'sk_live_...',
                status: 'REVOKED',
                createdAt: apiKey.createdAt,
                updatedAt: apiKey.updatedAt,
            };
            return res.status(200).json({
                success: true,
                data: safeApiKey,
                message: 'API key already revoked',
            });
        }

        // Revoke the API key
        const revokedKey = await prisma.aPIKey.update({
            where: { Id: apiKeyId },
            data: { status: 'REVOKED' },
            select: { Id: true, key: true, status: true, createdAt: true, updatedAt: true },
        });

        // Invalidate Redis cache so revocation takes effect immediately
        await invalidateApiKeyCache(apiKey.keyHash);

        const safeApiKey = {
            Id: revokedKey.Id,
            keyPrefix: revokedKey.key ? `${revokedKey.key.substring(0, 8)}...` : 'sk_live_...',
            status: revokedKey.status,
            createdAt: revokedKey.createdAt,
            updatedAt: revokedKey.updatedAt,
        };

        res.status(200).json({
            success: true,
            data: safeApiKey,
            message: 'API key revoked successfully',
        });
    } catch (error) {
        next(error);
    }
};

const rotateApiKeyController = async (req, res, next) => {
    try {
        const { projectId, apiKeyId } = req.params;
        const userId = req.user.userId;

        // Verify project ownership
        const project = await prisma.project.findFirst({
            where: { Id: projectId, userId },
            select: { Id: true },
        });

        if (!project) {
            throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
        }

        // Look up the key being rotated so we can invalidate its cache entry
        const keyToRotate = await prisma.aPIKey.findFirst({
            where: { Id: apiKeyId, projectId },
            select: { keyHash: true, status: true },
        });
        if (!keyToRotate) {
            throw new AppError('API key not found', 404, 'API_KEY_NOT_FOUND');
        }

        // Perform atomic rotation via service
        let newApiKey;
        try {
            newApiKey = await rotateApiKey(projectId, apiKeyId);
        } catch (serviceError) {
            if (serviceError.message === 'API_KEY_NOT_FOUND') {
                throw new AppError('API key not found', 404, 'API_KEY_NOT_FOUND');
            }
            if (serviceError.message === 'KEY_NOT_ACTIVE') {
                throw new AppError('Cannot rotate non-active key', 409, 'KEY_NOT_ACTIVE');
            }
            throw serviceError;
        }

        // Invalidate Redis cache for the revoked (old) key
        await invalidateApiKeyCache(keyToRotate.keyHash);

        res.status(200).json({
            success: true,
            data: { apiKey: newApiKey },
            message: 'API key rotated successfully. Save this key now — you will not see it again.',
        });
    } catch (error) {
        next(error);
    }
};

export { generateApiKey, listApiKeysController, revokeApiKeyController, rotateApiKeyController };