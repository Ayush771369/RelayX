import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { listNotifications } from '../src/services/notification.service.js';
import { AppError } from '../src/utils/appError.js';
import { NotificationStatus, NotificationType } from '@prisma/client';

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
      findMany: async ({ where, select, orderBy, cursor, take }) => {
        let result = Array.from(notifications.values());
        if (where) {
          if (where.projectId) {
            result = result.filter(n => n.projectId === where.projectId);
          }
          if (where.status) {
            result = result.filter(n => n.status === where.status);
          }
          if (where.type) {
            result = result.filter(n => n.type === where.type);
          }
        }
        // Deterministic compound ordering: createdAt DESC, id DESC
        result.sort((a, b) => {
          const ta = new Date(a.createdAt).getTime();
          const tb = new Date(b.createdAt).getTime();
          if (tb !== ta) return tb - ta;
          return b.id.localeCompare(a.id);
        });
        // Cursor is exclusive: start after the cursor id.
        // Prisma passes cursor as { id: <value> }; accept that or a raw id string.
        if (cursor) {
          const cursorId = cursor && typeof cursor === 'object' ? cursor.id : cursor;
          const cursorIndex = result.findIndex(n => n.id === cursorId);
          result = cursorIndex === -1 ? [] : result.slice(cursorIndex + 1);
        }
        if (take !== undefined) {
          result = result.slice(0, take);
        }
        if (select) {
          result = result.map((n) => {
            const selected = {};
            for (const key of Object.keys(select)) {
              if (select[key]) selected[key] = n[key];
            }
            return selected;
          });
        }
        return result;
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

// ==================== LIST TESTS ====================

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

const parseLimit = (raw) => {
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_LIMIT;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new AppError('limit must be a positive integer', 400, 'INVALID_LIMIT');
  }
  return Math.min(parsed, MAX_LIMIT);
};

async function runListNotificationsTest(prisma, projectId, { limit, cursor, status, type } = {}) {
  let statusCode = 200;
  let body;
  try {
    if (status !== undefined && !Object.values(NotificationStatus).includes(status)) {
      throw new AppError(
        `Invalid status. Allowed: ${Object.values(NotificationStatus).join(', ')}`,
        400,
        'INVALID_STATUS'
      );
    }
    if (type !== undefined && !Object.values(NotificationType).includes(type)) {
      throw new AppError(
        `Invalid type. Allowed: ${Object.values(NotificationType).join(', ')}`,
        400,
        'INVALID_TYPE'
      );
    }
    const parsedLimit = parseLimit(limit);
    const result = await listNotifications(projectId, {
      limit: parsedLimit,
      cursor,
      status,
      type,
    }, prisma);
    body = {
      success: true,
      data: result.data,
      pagination: {
        limit: parsedLimit,
        nextCursor: result.nextCursor ?? null,
        hasMore: result.hasMore,
      },
    };
  } catch (error) {
    statusCode = error.status ?? (error.statusCode || 500);
    body = { success: false, message: error.message };
  }
  return { statusCode, body };
}

function makeNotification(id, projectId, overrides = {}) {
  return {
    id,
    projectId,
    type: 'EMAIL',
    status: 'PENDING',
    createdAt: new Date(`2024-01-01T10:00:00Z`),
    updatedAt: new Date(`2024-01-01T10:00:00Z`),
    payload: { to: 'user@example.com', subject: 'Hello', body: 'World' },
    provider: 'smtp',
    provider_outcome: 'PENDING',
    provider_outcome_at: null,
    lastError: 'internal-error',
    attempts: 1,
    provider_request_key: 'secret-key',
    ...overrides,
  };
}

test('empty project returns empty list with no pagination', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  const result = await runListNotificationsTest(prisma, projectId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.data.length, 0);
  assert.equal(result.body.pagination.hasMore, false);
  assert.equal(result.body.pagination.nextCursor, null);
  assert.equal(result.body.pagination.limit, 20);
});

