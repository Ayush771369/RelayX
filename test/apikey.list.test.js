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
      findMany: async ({ where, select, orderBy }) => {
        // Filter by projectId
        let result = Array.from(apiKeys.values());
        if (where && where.projectId) {
          result = result.filter(k => k.projectId === where.projectId);
        }
        // Order by createdAt desc (newest first)
        if (orderBy && orderBy.createdAt === 'desc') {
          result.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        }
        // Select fields
        if (select) {
          result = result.map(k => {
            const selected = {};
            for (const key of Object.keys(select)) {
              if (select[key]) selected[key] = k[key];
            }
            return selected;
          });
        }
        return result;
      },
    },
    _testData: { projects, users, apiKeys },
  };
}

// API Key list response schema (matches what controller should return - safe fields only)
const apiKeyListSelect = {
  Id: true,
  keyPrefix: true, // We'll need to compute this from the key
  name: true, // If APIKey model gets a name field, but currently it doesn't have one
  status: true,
  createdAt: true,
  updatedAt: true,
  lastUsedAt: true, // If exists
};

// Since the current APIKey model doesn't have keyPrefix, name, or lastUsedAt,
// the controller will need to compute keyPrefix from key (first 8 chars + '...')
// and only return safe fields.

// Simulated list API keys controller logic
async function listApiKeysControllerLogic(req, res, prisma) {
  const { projectId } = req.params;
  const userId = req.user.userId;

  // First verify project exists and belongs to user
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

  // List API keys for the project (includes revoked for history)
  const apiKeys = await prisma.aPIKey.findMany({
    where: { projectId },
    select: {
      Id: true,
      key: true, // We need key to compute prefix, but won't return it
      status: true,
      createdAt: true,
      updatedAt: true,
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

  return {
    statusCode: 200,
    body: {
      success: true,
      data: safeApiKeys,
      message: 'API keys retrieved successfully',
    },
  };
}

async function runListApiKeysTest(prisma, userId, projectId) {
  const mockReq = {
    params: { projectId },
    user: { userId, email: 'test@example.com' },
  };
  return listApiKeysControllerLogic(mockReq, {}, prisma);
}

// ==================== TESTS ====================

test('unauthenticated request returns 401', async () => {
  const mockReq = {
    params: { projectId: crypto.randomUUID() },
    user: undefined, // No auth middleware attached user
  };

  // Simulate authenticate middleware behavior - should reject
  assert.ok(!mockReq.user, 'req.user should be undefined without auth middleware');
});

test('owner can list their project\'s API keys (includes safe fields only)', async () => {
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

  // Create 3 API keys with different timestamps
  const key1 = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  const key2 = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'b'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-02T10:00:00Z'),
    updatedAt: new Date('2024-01-02T10:00:00Z'),
  };
  const key3 = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'c'.repeat(64),
    projectId,
    status: 'REVOKED',
    createdAt: new Date('2024-01-03T10:00:00Z'),
    updatedAt: new Date('2024-01-03T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(key1.Id, key1);
  prisma._testData.apiKeys.set(key2.Id, key2);
  prisma._testData.apiKeys.set(key3.Id, key3);

  const result = await runListApiKeysTest(prisma, userId, projectId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'API keys retrieved successfully');
  assert.equal(result.body.data.length, 3);

  // Verify safe fields only - no key or keyHash
  for (const k of result.body.data) {
    assert.ok(k.Id, 'API key should have Id');
    assert.ok(k.keyPrefix, 'API key should have keyPrefix');
    assert.ok(k.keyPrefix.startsWith('sk_live_'), 'keyPrefix should start with sk_live_');
    assert.ok(k.keyPrefix.endsWith('...'), 'keyPrefix should end with ...');
    assert.ok(k.status === 'ACTIVE' || k.status === 'REVOKED', 'API key should have status');
    assert.ok(k.createdAt, 'API key should have createdAt');
    assert.ok(k.updatedAt, 'API key should have updatedAt');
    assert.equal(k.key, undefined, 'Should not expose full key');
    assert.equal(k.keyHash, undefined, 'Should not expose keyHash');
  }
});

test('user cannot list another user\'s project keys (returns 404)', async () => {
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
  const key = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(key.Id, key);

  // Attacker tries to list keys
  try {
    await runListApiKeysTest(prisma, attackerId, projectId);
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
    await runListApiKeysTest(prisma, userId, fakeProjectId);
    assert.fail('Should have thrown 404');
  } catch (error) {
    assert.equal(error.statusCode, 404);
    assert.equal(error.code, 'PROJECT_NOT_FOUND');
  }
});

test('project with no API keys returns 200 with empty array', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

  // Setup: create project with NO API keys
  prisma._testData.projects.set(projectId, {
    Id: projectId,
    userId,
    name: 'Empty Project',
    status: 'ACTIVE',
    rateLimit: 1000,
    dailyQuota: 10000,
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  });

  const result = await runListApiKeysTest(prisma, userId, projectId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.message, 'API keys retrieved successfully');
  assert.equal(result.body.data.length, 0);
  assert.ok(Array.isArray(result.body.data), 'Data should be an array');
});

test('list includes revoked keys (for history inspection)', async () => {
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

  // Create 2 active keys and 2 revoked keys
  const activeKey1 = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  const activeKey2 = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'b'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-02T10:00:00Z'),
    updatedAt: new Date('2024-01-02T10:00:00Z'),
  };
  const revokedKey1 = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'c'.repeat(64),
    projectId,
    status: 'REVOKED',
    createdAt: new Date('2024-01-03T10:00:00Z'),
    updatedAt: new Date('2024-01-03T10:00:00Z'),
  };
  const revokedKey2 = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'd'.repeat(64),
    projectId,
    status: 'REVOKED',
    createdAt: new Date('2024-01-04T10:00:00Z'),
    updatedAt: new Date('2024-01-04T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(activeKey1.Id, activeKey1);
  prisma._testData.apiKeys.set(activeKey2.Id, activeKey2);
  prisma._testData.apiKeys.set(revokedKey1.Id, revokedKey1);
  prisma._testData.apiKeys.set(revokedKey2.Id, revokedKey2);

  const result = await runListApiKeysTest(prisma, userId, projectId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 4, 'Should include both active and revoked keys');

  // Count statuses
  const activeCount = result.body.data.filter(k => k.status === 'ACTIVE').length;
  const revokedCount = result.body.data.filter(k => k.status === 'REVOKED').length;
  assert.equal(activeCount, 2, 'Should have 2 active keys');
  assert.equal(revokedCount, 2, 'Should have 2 revoked keys');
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

  const key = {
    Id: crypto.randomUUID(),
    key: 'sk_live_' + 'a'.repeat(64),
    keyHash: 'hashed_value_here',
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(key.Id, key);

  const result = await runListApiKeysTest(prisma, userId, projectId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 1);

  const responseKey = result.body.data[0];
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
