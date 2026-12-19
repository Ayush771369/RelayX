import { prisma } from '../config/prisma.client.js';
import { AppError } from '../utils/appError.js';

/**
 * Create a new project
 * POST /api/projects
 */
export async function createProjectController(req, res, next) {
  try {
    const { name } = req.body;
    const userId = req.user.userId;

    const project = await prisma.project.create({
      data: {
        name,
        userId,
        // rateLimit, dailyQuota, status use Prisma defaults
      },
      select: {
        Id: true,
        name: true,
        userId: true,
        status: true,
        rateLimit: true,
        dailyQuota: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    res.status(201).json({
      success: true,
      data: project,
      message: 'Project created successfully',
    });
  } catch (error) {
    // Handle unique constraint violations (though name is not unique)
    next(error);
  }
}