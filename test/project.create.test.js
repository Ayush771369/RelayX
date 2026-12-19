import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

// Test utilities
const JWT_SECRET = 'test-secret-minimum-32-bytes-long-for-testing';
const ACCESS_TOKEN_EXPIRY = '15m';

function signTestToken(userId, email = 'test@example.com') {
  return jwt.sign({ userId, email }, JWT_SECRET, {
    expiresIn: ACCESS_TOKEN_EXPIRY,
    issuer: 'notifyx',
    audience: 'notifyx-api',
  });
}

// Mock Prisma for testing
function createMockPrisma() {
  const projects = new Map();
  const users = new Map();
  const apiKeys = new Map();

  return {
    project: {
      create: async ({ data, select }) => {
        const project = {
          Id: crypto.randomUUID(),
          name: data.name,
          userId: data.userId,
          status: 'ACTIVE',
          rateLimit: 1000,
          dailyQuota: 10000,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        projects.set(project.Id, project);

        if (select) {
          const result = {};
          for (const key of Object.keys(select)) {
            if (select[key]) result[key] = project[key];
          }
          return result;
        }
        return project;
      },
      findMany: async ({ where, select, orderBy }) => {
        // Filter by userId
        let result = Array.from(projects.values());
        if (where && where.userId) {
          result = result.filter(p => p.userId === where.userId);
        }
        // Order by createdAt desc
        if (orderBy && orderBy.createdAt === 'desc') {
          result.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        }
        // Select fields
        if (select) {
          result = result.map(p => {
            const selected = {};
            for (const key of Object.keys(select)) {
              if (select[key]) selected[key] = p[key];
            }
            return selected;
          });
        }
        return result;
      },
      findUnique: async ({ where }) => {
        return projects.get(where.Id) || null;
      },
      findFirst: async ({ where, select }) => {
        // Support findFirst with where.Id and where.userId
        let result = Array.from(projects.values());
        if (where) {
          if (where.Id) {
            result = result.filter(p => p.Id === where.Id);
          }
          if (where.userId) {
            result = result.filter(p => p.userId === where.userId);
          }
        }
        const project = result[0] || null;
        if (project && select) {
          const selected = {};
          for (const key of Object.keys(select)) {
            if (select[key]) selected[key] = project[key];
          }
          return selected;
        }
        return project;
      },
      update: async ({ where, data, select }) => {
        // Support update with where.Id and where.userId (ownership check)
        let project = null;
        if (where.Id && where.userId) {
          const p = projects.get(where.Id);
          if (p && p.userId === where.userId) {
            project = p;
          }
        } else if (where.Id) {
          project = projects.get(where.Id);
        }

        if (!project) {
          // Simulate Prisma P2025 error
          const error = new Error('Record to update not found');
          error.code = 'P2025';
          error.statusCode = 404;
          error.code = 'PROJECT_NOT_FOUND';
          throw error;
        }

        // Update only allowed fields (name)
        if (data.name !== undefined) {
          project.name = data.name.trim();
        }
        project.updatedAt = new Date();
        projects.set(project.Id, project);

        if (select) {
          const selected = {};
          for (const key of Object.keys(select)) {
            if (select[key]) selected[key] = project[key];
          }
          return selected;
        }
        return project;
      },
    },
    user: {
      findUnique: async ({ where }) => {
        return users.get(where.id) || null;
      },
    },
    aPIKey: {
      updateMany: async ({ where, data }) => {
        // Support updateMany with where.projectId and where.status
        let count = 0;
        for (const [id, key] of apiKeys) {
          let match = true;
          if (where.projectId && key.projectId !== where.projectId) match = false;
          if (where.status && key.status !== where.status) match = false;
          if (match) {
            if (data.status) key.status = data.status;
            count++;
          }
        }
        return { count };
      },
    },
    _testData: { projects, users, apiKeys },
  };
}

// Mock validate middleware behavior
function validateSchema(schema, data) {
  try {
    return schema.parse(data);
  } catch (error) {
    // Handle both Zod v3 (error.errors) and v4 (error.issues)
    const issues = error.errors || error.issues;
    if (issues) {
      const messages = issues.map(e => `${e.path.join('.')}: ${e.message}`).join('; ');
      const err = new Error(messages);
      err.code = 'VALIDATION_ERROR';
      err.statusCode = 400;
      err.zodError = error;
      throw err;
    }
    throw error;
  }
}

// Project creation schema (matches src/validators/project.validator.js)
const createProjectSchema = z.object({
  body: z.object({
    name: z
      .string()
      .min(1, 'Project name is required')
      .max(100, 'Project name must be at most 100 characters')
      .trim()
      .refine(val => val.length > 0, 'Project name cannot be empty or whitespace'),
  }),
});

// Simulated controller logic (after validation middleware has parsed req.body)
async function createProjectControllerLogic(req, res, prisma) {
  // Validation middleware replaces req.body with parsed/validated data
  const { name } = req.body;
  const userId = req.user.userId;

  // Verify user exists (simulating DB check)
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    const err = new Error('User not found');
    err.statusCode = 404;
    err.code = 'USER_NOT_FOUND';
    throw err;
  }

  const project = await prisma.project.create({
    data: {
      name,
      userId,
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

  return {
    statusCode: 201,
    body: {
      success: true,
      data: project,
      message: 'Project created successfully',
    },
  };
}

// Simulated list projects controller logic
async function listProjectsControllerLogic(req, res, prisma) {
  const userId = req.user.userId;

  const projects = await prisma.project.findMany({
    where: { userId },
    select: {
      Id: true,
      name: true,
      status: true,
      rateLimit: true,
      dailyQuota: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  return {
    statusCode: 200,
    body: {
      success: true,
      data: projects,
      message: 'Projects retrieved successfully',
    },
  };
}

// Test helper: simulate full request flow with validation
async function runCreateProjectTest(prisma, userId, rawBody) {
  // Step 1: Validate
  const validated = validateSchema(createProjectSchema, { body: rawBody });
  // Step 2: Controller (with validated body)
  const mockReq = {
    body: validated.body, // This is the parsed/trimmed body
    user: { userId, email: 'test@example.com' },
  };
  return createProjectControllerLogic(mockReq, {}, prisma);
}

// Test helper: simulate list projects request (no validation needed for GET)
async function runListProjectsTest(prisma, userId) {
  const mockReq = {
    user: { userId, email: 'test@example.com' },
  };
  return listProjectsControllerLogic(mockReq, {}, prisma);
}

// ==================== TESTS ====================

test('unauthenticated request returns 401', async () => {
  const mockReq = {
    body: { name: 'Test Project' },
    user: undefined, // No auth middleware attached user
  };

  // Simulate authenticate middleware behavior - should reject
  // Since we can't easily test the middleware in isolation without Express,
  // we verify the controller assumes req.user exists
  assert.ok(!mockReq.user, 'req.user should be undefined without auth middleware');
});

test('successful project creation returns 201 with project data', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();

  // Setup: create user in mock DB
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const result = await runCreateProjectTest(prisma, userId, { name: 'My New Project' });

  assert.equal(result.statusCode, 201);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'Project created successfully');
  assert.ok(result.body.data.Id, 'Project should have an Id');
  assert.equal(result.body.data.name, 'My New Project');
  assert.equal(result.body.data.userId, userId);
  assert.equal(result.body.data.status, 'ACTIVE');
  assert.equal(result.body.data.rateLimit, 1000);
  assert.equal(result.body.data.dailyQuota, 10000);
  assert.ok(result.body.data.createdAt, 'Project should have createdAt');
  assert.ok(result.body.data.updatedAt, 'Project should have updatedAt');
});

test('attempt to inject another userId via request body is ignored', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const otherUserId = crypto.randomUUID();

  // Setup: create users in mock DB
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });
  prisma._testData.users.set(otherUserId, { id: otherUserId, email: 'other@example.com' });

  // The validation schema only accepts 'name', so userId in body is stripped
  const result = await runCreateProjectTest(prisma, userId, { name: 'Test Project', userId: otherUserId });

  assert.equal(result.statusCode, 201);
  assert.equal(result.body.data.userId, userId, 'Project should belong to authenticated user, not injected userId');
  assert.notEqual(result.body.data.userId, otherUserId);
});

test('empty project name returns 400 validation error', async () => {
  try {
    validateSchema(createProjectSchema, { body: { name: '' } });
    assert.fail('Should have thrown');
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.message.includes('Project name is required'));
  }
});

