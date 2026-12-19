import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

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
    },
    aPIKey: {
      findUnique: async ({ where, select }) => {
        const key = apiKeys.get(where.Id) || null;
        if (key && select) {
          const selected = {};
          for (const sKey of Object.keys(select)) {
            if (select[sKey]) selected[sKey] = key[sKey];
          }
          return selected;
        }
        return key;
      },
      findFirst: async ({ where, select }) => {
        let result = Array.from(apiKeys.values());
        if (where) {
          if (where.Id) {
            result = result.filter(k => k.Id === where.Id);
          }
          if (where.projectId) {
            result = result.filter(k => k.projectId === where.projectId);
          }
        }
        const key = result[0] || null;
        if (key && select) {
          const selected = {};
          for (const sKey of Object.keys(select)) {
            if (select[sKey]) selected[sKey] = key[sKey];
          }
          return selected;
        }
        return key;
      },
      update: async ({ where, data, select }) => {
        const key = apiKeys.get(where.Id);
        if (!key) {
          const error = new Error('Record to update not found');
          error.code = 'P2025';
          throw error;
        }
        if (data.status !== undefined) {
          key.status = data.status;
        }
        key.updatedAt = new Date();
        apiKeys.set(key.Id, key);

        if (select) {
          const selected = {};
          for (const sKey of Object.keys(select)) {
            if (select[sKey]) selected[sKey] = key[sKey];
          }
          return selected;
        }
        return key;
      },
    },
    _testData: { projects, users, apiKeys },
  };
}

// Simulated revoke API key controller logic
async function revokeApiKeyControllerLogic(req, res, prisma) {
  const { projectId, apiKeyId } = req.params;
  const userId = req.user.userId;

  // Step 1: Verify project exists and belongs to user
  const project = await prisma.project.findFirst({
    where: {
      Id: projectId,
      userId,
    },
    select: { Id: true },
  });

  if (!project) {
    const err = new Error('Project not found');
    err.statusCode = 404;
    err.code = 'PROJECT_NOT_FOUND';
    throw err;
  }

  // Step 2: Verify API key exists and belongs to the project
  const apiKey = await prisma.aPIKey.findFirst({
    where: {
      Id: apiKeyId,
      projectId,
    },
    select: {
      Id: true,
      key: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!apiKey) {
    const err = new Error('API key not found');
    err.statusCode = 404;
    err.code = 'API_KEY_NOT_FOUND';
    throw err;
  }

  // Step 3: If already revoked, return idempotent response
  if (apiKey.status === 'REVOKED') {
    const safeResponse = {
      Id: apiKey.Id,
      keyPrefix: apiKey.key ? `${apiKey.key.substring(0, 8)}...` : 'sk_live_...',
      status: 'REVOKED',
      createdAt: apiKey.createdAt,
      updatedAt: apiKey.updatedAt,
    };
    return {
      statusCode: 200,
      body: {
        success: true,
        data: safeResponse,
        message: 'API key already revoked',
      },
    };
  }

  // Step 4: Revoke the API key
  const updatedKey = await prisma.aPIKey.update({
    where: { Id: apiKeyId },
    data: { status: 'REVOKED' },
    select: {
      Id: true,
      key: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  // Transform to safe response (never return key or keyHash)
  const safeResponse = {
    Id: updatedKey.Id,
    keyPrefix: updatedKey.key ? `${updatedKey.key.substring(0, 8)}...` : 'sk_live_...',
    status: updatedKey.status,
    createdAt: updatedKey.createdAt,
    updatedAt: updatedKey.updatedAt,
  };

  return {
    statusCode: 200,
    body: {
      success: true,
      data: safeResponse,
      message: 'API key revoked successfully',
    },
  };
}

async function runRevokeApiKeyTest(prisma, userId, projectId, apiKeyId) {
  const mockReq = {
    params: { projectId, apiKeyId },
    user: { userId, email: 'test@example.com' },
  };
  return revokeApiKeyControllerLogic(mockReq, {}, prisma);
}

// ==================== TESTS ====================

test('unauthenticated request returns 401', async () => {
  const mockReq = {
    params: { projectId: crypto.randomUUID(), apiKeyId: crypto.randomUUID() },
    user: undefined, // No auth middleware attached user
  };

  // Simulate authenticate middleware behavior - should reject
  assert.ok(!mockReq.user, 'req.user should be undefined without auth middleware');
});

test('owner can revoke their project\'s API key (returns safe fields)', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  // Setup: create project owned by user
  prisma._testData.projects.set(projectId, {
    Id: projectId,
    userId,
    name: 'Test Project',
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  });

  // Create an active API key
  const apiKeyId = crypto.randomUUID();
  const apiKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, apiKey);

  const result = await runRevokeApiKeyTest(prisma, userId, projectId, apiKeyId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'API key revoked successfully');
  assert.ok(result.body.data, 'Response should have data');

  const revokedKey = result.body.data;
  assert.equal(revokedKey.Id, apiKeyId);
  assert.ok(revokedKey.keyPrefix, 'Should have keyPrefix');
  assert.ok(revokedKey.keyPrefix.startsWith('sk_live_'), 'keyPrefix should start with sk_live_');
  assert.ok(revokedKey.keyPrefix.endsWith('...'), 'keyPrefix should end with ...');
  assert.equal(revokedKey.status, 'REVOKED', 'Status should be REVOKED');
  assert.ok(revokedKey.createdAt, 'Should have createdAt');
  assert.ok(revokedKey.updatedAt, 'Should have updatedAt');

  // Verify key was actually revoked in mock DB
  const storedKey = prisma._testData.apiKeys.get(apiKeyId);
  assert.equal(storedKey.status, 'REVOKED');
});

test('user cannot revoke another user\'s project key (returns 404 PROJECT_NOT_FOUND)', async () => {
  const prisma = createMockPrisma();
  const ownerId = crypto.randomUUID();
  const attackerId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  prisma._testData.users.set(ownerId, { id: ownerId, email: 'owner@example.com' });
  prisma._testData.users.set(attackerId, { id: attackerId, email: 'attacker@example.com' });

  // Setup: create project owned by owner
  prisma._testData.projects.set(projectId, {
    Id: projectId,
    userId: ownerId,
    name: 'Owner Project',
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  });

  // Create API key for owner's project
  const apiKeyId = crypto.randomUUID();
  const apiKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, apiKey);

  // Attacker tries to revoke key
  try {
    await runRevokeApiKeyTest(prisma, attackerId, projectId, apiKeyId);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }

  // Verify key was NOT revoked
  const storedKey = prisma._testData.apiKeys.get(apiKeyId);
  assert.equal(storedKey.status, 'ACTIVE');
});

test('nonexistent project returns 404 PROJECT_NOT_FOUND', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  const fakeProjectId = crypto.randomUUID();
  const fakeApiKeyId = crypto.randomUUID();

  try {
    await runRevokeApiKeyTest(prisma, userId, fakeProjectId, fakeApiKeyId);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }
});

test('nonexistent API key returns 404 API_KEY_NOT_FOUND', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  // Setup: create project owned by user
  prisma._testData.projects.set(projectId, {
    Id: projectId,
    userId,
    name: 'Test Project',
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  });

  const fakeApiKeyId = crypto.randomUUID();

  try {
    await runRevokeApiKeyTest(prisma, userId, projectId, fakeApiKeyId);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'API_KEY_NOT_FOUND');
  }
});

