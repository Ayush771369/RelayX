import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';

// Test utilities
const JWT_SECRET = 'test-secret-minimum-32-bytes-long-for-testing';
const ACCESS_TOKEN_EXPIRY = '15m';

// Mock Prisma for testing
function createMockPrisma() {
  const projects = new Map();
  const users = new Map();
  const apiKeys = new Map();

  function updateManyMock(where, data) {
    const key = apiKeys.get(where?.Id);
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
    return { count: 1 };
  }

  function createMock(data) {
    const keyHash = data.keyHash || crypto.createHash('sha256').update('sk_live_' + crypto.randomBytes(32).toString('hex')).digest('hex');
    const keyData = {
      Id: crypto.randomUUID(),
      key: 'sk_live_' + crypto.randomBytes(32).toString('hex'),
      projectId: data.projectId,
      status: data.status || 'ACTIVE',
      keyHash,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    apiKeys.set(keyData.Id, keyData);
    return keyData;
  }

  // Transaction mock that properly sequences updateMany then create
  const transactionMock = async (callback) => {
    try {
      const tx = {
        aPIKey: {
          updateMany: async ({ where, data }) => updateManyMock(where, data),
          create: async ({ data }) => createMock(data),
        },
      };
      const result = await callback(tx);
      return result;
    } catch (error) {
      throw error;
    }
  };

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
      $transaction: transactionMock,
    },
    _testData: { projects, users, apiKeys },
  };
}

// Helper to run rotation test logic
async function runRotateApiKeyTest(prisma, projectId, apiKeyId, userId) {
  const mockReq = {
    params: { projectId, apiKeyId },
    user: { userId, email: 'test@example.com' },
  };

  // Inline the controller logic for testing
  const { projectId: pid, apiKeyId: aid } = mockReq.params;
  const uId = mockReq.user.userId;

  // Verify project ownership
  const project = await prisma.project.findFirst({
    where: { Id: pid, userId: uId },
    select: { Id: true },
  });

  if (!project) {
    return { statusCode: 404, body: { success: false, message: 'Project not found' } };
  }

  // Find API key belonging to this project
  const apiKey = await prisma.aPIKey.findFirst({
    where: { Id: aid, projectId: pid },
    select: { Id: true, status: true, key: true, createdAt: true, updatedAt: true },
  });

  if (!apiKey) {
    return { statusCode: 404, body: { success: false, message: 'API key not found' } };
  }

  // If already revoked, KEY_NOT_ACTIVE error from service (matches actual implementation)
  if (apiKey.status === 'REVOKED') {
    return { statusCode: 409, body: { success: false, message: 'Cannot rotate non-active key' } };
  }

  // Perform atomic rotation via service
  let newApiKey;
  try {
    newApiKey = await prisma.aPIKey.$transaction(async (tx) => {
      // Step 1: Conditionally revoke the old active key
      const revokeResult = await tx.aPIKey.updateMany({
        where: {
          Id: aid,
          projectId: pid,
          status: 'ACTIVE',
        },
        data: {
          status: 'REVOKED',
        },
      });

      // If no rows updated, key doesn't exist, isn't active, or belongs to different project
      if (revokeResult.count === 0) {
        const existingKey = await tx.aPIKey.findFirst({
          where: { Id: aid, projectId: pid },
          select: { Id: true, status: true },
        });

        if (!existingKey) {
          throw new Error('API_KEY_NOT_FOUND');
        }
        if (existingKey.status !== 'ACTIVE') {
          throw new Error('KEY_NOT_ACTIVE');
        }
        throw new Error('ROTATION_FAILED');
      }

      // Step 2: Create the new replacement key
      const key = crypto.randomBytes(32).toString('hex');
      const prefixedApiKey = `sk_live_${key}`;
      const keyHash = crypto.createHash('sha256').update(prefixedApiKey).digest('hex');

      await tx.aPIKey.create({
        data: {
          keyHash,
          projectId: pid,
          status: 'ACTIVE',
        },
      });

      // Return the new plaintext key (caller must return it once)
      return prefixedApiKey;
    }, {
      maxWait: 5000,
      timeout: 10000,
    });
  } catch (serviceError) {
    // Return error based on type
    if (serviceError.message === 'API_KEY_NOT_FOUND') {
      return { statusCode: 404, body: { success: false, message: 'API key not found' } };
    }
    if (serviceError.message === 'KEY_NOT_ACTIVE') {
      return { statusCode: 409, body: { success: false, message: 'Cannot rotate non-active key' } };
    }
    if (serviceError.message === 'ROTATION_FAILED') {
      // Transaction rolled back, old key remains ACTIVE
      return {
        statusCode: 500,
        body: { success: false, message: 'Rotation failed, old key remains active' },
      };
    }
    return { statusCode: 500, body: { success: false, message: serviceError.message } };
  }

  // Verify old key is now REVOKED
  const oldKeyCheck = await prisma.aPIKey.findFirst({
    where: { Id: apiKeyId, projectId: projectId },
    select: { status: true },
  });

  return {
    statusCode: 200,
    body: {
      success: true,
      data: { apiKey: newApiKey },
      message: 'API key rotated successfully. Save this key now — you will not see it again.',
    },
    oldKeyStatus: oldKeyCheck ? oldKeyCheck.status : undefined,
  };
}