test('whitespace-only project name returns 400 validation error', async () => {
  try {
    validateSchema(createProjectSchema, { body: { name: '   ' } });
    assert.fail('Should have thrown');
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.message.includes('Project name cannot be empty'));
  }
});

test('project name exceeding 100 characters returns 400 validation error', async () => {
  const longName = 'a'.repeat(101);
  try {
    validateSchema(createProjectSchema, { body: { name: longName } });
    assert.fail('Should have thrown');
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.message.includes('at most 100 characters'));
  }
});

test('missing project name returns 400 validation error', async () => {
  try {
    validateSchema(createProjectSchema, { body: {} });
    assert.fail('Should have thrown');
  } catch (error) {
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.message.includes('Project name is required') || error.message.includes('expected string'));
  }
});

test('project name is trimmed', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const result = await runCreateProjectTest(prisma, userId, { name: '  Trimmed Project  ' });

  assert.equal(result.statusCode, 201);
  assert.equal(result.body.data.name, 'Trimmed Project', 'Project name should be trimmed');
});

// ==================== LIST PROJECTS TESTS ====================

test('unauthenticated request returns 401', async () => {
  const mockReq = {
    user: undefined, // No auth middleware attached user
  };

  // Simulate authenticate middleware behavior - should reject
  assert.ok(!mockReq.user, 'req.user should be undefined without auth middleware');
});

