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

export { generateApiKey };