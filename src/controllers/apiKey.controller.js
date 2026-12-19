// controller logic for managing API keys
import { createApiKey } from '../services/apikey.service.js';
import { prisma } from '../config/prisma.client.js';
import { AppError } from '../utils/appError.js';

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

export { generateApiKey, listApiKeysController };