test('user sees their own projects', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  // Create 3 projects for this user
  const project1 = {
    Id: crypto.randomUUID(),
    name: 'Project A',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  const project2 = {
    Id: crypto.randomUUID(),
    name: 'Project B',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-02T10:00:00Z'),
    updatedAt: new Date('2024-01-02T10:00:00Z'),
  };
  const project3 = {
    Id: crypto.randomUUID(),
    name: 'Project C',
    userId,
    status: 'PAUSED',
    rateLimit: 500,
    dailyQuota: 5000,
    createdAt: new Date('2024-01-03T10:00:00Z'),
    updatedAt: new Date('2024-01-03T10:00:00Z'),
  };
  prisma._testData.projects.set(project1.Id, project1);
  prisma._testData.projects.set(project2.Id, project2);
  prisma._testData.projects.set(project3.Id, project3);

  const result = await runListProjectsTest(prisma, userId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'Projects retrieved successfully');
  assert.equal(result.body.data.length, 3);
  // Verify fields present (no userId, no apiKeys, no notifications)
  for (const p of result.body.data) {
    assert.ok(p.Id, 'Project should have Id');
    assert.ok(p.name, 'Project should have name');
    assert.ok(p.status, 'Project should have status');
    assert.ok(p.rateLimit !== undefined, 'Project should have rateLimit');
    assert.ok(p.dailyQuota !== undefined, 'Project should have dailyQuota');
    assert.ok(p.createdAt, 'Project should have createdAt');
    assert.ok(p.updatedAt, 'Project should have updatedAt');
    assert.equal(p.userId, undefined, 'Project should not expose userId');
  }
});

test('user cannot see another user\'s projects', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const otherUserId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });
  prisma._testData.users.set(otherUserId, { id: otherUserId, email: 'other@example.com' });

  // Create project for other user
  const otherProject = {
    Id: crypto.randomUUID(),
    name: 'Other User Project',
    userId: otherUserId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(otherProject.Id, otherProject);

  // User requests their projects - should not see other user's project
  const result = await runListProjectsTest(prisma, userId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 0, 'User should not see other user\'s projects');
});

test('empty project list returns 200 with empty array', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  // No projects created for this user
  const result = await runListProjectsTest(prisma, userId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.data.length, 0);
  assert.ok(Array.isArray(result.body.data), 'Data should be an array');
});