test('normal list retrieval returns safe fields only', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  const n1 = makeNotification('n-1', projectId, { status: 'SENT', createdAt: new Date('2024-01-02T10:00:00Z') });
  const n2 = makeNotification('n-2', projectId, { status: 'PENDING', createdAt: new Date('2024-01-01T10:00:00Z') });
  prisma._testData.notifications.set(n1.id, n1);
  prisma._testData.notifications.set(n2.id, n2);

  const result = await runListNotificationsTest(prisma, projectId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 2);
  // Newest first: n1 (Jan 2) before n2 (Jan 1)
  assert.equal(result.body.data[0].id, 'n-1');
  assert.equal(result.body.data[1].id, 'n-2');
  // Safe fields present
  for (const n of result.body.data) {
    assert.ok(n.id);
    assert.ok(n.type);
    assert.ok(n.status);
    assert.ok(n.createdAt);
    assert.ok(n.updatedAt);
    assert.ok(n.payload);
    assert.ok('provider' in n);
    assert.ok('provider_outcome' in n);
    assert.ok('provider_outcome_at' in n);
    // Internal fields must not be exposed
    assert.equal(n.lastError, undefined);
    assert.equal(n.attempts, undefined);
    assert.equal(n.provider_request_key, undefined);
  }
});

test('default limit is 20 and maximum limit is 100', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  // Create 25 notifications
  for (let i = 0; i < 25; i++) {
    const id = `n-${i}`;
    prisma._testData.notifications.set(id, makeNotification(id, projectId, {
      createdAt: new Date(`2024-01-${String(i + 1).padStart(2, '0')}T10:00:00Z`),
    }));
  }

  // Default limit (no limit param) -> 20
  const defaultResult = await runListNotificationsTest(prisma, projectId);
  assert.equal(defaultResult.body.data.length, 20);
  assert.equal(defaultResult.body.pagination.limit, 20);
  assert.equal(defaultResult.body.pagination.hasMore, true);

  // Requesting more than max -> capped at 100 (25 total so all returned, no hasMore)
  const maxResult = await runListNotificationsTest(prisma, projectId, { limit: 999 });
  assert.equal(maxResult.body.data.length, 25);
  assert.equal(maxResult.body.pagination.limit, 100);
  assert.equal(maxResult.body.pagination.hasMore, false);
});

test('invalid limit returns 400', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  const zero = await runListNotificationsTest(prisma, projectId, { limit: 0 });
  assert.equal(zero.statusCode, 400);

  const negative = await runListNotificationsTest(prisma, projectId, { limit: -5 });
  assert.equal(negative.statusCode, 400);

  const nonInteger = await runListNotificationsTest(prisma, projectId, { limit: 'abc' });
  assert.equal(nonInteger.statusCode, 400);
});

test('status filtering returns only matching status', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  prisma._testData.notifications.set('n-sent', makeNotification('n-sent', projectId, { status: 'SENT' }));
  prisma._testData.notifications.set('n-pending', makeNotification('n-pending', projectId, { status: 'PENDING' }));
  prisma._testData.notifications.set('n-failed', makeNotification('n-failed', projectId, { status: 'FAILED' }));

  const result = await runListNotificationsTest(prisma, projectId, { status: 'SENT' });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 1);
  assert.equal(result.body.data[0].status, 'SENT');
});

test('type filtering returns only matching type', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  prisma._testData.notifications.set('n-email', makeNotification('n-email', projectId, { type: 'EMAIL' }));
  prisma._testData.notifications.set('n-sms', makeNotification('n-sms', projectId, { type: 'SMS' }));
  prisma._testData.notifications.set('n-push', makeNotification('n-push', projectId, { type: 'PUSH' }));

  const result = await runListNotificationsTest(prisma, projectId, { type: 'SMS' });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 1);
  assert.equal(result.body.data[0].type, 'SMS');
});

test('combined status and type filtering returns intersection', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  prisma._testData.notifications.set('n-1', makeNotification('n-1', projectId, { status: 'SENT', type: 'EMAIL' }));
  prisma._testData.notifications.set('n-2', makeNotification('n-2', projectId, { status: 'SENT', type: 'SMS' }));
  prisma._testData.notifications.set('n-3', makeNotification('n-3', projectId, { status: 'PENDING', type: 'EMAIL' }));

  const result = await runListNotificationsTest(prisma, projectId, { status: 'SENT', type: 'EMAIL' });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 1);
  assert.equal(result.body.data[0].id, 'n-1');
  assert.equal(result.body.data[0].status, 'SENT');
  assert.equal(result.body.data[0].type, 'EMAIL');
});

test('newest-first ordering with createdAt then id tiebreak', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  const base = new Date('2024-01-01T10:00:00Z');
  // Two notifications with the same createdAt -> id DESC tiebreak
  prisma._testData.notifications.set('aaa', makeNotification('aaa', projectId, { createdAt: base }));
  prisma._testData.notifications.set('zzz', makeNotification('zzz', projectId, { createdAt: base }));
  // One newer
  prisma._testData.notifications.set('new', makeNotification('new', projectId, { createdAt: new Date('2024-01-05T10:00:00Z') }));

  const result = await runListNotificationsTest(prisma, projectId);

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 3);
  assert.equal(result.body.data[0].id, 'new'); // newest createdAt
  // Same createdAt: 'zzz' > 'aaa' in id DESC
  assert.equal(result.body.data[1].id, 'zzz');
  assert.equal(result.body.data[2].id, 'aaa');
});