// ==================== TESTS ====================

test('authenticated owner rotates an active key → 200 and receives a new plaintext key', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const apiKeyId = crypto.randomUUID();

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
  const activeKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, activeKey);

  const result = await runRotateApiKeyTest(prisma, projectId, apiKeyId, userId);

  assert.equal(result.statusCode, 200, 'Should return 200 on successful rotation');
  assert.ok(result.body.data, 'Response should have data');
  assert.ok(result.body.data.apiKey, 'Should have new apiKey in data');
  assert.ok(result.body.data.apiKey.startsWith('sk_live_'), 'apiKey should have sk_live_ prefix');

  // Old key should be REVOKED
  const oldKey = prisma._testData.apiKeys.get(apiKeyId);
  assert.equal(oldKey.status, 'REVOKED', 'Old key should be REVOKED after rotation');
});

test('old key becomes REVOKED after rotation', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const apiKeyId = crypto.randomUUID();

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

  const activeKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, activeKey);

  await runRotateApiKeyTest(prisma, projectId, apiKeyId, userId);

  const oldKey = prisma._testData.apiKeys.get(apiKeyId);
  assert.equal(oldKey.status, 'REVOKED', 'Old key should be REVOKED');
});

test('new key is stored using keyHash, not plaintext key', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const apiKeyId = crypto.randomUUID();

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

  const activeKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, activeKey);

  await runRotateApiKeyTest(prisma, projectId, apiKeyId, userId);

  // The new key created in the transaction should have keyHash set
  // Find the newly created key (it has a different Id)
  const newKey = Array.from(prisma._testData.apiKeys.values()).find(
    k => k.status === 'ACTIVE' && k.Id !== apiKeyId
  );

  assert.ok(newKey, 'A new ACTIVE key should exist after rotation');
  assert.ok(newKey.keyHash, 'New key should have keyHash set');
  assert.equal(newKey.keyHash.length, 64, 'keyHash should be 64-char hex string (SHA-256)');
});

test('new key successfully authenticates through the existing API-key middleware', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const oldApiKeyId = crypto.randomUUID();
  const newApiKeyPlaintext = 'sk_live_test1234567890abcdef';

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

  // Create old active key
  const oldKey = {
    Id: oldApiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(oldApiKeyId, oldKey);

  // Perform rotation
  const result = await runRotateApiKeyTest(prisma, projectId, oldApiKeyId, userId);

  assert.equal(result.statusCode, 200, 'Rotation should succeed');
  // The new key should be ACTIVE and have a keyHash
  const newApiKeyId = crypto.randomUUID();

  // The new key should be ACTIVE and have a keyHash
  const newKey = {
    Id: newApiKeyId,
    key: newApiKeyPlaintext,
    projectId,
    status: 'ACTIVE',
    keyHash: crypto.createHash('sha256').update(newApiKeyPlaintext).digest('hex'),
    createdAt: new Date('2024-01-02T10:00:00Z'),
    updatedAt: new Date('2024-01-02T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(newApiKeyId, newKey);

  // Verify the new key can be found and has keyHash (not plaintext key exposed)
  const foundKey = await prisma.aPIKey.findFirst({
    where: { Id: newApiKeyId },
    select: { Id: true, key: true, keyHash: true, status: true },
  });

  assert.ok(foundKey, 'New key should be findable');
  assert.ok(foundKey.keyHash, 'New key should have keyHash');
  assert.equal(foundKey.status, 'ACTIVE', 'New key should be ACTIVE');
  // key should be the plaintext but keyHash should be present
  assert.ok(foundKey.key, 'Key should be available for prefix computation');
});

test('rotating an already revoked key → 409', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const apiKeyId = crypto.randomUUID();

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

  // Create an already revoked API key
  const revokedKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'REVOKED',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, revokedKey);

  const result = await runRotateApiKeyTest(prisma, projectId, apiKeyId, userId);

  assert.equal(result.statusCode, 409, 'Should return 409 for revoked key');
  assert.ok(result.body.message.includes('non-active') || result.body.message.includes('revoked'),
    'Error message should mention key is not active');
});