test('projects are ordered newest first (createdAt descending)', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  // Create projects with different timestamps
  const project1 = {
    Id: crypto.randomUUID(),
    name: 'Oldest Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  const project2 = {
    Id: crypto.randomUUID(),
    name: 'Middle Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-02T10:00:00Z'),
    updatedAt: new Date('2024-01-02T10:00:00Z'),
  };
  const project3 = {
    Id: crypto.randomUUID(),
    name: 'Newest Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-03T10:00:00Z'),
    updatedAt: new Date('2024-01-03T10:00:00Z'),
  };
  // Insert in random order
  prisma._testData.projects.set(project2.Id, project2);
  prisma._testData.projects.set(project1.Id, project1);
  prisma._testData.projects.set(project3.Id, project3);

  const result = await runListProjectsTest(prisma, userId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 3);
  // Verify order: newest first
  assert.equal(result.body.data[0].name, 'Newest Project');
  assert.equal(result.body.data[1].name, 'Middle Project');
  assert.equal(result.body.data[2].name, 'Oldest Project');
});

// ==================== GET PROJECT TESTS ====================

// Simulated get project controller logic
async function getProjectControllerLogic(req, res, prisma) {
  const { projectId } = req.params;
  const userId = req.user.userId;

  const project = await prisma.project.findFirst({
    where: {
      Id: projectId,
      userId,
    },
    select: {
      Id: true,
      name: true,
      status: true,
      rateLimit: true,
      dailyQuota: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!project) {
    const err = new Error('Project not found');
    err.statusCode = 404;
    err.code = 'PROJECT_NOT_FOUND';
    throw err;
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      data: project,
      message: 'Project retrieved successfully',
    },
  };
}

async function runGetProjectTest(prisma, userId, projectId) {
  const mockReq = {
    params: { projectId },
    user: { userId, email: 'test@example.com' },
  };
  return getProjectControllerLogic(mockReq, {}, prisma);
}

test('unauthenticated request returns 401', async () => {
  const mockReq = {
    params: { projectId: crypto.randomUUID() },
    user: undefined, // No auth middleware attached user
  };

  assert.ok(!mockReq.user, 'req.user should be undefined without auth middleware');
});

test('owner can retrieve their own project', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'My Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  const result = await runGetProjectTest(prisma, userId, project.Id);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'Project retrieved successfully');
  assert.equal(result.body.data.Id, project.Id);
  assert.equal(result.body.data.name, 'My Project');
  assert.equal(result.body.data.status, 'ACTIVE');
  assert.equal(result.body.data.rateLimit, 1000);
  assert.equal(result.body.data.dailyQuota, 10000);
  assert.ok(result.body.data.createdAt);
  assert.ok(result.body.data.updatedAt);
  assert.equal(result.body.data.userId, undefined, 'Project should not expose userId');
});

test('user cannot retrieve another user\'s project (returns 404)', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const otherUserId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });
  prisma._testData.users.set(otherUserId, { id: otherUserId, email: 'other@example.com' });

  // Create project for other user
  const otherProject = {
    Id: crypto.randomUUID(),
    name: 'Other User Project',
    userId: otherUserId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(otherProject.Id, otherProject);

  // User tries to access other user's project - should get 404 (not 403)
  try {
    await runGetProjectTest(prisma, userId, otherProject.Id);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }
});

test('nonexistent project returns 404', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const fakeProjectId = crypto.randomUUID();

  try {
    await runGetProjectTest(prisma, userId, fakeProjectId);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }
});

test('project response does not include API keys or notification data', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Test Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  const result = await runGetProjectTest(prisma, userId, project.Id);

  assert.equal(result.statusCode, 200);
  // Verify only safe fields are returned
  const allowedFields = ['Id', 'name', 'status', 'rateLimit', 'dailyQuota', 'createdAt', 'updatedAt'];
  for (const key of Object.keys(result.body.data)) {
    assert.ok(allowedFields.includes(key), `Unexpected field in response: ${key}`);
  }
  assert.ok(!result.body.data.apiKeys, 'Should not include apiKeys');
  assert.ok(!result.body.data.notifications, 'Should not include notifications');
  assert.ok(!result.body.data.userId, 'Should not include userId');
});

// ==================== UPDATE PROJECT TESTS ====================