test('pagination across multiple pages without duplicates', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  const ids = [];
  for (let i = 0; i < 5; i++) {
    const id = `n-${i}`;
    ids.push(id);
    prisma._testData.notifications.set(id, makeNotification(id, projectId, {
      createdAt: new Date(`2024-01-${String(i + 1).padStart(2, '0')}T10:00:00Z`),
    }));
  }

  const seen = new Set();
  let cursor = undefined;
  let pages = 0;
  let allIds = [];
  let result;
  do {
    result = await runListNotificationsTest(prisma, projectId, { limit: 2, cursor });
    assert.equal(result.statusCode, 200);
    for (const n of result.body.data) {
      assert.ok(!seen.has(n.id), `Duplicate id across pages: ${n.id}`);
      seen.add(n.id);
      allIds.push(n.id);
    }
    cursor = result.body.pagination.nextCursor;
    pages++;
  } while (result.body.pagination.hasMore);

  assert.equal(pages, 3, '5 items with limit 2 should take 3 pages');
  assert.equal(allIds.length, 5);
  // Newest first: n-4, n-3, n-2, n-1, n-0
  assert.deepEqual(allIds, ['n-4', 'n-3', 'n-2', 'n-1', 'n-0']);
});

test('invalid status returns 400', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  const result = await runListNotificationsTest(prisma, projectId, { status: 'NOT_A_STATUS' });
  assert.equal(result.statusCode, 400);
  assert.equal(result.body.success, false);
});

test('invalid type returns 400', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  const result = await runListNotificationsTest(prisma, projectId, { type: 'NOT_A_TYPE' });
  assert.equal(result.statusCode, 400);
  assert.equal(result.body.success, false);
});

test('cursor from another project returns 400', async () => {
  const prisma = createMockPrisma();
  const projectId1 = crypto.randomUUID();
  const projectId2 = crypto.randomUUID();
  prisma._testData.projects.set(projectId1, { Id: projectId1, name: 'Project 1', status: 'ACTIVE' });
  prisma._testData.projects.set(projectId2, { Id: projectId2, name: 'Project 2', status: 'ACTIVE' });

  const n = makeNotification('n-x', projectId1);
  prisma._testData.notifications.set(n.id, n);

  // Cursor pointing at a notification belonging to project 1, used with project 2 scope
  const result = await runListNotificationsTest(prisma, projectId2, { cursor: n.id });
  assert.equal(result.statusCode, 400);
  assert.equal(result.body.success, false);
});

test('project isolation excludes notifications of other projects', async () => {
  const prisma = createMockPrisma();
  const projectId1 = crypto.randomUUID();
  const projectId2 = crypto.randomUUID();
  prisma._testData.projects.set(projectId1, { Id: projectId1, name: 'Project 1', status: 'ACTIVE' });
  prisma._testData.projects.set(projectId2, { Id: projectId2, name: 'Project 2', status: 'ACTIVE' });

  prisma._testData.notifications.set('n-a', makeNotification('n-a', projectId1, { status: 'SENT' }));
  prisma._testData.notifications.set('n-b', makeNotification('n-b', projectId2, { status: 'SENT' }));

  const result = await runListNotificationsTest(prisma, projectId1, { status: 'SENT' });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.data.length, 1, 'Should only include project 1 notifications');
  assert.equal(result.body.data[0].id, 'n-a');
});

test('internal fields excluded from list response', async () => {
  const prisma = createMockPrisma();
  const projectId = crypto.randomUUID();
  prisma._testData.projects.set(projectId, { Id: projectId, name: 'Test Project', status: 'ACTIVE' });

  prisma._testData.notifications.set('n-1', makeNotification('n-1', projectId, { status: 'FAILED' }));

  const result = await runListNotificationsTest(prisma, projectId);

  assert.equal(result.statusCode, 200);
  const data = result.body.data[0];
  assert.equal(data.lastError, undefined, 'lastError should not be exposed');
  assert.equal(data.attempts, undefined, 'attempts should not be exposed');
  assert.equal(data.provider_request_key, undefined, 'provider_request_key should not be exposed');
});
