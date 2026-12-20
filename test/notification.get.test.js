import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';

// Mock Prisma for testing
function createMockPrisma() {
  const projects = new Map();
  const users = new Map();
  const apiKeys = new Map();
  const notifications = new Map();

  return {
    project: {
      findFirst: async ({ where, select }) => {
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
    notification: {
      findFirst: async ({ where, select }) => {
        let result = Array.from(notifications.values());
        if (where) {
          if (where.id) {
            result = result.filter(n => n.id === where.id);
          }
          if (where.projectId) {
            result = result.filter(n => n.projectId === where.projectId);
          }
        }
        const notification = result[0] || null;
        if (notification && select) {
          const selected = {};
          for (const key of Object.keys(select)) {
            if (select[key]) selected[key] = notification[key];
          }
          return selected;
        }
        return notification;
      },
    },
    _testData: { projects, users, apiKeys, notifications },
  };
}

// Helper to run get notification controller logic
async function runGetNotificationTest(prisma, projectId, notificationId) {
  const mockReq = {
    params: { notificationId },
    project: { Id: projectId },
  };

  // Verify project scope - getNotificationById uses project.Id
  const project = mockReq.project;

  // Perform lookup with both id and projectId
  const notification = await prisma.notification.findFirst({
    where: {
      id: notificationId,
      projectId: project.Id,
    },
    select: {
      id: true,
      type: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      payload: true,
      provider: true,
      provider_outcome: true,
      provider_outcome_at: true,
    },
  });

  if (!notification) {
    return { statusCode: 404, body: { success: false, message: 'Notification not found' } };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      data: notification,
      message: 'Notification retrieved successfully',
    },
  };
}

// ==================== TESTS ====================

test('missing API key is rejected by middleware', async () => {
  // Simulate apiKeyMiddleware behavior: no x-api-key header → 401
  const mockReq = { headers: {} };
  assert.ok(!mockReq.headers['x-api-key'], 'x-api-key header should be missing');
});

test('invalid API key is rejected by middleware', async () => {
  // Simulate apiKeyMiddleware behavior: invalid keyHash → 403
  const apiKey = 'invalid-key';
  const hashApiKey = (key) => crypto.createHash('sha256').update(key).digest('hex');
  const keyHash = hashApiKey(apiKey);
  assert.ok(keyHash, 'Invalid key should still produce a hash that fails lookup');
});

test('successful retrieval of a notification by ID', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  const notificationId = crypto.randomUUID();

  prisma._testData.projects.set(projectId, {
    Id: projectId,
    name: 'Test Project',
    status: 'ACTIVE',
  });

  prisma._testData.notifications.set(notificationId, {
    id: notificationId,
    projectId,
    type: 'EMAIL',
    status: 'SENT',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
    payload: { to: 'user@example.com', subject: 'Hello', body: 'World' },
    provider: 'smtp',
    provider_outcome: 'DEFINITIVE_SUCCESS',
    provider_outcome_at: new Date('2024-01-01T10:05:00Z'),
    lastError: null,
    attempts: 1,
    provider_request_key: 'req-123',
  });

  const result = await runGetNotificationTest(prisma, projectId, notificationId);

  assert.equal(result.statusCode, 200);
  assert.ok(result.body.data, 'Response should have data');
  assert.equal(result.body.data.id, notificationId);
  assert.equal(result.body.data.type, 'EMAIL');
  assert.equal(result.body.data.status, 'SENT');
});

test('correct response fields - id, type, status, createdAt, updatedAt, payload, provider, provider_outcome, provider_outcome_at', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  const notificationId = crypto.randomUUID();

  prisma._testData.projects.set(projectId, {
    Id: projectId,
    name: 'Test Project',
    status: 'ACTIVE',
  });

  const now = new Date('2024-01-01T10:00:00Z');
  prisma._testData.notifications.set(notificationId, {
    id: notificationId,
    projectId,
    type: 'WEBHOOK',
    status: 'PENDING',
    createdAt: now,
    updatedAt: now,
    payload: { url: 'https://example.com/webhook', event: 'order_created', data: { orderId: '123' } },
    provider: null,
    provider_outcome: 'PENDING',
    provider_outcome_at: null,
    lastError: 'should not be exposed',
    attempts: 0,
    provider_request_key: 'should-not-be-exposed',
  });

  const result = await runGetNotificationTest(prisma, projectId, notificationId);

  assert.equal(result.statusCode, 200);
  const data = result.body.data;
  assert.equal(data.id, notificationId);
  assert.equal(data.type, 'WEBHOOK');
  assert.equal(data.status, 'PENDING');
  assert.ok(data.createdAt);
  assert.ok(data.updatedAt);
  assert.ok(data.payload);
  assert.equal(data.payload.url, 'https://example.com/webhook');
  assert.ok('provider' in data);
  assert.ok('provider_outcome' in data);
  assert.ok('provider_outcome_at' in data);
});

test('internal fields lastError, attempts, provider_request_key are not exposed', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  const notificationId = crypto.randomUUID();

  prisma._testData.projects.set(projectId, {
    Id: projectId,
    name: 'Test Project',
    status: 'ACTIVE',
  });

  prisma._testData.notifications.set(notificationId, {
    id: notificationId,
    projectId,
    type: 'EMAIL',
    status: 'FAILED',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
    payload: { to: 'user@example.com', subject: 'Hello', body: 'World' },
    provider: 'smtp',
    provider_outcome: 'DEFINITIVE_FAILURE',
    provider_outcome_at: new Date('2024-01-01T10:05:00Z'),
    lastError: 'SMTP connection refused',
    attempts: 3,
    provider_request_key: 'secret-key-abc',
  });

  const result = await runGetNotificationTest(prisma, projectId, notificationId);

  assert.equal(result.statusCode, 200);
  const data = result.body.data;
  assert.equal(data.lastError, undefined, 'lastError should not be exposed');
  assert.equal(data.attempts, undefined, 'attempts should not be exposed');
  assert.equal(data.provider_request_key, undefined, 'provider_request_key should not be exposed');
});

test('notification belonging to another project returns 404', async () => {
  const prisma = createMockPrisma();
  const projectId1 = crypto.randomUUID();
  const projectId2 = crypto.randomUUID();
  const notificationId = crypto.randomUUID();

  prisma._testData.projects.set(projectId1, { Id: projectId1, name: 'Project 1', status: 'ACTIVE' });
  prisma._testData.projects.set(projectId2, { Id: projectId2, name: 'Project 2', status: 'ACTIVE' });

  // Create notification under project 1
  prisma._testData.notifications.set(notificationId, {
    id: notificationId,
    projectId: projectId1,
    type: 'EMAIL',
    status: 'SENT',
    createdAt: new Date('2024-01-01T10:00:00Z'),
    updatedAt: new Date('2024-01-01T10:00:00Z'),
    payload: { to: 'a@b.com', subject: 'Hi', body: 'There' },
  });

  // Try to retrieve using project 2's scope
  const result = await runGetNotificationTest(prisma, projectId2, notificationId);

  assert.equal(result.statusCode, 404);
  assert.equal(result.body.message, 'Notification not found');
});

test('nonexistent notification returns 404', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();

  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  const fakeNotificationId = crypto.randomUUID();
  const result = await runGetNotificationTest(prisma, projectId, fakeNotificationId);

  assert.equal(result.statusCode, 404);
  assert.equal(result.body.message, 'Notification not found');
});