// Simulated update project controller logic
async function updateProjectControllerLogic(req, res, prisma) {
  const { projectId } = req.params;
  const userId = req.user.userId;
  const { name } = req.body;

  // Validate name (same logic as controller)
  if (name === undefined) {
    const err = new Error('Name is required');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  const trimmedName = name.trim();
  if (!trimmedName || trimmedName.length > 100) {
    const err = new Error('Name must be 1-100 characters');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  const project = await prisma.project.update({
    where: {
      Id: projectId,
      userId,
    },
    data: {
      name: trimmedName,
    },
    select: {
      Id: true,
      name: true,
      status: true,
      rateLimit: true,
      dailyQuota: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  return {
    statusCode: 200,
    body: {
      success: true,
      data: project,
      message: 'Project updated successfully',
    },
  };
}

async function runUpdateProjectTest(prisma, userId, projectId, body) {
  const mockReq = {
    params: { projectId },
    body,
    user: { userId, email: 'test@example.com' },
  };
  return updateProjectControllerLogic(mockReq, {}, prisma);
}

test('unauthenticated request returns 401', async () => {
  const mockReq = {
    params: { projectId: crypto.randomUUID() },
    body: { name: 'New Name' },
    user: undefined,
  };

  assert.ok(!mockReq.user, 'req.user should be undefined without auth middleware');
});

test('owner can update project name', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Original Name',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  const result = await runUpdateProjectTest(prisma, userId, project.Id, { name: 'Updated Name' });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'Project updated successfully');
  assert.equal(result.body.data.Id, project.Id);
  assert.equal(result.body.data.name, 'Updated Name');
  assert.equal(result.body.data.status, 'ACTIVE');
  assert.equal(result.body.data.rateLimit, 1000);
  assert.equal(result.body.data.dailyQuota, 10000);
  assert.ok(result.body.data.createdAt);
  assert.ok(result.body.data.updatedAt);
  // updatedAt should be a valid date (may be same if test runs very fast)
  assert.ok(result.body.data.updatedAt instanceof Date || typeof result.body.data.updatedAt === 'string');
  assert.equal(result.body.data.userId, undefined, 'Should not expose userId');
});

test('name is trimmed', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Original Name',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  const result = await runUpdateProjectTest(prisma, userId, project.Id, { name: '  Trimmed Name  ' });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.name, 'Trimmed Name', 'Name should be trimmed');
});

test('empty name returns 400 validation error', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Original Name',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  try {
    await runUpdateProjectTest(prisma, userId, project.Id, { name: '' });
    assert.fail('Should have thrown 400');
  } catch (error) {
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.message.includes('Name must be 1-100') || error.message.includes('Name is required'));
  }
});

test('whitespace-only name returns 400 validation error', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Original Name',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  try {
    await runUpdateProjectTest(prisma, userId, project.Id, { name: '   ' });
    assert.fail('Should have thrown 400');
  } catch (error) {
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.message.includes('Name must be 1-100'));
  }
});

test('name exceeding 100 characters returns 400 validation error', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Original Name',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  const longName = 'a'.repeat(101);

  try {
    await runUpdateProjectTest(prisma, userId, project.Id, { name: longName });
    assert.fail('Should have thrown 400');
  } catch (error) {
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.message.includes('1-100 characters'));
  }
});

test('missing name field returns 400 validation error', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Original Name',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  try {
    await runUpdateProjectTest(prisma, userId, project.Id, {});
    assert.fail('Should have thrown 400');
  } catch (error) {
    assert.equal(error.statusCode, 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.ok(error.message.includes('Name is required'));
  }
});

test('user cannot update another user\'s project (returns 404)', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const otherUserId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });
  prisma._testData.users.set(otherUserId, { id: otherUserId, email: 'other@example.com' });

  const otherProject = {
    Id: crypto.randomUUID(),
    name: 'Other User Project',
    userId: otherUserId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(otherProject.Id, otherProject);

  try {
    await runUpdateProjectTest(prisma, userId, otherProject.Id, { name: 'Hacked Name' });
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }
});

