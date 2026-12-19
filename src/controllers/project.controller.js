import { prisma } from '../config/prisma.client.js';
import { AppError } from '../utils/appError.js';

const PROJECT_SELECT = {
  Id: true,
  name: true,
  status: true,
  rateLimit: true,
  dailyQuota: true,
  createdAt: true,
  updatedAt: true,
};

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
      select: PROJECT_SELECT,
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

/**
 * List projects for authenticated user
 * GET /api/projects
 */
export async function listProjectsController(req, res, next) {
  try {
    const userId = req.user.userId;

    const projects = await prisma.project.findMany({
      where: {
        userId,
      },
      select: PROJECT_SELECT,
      orderBy: {
        createdAt: 'desc',
      },
    });

    res.status(200).json({
      success: true,
      data: projects,
      message: 'Projects retrieved successfully',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Get a single project by ID (with ownership check)
 * GET /api/projects/:projectId
 */
export async function getProjectController(req, res, next) {
  try {
    const { projectId } = req.params;
    const userId = req.user.userId;

    const project = await prisma.project.findFirst({
      where: {
        Id: projectId,
        userId,
      },
      select: PROJECT_SELECT,
    });

    if (!project) {
      throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
    }

    res.status(200).json({
      success: true,
      data: project,
      message: 'Project retrieved successfully',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Update a project by ID (owner only, name only)
 * PATCH /api/projects/:projectId
 */
export async function updateProjectController(req, res, next) {
  try {
    const { projectId } = req.params;
    const userId = req.user.userId;
    const { name } = req.body;

    // Validate name
    if (name === undefined) {
      throw new AppError('Name is required', 400, 'VALIDATION_ERROR');
    }
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 100) {
      throw new AppError('Name must be 1-100 characters', 400, 'VALIDATION_ERROR');
    }

    // Find and update in one atomic operation with ownership check
    const project = await prisma.project.update({
      where: {
        Id: projectId,
        userId, // Ownership check
      },
      data: {
        name: trimmedName,
      },
      select: PROJECT_SELECT,
    });

    res.status(200).json({
      success: true,
      data: project,
      message: 'Project updated successfully',
    });
  } catch (error) {
    // Handle P2025 (record not found) - convert to 404
    if (error.code === 'P2025') {
      return next(new AppError('Project not found', 404, 'PROJECT_NOT_FOUND'));
    }
    next(error);
  }
}

/**
 * Delete (disable) a project by ID (owner only)
 * DELETE /api/projects/:projectId
 * - Sets project status to DISABLED
 * - Revokes all active API keys for the project
 * - Idempotent: repeated calls return success
 * - Preserves notifications and historical records
 */
export async function deleteProjectController(req, res, next) {
  try {
    const { projectId } = req.params;
    const userId = req.user.userId;

    // Use a transaction to ensure atomicity
    const result = await prisma.$transaction(async (tx) => {
      // Find project with ownership check
      const project = await tx.project.findFirst({
        where: {
          Id: projectId,
          userId,
        },
        select: { Id: true, status: true },
      });

      if (!project) {
        throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
      }

      // If already disabled, return early (idempotent)
      if (project.status === 'DISABLED') {
        return { project, apiKeysRevoked: 0, alreadyDisabled: true };
      }

      // Disable the project
      const updatedProject = await tx.project.update({
        where: { Id: projectId },
        data: { status: 'DISABLED' },
        select: PROJECT_SELECT,
      });

      // Revoke all active API keys for this project
      const apiKeysRevoked = await tx.aPIKey.updateMany({
        where: {
          projectId,
          status: 'ACTIVE',
        },
        data: { status: 'REVOKED' },
      });

      return { project: updatedProject, apiKeysRevoked: apiKeysRevoked.count, alreadyDisabled: false };
    });

    res.status(200).json({
      success: true,
      data: {
        project: result.project,
        apiKeysRevoked: result.apiKeysRevoked,
      },
      message: result.alreadyDisabled
        ? 'Project already disabled'
        : 'Project disabled and API keys revoked successfully',
    });
  } catch (error) {
    // Handle P2025 (record not found) - convert to 404
    if (error.code === 'P2025') {
      return next(new AppError('Project not found', 404, 'PROJECT_NOT_FOUND'));
    }
    // Re-throw AppError for PROJECT_NOT_FOUND
    if (error instanceof AppError && error.code === 'PROJECT_NOT_FOUND') {
      return next(error);
    }
    next(error);
  }
}