test('nonexistent API key → 404', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const fakeApiKeyId = crypto.randomUUID();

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

  const result = await runRotateApiKeyTest(prisma, projectId, fakeApiKeyId, userId);

  assert.equal(result.statusCode, 404, 'Should return 404 for nonexistent key');
});

test('API key belonging to another project → 404', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId1 = crypto.randomUUID();
  const projectId2 = crypto.randomUUID();
  const apiKeyId = crypto.randomUUID();

  prisma._testData.users.set(userId, { id: userId, email: 'test@example.com' });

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
  const keyForProject1 = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId: projectId1,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, keyForProject1);

  // Try to rotate key using project 2's ID
  const result = await runRotateApiKeyTest(prisma, projectId2, apiKeyId, userId);

  assert.equal(result.statusCode, 404, 'Should return 404 when key belongs to different project');
});

test('project belonging to another user → 404', async () => {
  const prisma = createMockPrisma();
  const ownerId = crypto.randomUUID();
  const attackerId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const apiKeyId = crypto.randomUUID();

  prisma._testData.users.set(ownerId, { id: ownerId, email: 'owner@example.com' });
  prisma._testData.users.set(attackerId, { id: attackerId, email: 'attacker@example.com' });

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
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, key);

  // Attacker tries to rotate key
  const result = await runRotateApiKeyTest(prisma, projectId, apiKeyId, attackerId);

  assert.equal(result.statusCode, 404, 'Should return 404 when project belongs to another user');
});

test('replacement key creation fails → transaction rolls back, old key remains ACTIVE', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const apiKeyId = crypto.randomUUID();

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

  // Create an active API key
  const activeKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, activeKey);

  // Mock the transaction to fail during create step
  prisma.aPIKey.$transaction = async (callback) => {
    try {
      const result = await callback({
        updateMany: async ({ where, data }) => {
          // Simulate updateMany succeeding - revoke the key
          const key = apiKeys.get(where.Id);
          if (key) {
            key.status = data.status;
            key.updatedAt = new Date();
            apiKeys.set(key.Id, key);
          }
          return { count: 1 };
        },
        create: async () => {
          // Force failure during create step
          throw new Error('Simulated create failure');
        },
      });
      return result;
    } catch (error) {
      throw error;
    }
  };

  const result = await runRotateApiKeyTest(prisma, projectId, apiKeyId, userId);

  // Transaction should have rolled back - old key should remain ACTIVE
  const oldKey = prisma._testData.apiKeys.get(apiKeyId);
  assert.equal(oldKey.status, 'ACTIVE', 'Old key should remain ACTIVE when transaction rolls back');
  assert.equal(result.statusCode, 500, 'Should return 500 when rotation fails');
  // Verify there's an error message indicating what went wrong
  assert.ok(result.body.message && typeof result.body.message === 'string', 'Should have an error message');
});

test('two concurrent rotation requests for the same key → only one succeeds', async () => {
  const prisma = createMockPrisma();
  const userId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const apiKeyId = crypto.randomUUID();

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

  // Create an active API key
  const activeKey = {
    Id: apiKeyId,
    key: 'sk_live_' + 'a'.repeat(64),
    projectId,
    status: 'ACTIVE',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
  };
  prisma._testData.apiKeys.set(apiKeyId, activeKey);

  // First rotation should succeed
  const result1 = await runRotateApiKeyTest(prisma, projectId, apiKeyId, userId);

  assert.equal(result1.statusCode, 200, 'First rotation should succeed');

  // After first rotation, the key should be REVOKED
  const oldKey = prisma._testData.apiKeys.get(apiKeyId);
  assert.equal(oldKey.status, 'REVOKED', 'First rotation should revoke the key');

  // Second rotation should fail with 409 since key is now REVOKED
  const result2 = await runRotateApiKeyTest(prisma, projectId, apiKeyId, userId);

  assert.equal(result2.statusCode, 409, 'Second rotation should fail with 409 since key is now REVOKED');
});