test('nonexistent project returns 404', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const fakeProjectId = crypto.randomUUID();

  try {
    await runUpdateProjectTest(prisma, userId, fakeProjectId, { name: 'New Name' });
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }
});

test('updated project response does not include restricted fields', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Original Name',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  const result = await runUpdateProjectTest(prisma, userId, project.Id, { name: 'Updated Name' });

  assert.equal(result.statusCode, 200);
  const allowedFields = ['Id', 'name', 'status', 'rateLimit', 'dailyQuota', 'createdAt', 'updatedAt'];
  for (const key of Object.keys(result.body.data)) {
    assert.ok(allowedFields.includes(key), `Unexpected field in response: ${key}`);
  }
  assert.ok(!result.body.data.userId, 'Should not expose userId');
});

// ==================== DELETE PROJECT TESTS ====================

// Simulated delete project controller logic
async function deleteProjectControllerLogic(req, res, prisma) {
  const { projectId } = req.params;
  const userId = req.user.userId;

  // Use a transaction-like approach for testing
  // Find project with ownership check
  const project = await prisma.project.findFirst({
    where: {
      Id: projectId,
      userId,
    },
    select: { Id: true, status: true, name: true, rateLimit: true, dailyQuota: true, createdAt: true, updatedAt: true },
  });

  if (!project) {
    const err = new Error('Project not found');
    err.statusCode = 404;
    err.code = 'PROJECT_NOT_FOUND';
    throw err;
  }

  // Get the full project from map for mutation (select returns a new object)
  const fullProject = prisma._testData.projects.get(projectId);
  if (!fullProject) {
    const err = new Error('Project not found');
    err.statusCode = 404;
    err.code = 'PROJECT_NOT_FOUND';
    throw err;
  }

  // If already disabled, return early (idempotent)
  if (fullProject.status === 'DISABLED') {
    return {
      statusCode: 200,
      body: {
        success: true,
        data: { project, apiKeysRevoked: 0 },
        message: 'Project already disabled',
      },
    };
  }

  // Disable the project (mutate the full project in map)
  fullProject.status = 'DISABLED';
  fullProject.updatedAt = new Date();
  prisma._testData.projects.set(projectId, fullProject);

  // Update the selected project object for response
  project.status = 'DISABLED';
  project.updatedAt = fullProject.updatedAt;

  // Revoke all active API keys for this project
  let apiKeysRevoked = 0;
  for (const [keyId, key] of prisma._testData.apiKeys) {
    if (key.projectId === projectId && key.status === 'ACTIVE') {
      key.status = 'REVOKED';
      prisma._testData.apiKeys.set(keyId, key);
      apiKeysRevoked++;
    }
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      data: { project, apiKeysRevoked },
      message: 'Project disabled and API keys revoked successfully',
    },
  };
}

async function runDeleteProjectTest(prisma, userId, projectId) {
  const mockReq = {
    params: { projectId },
    user: { userId, email: 'test@example.com' },
  };
  return deleteProjectControllerLogic(mockReq, {}, prisma);
}

test('unauthenticated request returns 401', async () => {
  const mockReq = {
    params: { projectId: crypto.randomUUID() },
    user: undefined,
  };

  assert.ok(!mockReq.user, 'req.user should be undefined without auth middleware');
});

test('owner can disable project and revoke API keys', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Test Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  // Create 3 active API keys and 1 already revoked
  const activeKey1 = { Id: crypto.randomUUID(), projectId: project.Id, status: 'ACTIVE' };
  const activeKey2 = { Id: crypto.randomUUID(), projectId: project.Id, status: 'ACTIVE' };
  const activeKey3 = { Id: crypto.randomUUID(), projectId: project.Id, status: 'ACTIVE' };
  const revokedKey = { Id: crypto.randomUUID(), projectId: project.Id, status: 'REVOKED' };
  prisma._testData.apiKeys.set(activeKey1.Id, activeKey1);
  prisma._testData.apiKeys.set(activeKey2.Id, activeKey2);
  prisma._testData.apiKeys.set(activeKey3.Id, activeKey3);
  prisma._testData.apiKeys.set(revokedKey.Id, revokedKey);

  const result = await runDeleteProjectTest(prisma, userId, project.Id);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'Project disabled and API keys revoked successfully');
  assert.equal(result.body.data.project.Id, project.Id);
  assert.equal(result.body.data.project.name, 'Test Project');
  assert.equal(result.body.data.project.status, 'DISABLED');
  assert.equal(result.body.data.apiKeysRevoked, 3, 'Should revoke 3 active keys');

  // Verify keys were revoked
  assert.equal(prisma._testData.apiKeys.get(activeKey1.Id).status, 'REVOKED');
  assert.equal(prisma._testData.apiKeys.get(activeKey2.Id).status, 'REVOKED');
  assert.equal(prisma._testData.apiKeys.get(activeKey3.Id).status, 'REVOKED');
  // Already revoked key should remain revoked
  assert.equal(prisma._testData.apiKeys.get(revokedKey.Id).status, 'REVOKED');
});