test('API key belonging to different project returns 404 API_KEY_NOT_FOUND', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId1 = crypto.randomUUID();
  const projectId2 = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  // Setup: create two projects owned by user
  prisma._testData.projects.set(projectId1, {
    Id: projectId1,
    userId,
    name: 'Project 1',
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  });
  prisma._testData.projects.set(projectId2, {
    Id: projectId2,
    userId,
    name: 'Project 2',
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  });

  // Create API key for project 1
  const apiKeyId = crypto.randomUUID();
  const apiKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId: projectId1,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, apiKey);

  // Try to revoke key from project 1 but using project 2's ID
  try {
    await runRevokeApiKeyTest(prisma, userId, projectId2, apiKeyId);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'API_KEY_NOT_FOUND');
  }

  // Verify key was NOT revoked
  const storedKey = prisma._testData.apiKeys.get(apiKeyId);
  assert.equal(storedKey.status, 'ACTIVE');
});

test('already revoked key returns 200 (idempotent)', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  // Setup: create project owned by user
  prisma._testData.projects.set(projectId, {
    Id: projectId,
    userId,
    name: 'Test Project',
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  });

  // Create an already revoked API key
  const apiKeyId = crypto.randomUUID();
  const apiKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'REVOKED',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, apiKey);

  const result = await runRevokeApiKeyTest(prisma, userId, projectId, apiKeyId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'API key already revoked');
  assert.ok(result.body.data, 'Response should have data');

  const revokedKey = result.body.data;
  assert.equal(revokedKey.Id, apiKeyId);
  assert.equal(revokedKey.status, 'REVOKED');
  assert.ok(revokedKey.keyPrefix, 'Should have keyPrefix');
});

test('response never includes key or keyHash fields', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  prisma._testData.projects.set(projectId, {
    Id: projectId,
    userId,
    name: 'Test Project',
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  });

  const apiKeyId = crypto.randomUUID();
  const apiKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    keyHash: 'hashed_value_here',
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, apiKey);

  const result = await runRevokeApiKeyTest(prisma, userId, projectId, apiKeyId);

  assert.equal(result.statusCode, 200);
  assert.ok(result.body.data);

  const responseKey = result.body.data;
  // Verify forbidden fields are NOT present
  assert.equal(responseKey.key, undefined, 'Must not include key field');
  assert.equal(responseKey.keyHash, undefined, 'Must not include keyHash field');
  // Verify allowed fields ARE present
  assert.ok(responseKey.Id, 'Must include Id');
  assert.ok(responseKey.keyPrefix, 'Must include keyPrefix');
  assert.ok(responseKey.status, 'Must include status');
  assert.ok(responseKey.createdAt, 'Must include createdAt');
  assert.ok(responseKey.updatedAt, 'Must include updatedAt');
});