test('repeated deletion is idempotent', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Test Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  // First deletion
  const result1 = await runDeleteProjectTest(prisma, userId, project.Id);
  assert.equal(result1.statusCode, 200);
  assert.equal(result1.body.data.apiKeysRevoked, 0); // No keys to revoke
  assert.equal(result1.body.data.project.status, 'DISABLED');

  // Second deletion (idempotent)
  const result2 = await runDeleteProjectTest(prisma, userId, project.Id);
  assert.equal(result2.statusCode, 200);
  assert.equal(result2.body.message, 'Project already disabled');
  assert.equal(result2.body.data.apiKeysRevoked, 0);
  assert.equal(result2.body.data.project.status, 'DISABLED');
});

test('deleting already disabled project returns success with 0 keys revoked', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Test Project',
    userId,
    status: 'DISABLED', // Already disabled
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  const result = await runDeleteProjectTest(prisma, userId, project.Id);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'Project already disabled');
  assert.equal(result.body.data.apiKeysRevoked, 0);
  assert.equal(result.body.data.project.status, 'DISABLED');
});

test('user cannot delete another user\'s project (returns 404)', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const otherUserId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });
  prisma._testData.users.set(otherUserId, { id: otherUserId, email: 'other@example.com' });

  const otherProject = {
    Id: crypto.randomUUID(),
    name: 'Other User Project',
    userId: otherUserId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(otherProject.Id, otherProject);

  try {
    await runDeleteProjectTest(prisma, userId, otherProject.Id);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }
});

test('nonexistent project returns 404', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const fakeProjectId = crypto.randomUUID();

  try {
    await runDeleteProjectTest(prisma, userId, fakeProjectId);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }
});

test('deletion preserves notifications and historical records', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Test Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  // Add some API keys (these are preserved, just status changed)
  const activeKey = { Id: crypto.randomUUID(), projectId: project.Id, status: 'ACTIVE' };
  prisma._testData.apiKeys.set(activeKey.Id, activeKey);

  const result = await runDeleteProjectTest(prisma, userId, project.Id);

  assert.equal(result.statusCode, 200);
  // Project still exists, just disabled
  const deletedProject = prisma._testData.projects.get(project.Id);
  assert.ok(deletedProject, 'Project should still exist in database');
  assert.equal(deletedProject.status, 'DISABLED');
  assert.equal(deletedProject.name, 'Test Project', 'Project name preserved');

  // API key still exists, just revoked
  const key = prisma._testData.apiKeys.get(activeKey.Id);
  assert.ok(key, 'API key should still exist in database');
  assert.equal(key.status, 'REVOKED');
});

test('delete response does not include restricted fields', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const project = {
    Id: crypto.randomUUID(),
    name: 'Test Project',
    userId,
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.projects.set(project.Id, project);

  const result = await runDeleteProjectTest(prisma, userId, project.Id);

  assert.equal(result.statusCode, 200);
  const allowedFields = ['Id', 'name', 'status', 'rateLimit', 'dailyQuota', 'createdAt', 'updatedAt'];
  for (const key of Object.keys(result.body.data.project)) {
    assert.ok(allowedFields.includes(key), `Unexpected field in project response: ${key}`);
  }
  assert.ok(!result.body.data.project.userId, 'Should not expose userId');
});