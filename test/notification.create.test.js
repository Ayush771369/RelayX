import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { createNotification } from '../src/services/notification.service.js';
import { AppError } from '../src/utils/appError.js';

// Mock Prisma client supporting $transaction, notification.create and outboxEvent.create
function createMockPrisma() {
  const notifications = new Map();
  const outboxEvents = new Map();

  const txClient = {
    notification: {
      create: async ({ data }) => {
        const id = crypto.randomUUID();
        const record = { id, ...data };
        notifications.set(id, record);
        return record;
      },
    },
    outboxEvent: {
      create: async ({ data }) => {
        const id = crypto.randomUUID();
        const record = { id, ...data };
        outboxEvents.set(id, record);
        return record;
      },
    },
  };

  return {
    $queryRaw: async (strings, ...values) => {
      // Simulate the single-CTE insert: values are
      // [notificationId, projectId, type, payloadJson, outboxEventId, eventType, outboxPayloadJson]
      const [
        notificationId,
        projectId,
        type,
        payloadJson,
        outboxEventId,
        eventType,
        outboxPayloadJson,
      ] = values;

      const notification = {
        id: notificationId,
        projectId,
        type,
        payload: typeof payloadJson === 'string' ? JSON.parse(payloadJson) : payloadJson,
        status: 'PENDING',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      notifications.set(notificationId, notification);

      const outboxEvent = {
        id: outboxEventId,
        entity_type: 'notification',
        entity_id: notificationId,
        event_type: eventType,
        payload: typeof outboxPayloadJson === 'string' ? JSON.parse(outboxPayloadJson) : outboxPayloadJson,
        status: 'PENDING',
        created_at: new Date(),
      };
      outboxEvents.set(outboxEventId, outboxEvent);

      return [{
        n_id: notificationId,
        n_projectId: projectId,
        n_type: type,
        n_payload: notification.payload,
        n_status: 'PENDING',
        n_createdAt: notification.createdAt,
        n_updatedAt: notification.updatedAt,
        o_id: outboxEventId,
        o_entity_type: 'notification',
        o_entity_id: notificationId,
        o_event_type: eventType,
        o_payload: outboxEvent.payload,
        o_status: 'PENDING',
        o_created_at: outboxEvent.created_at,
      }];
    },
    $transaction: async (callback) => callback(txClient),
    _testData: { notifications, outboxEvents },
  };
}

async function runCreateNotification(prisma, project, data) {
  return createNotification(project, data, prisma);
}

const project = { Id: 'proj-1' };

// ==================== TESTS ====================

test('missing type returns 400 MISSING_NOTIFICATION_DATA', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { payload: { to: 'a@b.com' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'MISSING_NOTIFICATION_DATA'
  );
});

test('missing payload returns 400 MISSING_NOTIFICATION_DATA', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'EMAIL' }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'MISSING_NOTIFICATION_DATA'
  );
});

test('missing both type and payload returns 400 MISSING_NOTIFICATION_DATA', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, {}),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'MISSING_NOTIFICATION_DATA'
  );
});

test('unsupported notification type returns 400 UNSUPPORTED_NOTIFICATION_TYPE', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'FAX', payload: {} }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'UNSUPPORTED_NOTIFICATION_TYPE'
  );
});

test('EMAIL missing to returns 400 INVALID_EMAIL_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'EMAIL', payload: { subject: 'Hi', body: 'There' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_EMAIL_NOTIFICATION_PAYLOAD'
  );
});

test('EMAIL missing subject returns 400 INVALID_EMAIL_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'EMAIL', payload: { to: 'a@b.com', body: 'There' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_EMAIL_NOTIFICATION_PAYLOAD'
  );
});

test('EMAIL missing body returns 400 INVALID_EMAIL_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'EMAIL', payload: { to: 'a@b.com', subject: 'Hi' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_EMAIL_NOTIFICATION_PAYLOAD'
  );
});

test('SMS missing to returns 400 INVALID_SMS_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'SMS', payload: { message: 'Hi' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_SMS_NOTIFICATION_PAYLOAD'
  );
});

test('SMS missing message returns 400 INVALID_SMS_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'SMS', payload: { to: '+15550000000' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_SMS_NOTIFICATION_PAYLOAD'
  );
});

test('PUSH missing deviceId returns 400 INVALID_PUSH_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'PUSH', payload: { message: 'Hi' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_PUSH_NOTIFICATION_PAYLOAD'
  );
});

test('PUSH missing message returns 400 INVALID_PUSH_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'PUSH', payload: { deviceId: 'dev-1' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_PUSH_NOTIFICATION_PAYLOAD'
  );
});

test('WEBHOOK missing url returns 400 INVALID_WEBHOOK_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'WEBHOOK', payload: { event: 'x', data: {} } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_WEBHOOK_NOTIFICATION_PAYLOAD'
  );
});

test('WEBHOOK missing event returns 400 INVALID_WEBHOOK_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'WEBHOOK', payload: { url: 'https://example.com', data: {} } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_WEBHOOK_NOTIFICATION_PAYLOAD'
  );
});

test('WEBHOOK missing data returns 400 INVALID_WEBHOOK_NOTIFICATION_PAYLOAD', async () => {
  const prisma = createMockPrisma();
  await assert.rejects(
    () => runCreateNotification(prisma, project, { type: 'WEBHOOK', payload: { url: 'https://example.com', event: 'x' } }),
    (err) => err instanceof AppError && err.status === 400 && err.code === 'INVALID_WEBHOOK_NOTIFICATION_PAYLOAD'
  );
});

test('valid EMAIL notification is created with PENDING status', async () => {
  const prisma = createMockPrisma();
  const payload = { to: 'a@b.com', subject: 'Hi', body: 'There' };
  const result = await runCreateNotification(prisma, project, { type: 'EMAIL', payload });

  assert.ok(result.notification.id);
  assert.equal(result.notification.projectId, 'proj-1');
  assert.equal(result.notification.type, 'EMAIL');
  assert.equal(result.notification.status, 'PENDING');
  assert.equal(result.notification.payload.to, 'a@b.com');
  assert.ok(result.outboxEvent.id);
  assert.equal(result.outboxEvent.entity_type, 'notification');
  assert.equal(result.outboxEvent.event_type, 'notification_EMAIL_send');
  assert.equal(result.outboxEvent.status, 'PENDING');
});

test('valid SMS notification is created with PENDING status', async () => {
  const prisma = createMockPrisma();
  const result = await runCreateNotification(prisma, project, {
    type: 'SMS',
    payload: { to: '+15550000000', message: 'Hello' },
  });

  assert.equal(result.notification.type, 'SMS');
  assert.equal(result.notification.status, 'PENDING');
  assert.equal(result.outboxEvent.event_type, 'notification_SMS_send');
});

test('valid PUSH notification is created with PENDING status', async () => {
  const prisma = createMockPrisma();
  const result = await runCreateNotification(prisma, project, {
    type: 'PUSH',
    payload: { deviceId: 'dev-1', message: 'Hello' },
  });

  assert.equal(result.notification.type, 'PUSH');
  assert.equal(result.notification.status, 'PENDING');
  assert.equal(result.outboxEvent.event_type, 'notification_PUSH_send');
});

test('valid WEBHOOK notification is created with PENDING status', async () => {
  const prisma = createMockPrisma();
  const result = await runCreateNotification(prisma, project, {
    type: 'WEBHOOK',
    payload: { url: 'https://example.com', event: 'order_created', data: { orderId: '123' } },
  });

  assert.equal(result.notification.type, 'WEBHOOK');
  assert.equal(result.notification.status, 'PENDING');
  assert.equal(result.outboxEvent.event_type, 'notification_WEBHOOK_send');
});

// ==================== SQL CAST TESTS ====================

/**
 * These tests verify that the $queryRaw CTE in createNotification emits explicit
 * PostgreSQL casts for enum and JSONB columns. Without them, Postgres throws
 * 42804 ("column X is of type enum but expression is of type text") and the
 * ingestion path returns HTTP 500. We capture the raw SQL template strings
 * (without mocking query execution) and assert the casts are present.
 */
function createSqlCapturePrisma() {
  const captured = { strings: [], values: [] };
  const txClient = {
    notification: { create: async () => ({ id: 'n-1' }) },
    outboxEvent: { create: async () => ({ id: 'o-1' }) },
    $queryRaw: async (strings, ...values) => {
      captured.strings.push(strings.raw.join(''));
      captured.values.push(values);
      return [{}];
    },
    $transaction: async (callback) => callback(txClient),
  };
  return { prisma: txClient, captured };
}

test('$queryRaw CTE casts Notification.type to NotificationType enum', async () => {
  const { prisma, captured } = createSqlCapturePrisma();
  await runCreateNotification(prisma, { Id: 'proj-1' }, {
    type: 'EMAIL',
    payload: { to: 'a@b.com', subject: 'Hi', body: 'There' },
  });

  const sql = captured.strings.join('');
  assert.ok(sql.includes('::"NotificationType"'),
    `SQL must cast type to NotificationType enum. Got: ${sql.slice(0, 300)}`);
});

test('$queryRaw CTE casts Notification.status to NotificationStatus enum', async () => {
  const { prisma, captured } = createSqlCapturePrisma();
  await runCreateNotification(prisma, { Id: 'proj-1' }, {
    type: 'EMAIL',
    payload: { to: 'a@b.com', subject: 'Hi', body: 'There' },
  });

  const sql = captured.strings.join('');
  assert.ok(sql.includes('::"NotificationStatus"'),
    `SQL must cast status to NotificationStatus enum. Got: ${sql.slice(0, 300)}`);
});

test('$queryRaw CTE casts OutboxEvent.status to OutboxStatus enum', async () => {
  const { prisma, captured } = createSqlCapturePrisma();
  await runCreateNotification(prisma, { Id: 'proj-1' }, {
    type: 'EMAIL',
    payload: { to: 'a@b.com', subject: 'Hi', body: 'There' },
  });

  const sql = captured.strings.join('');
  assert.ok(sql.includes('::"OutboxStatus"'),
    `SQL must cast outbox status to OutboxStatus enum. Got: ${sql.slice(0, 300)}`);
});

test('$queryRaw CTE casts payload columns to jsonb', async () => {
  const { prisma, captured } = createSqlCapturePrisma();
  await runCreateNotification(prisma, { Id: 'proj-1' }, {
    type: 'EMAIL',
    payload: { to: 'a@b.com', subject: 'Hi', body: 'There' },
  });

  const sql = captured.strings.join('');
  assert.ok(sql.includes('::jsonb'),
    `SQL must cast payload columns to jsonb. Got: ${sql.slice(0, 300)}`);
});

test('$queryRaw CTE uses quoted aliases so camelCase column names survive Postgres case-folding', async () => {
  const { prisma, captured } = createSqlCapturePrisma();
  await runCreateNotification(prisma, { Id: 'proj-1' }, {
    type: 'EMAIL',
    payload: { to: 'a@b.com', subject: 'Hi', body: 'There' },
  });

  const sql = captured.strings.join('');
  // Unquoted AS aliases get case-folded to lowercase by Postgres; quoted aliases preserve case.
  // The outer SELECT references n."n_projectId", n."n_createdAt", n."n_updatedAt" with quotes,
  // so the RETURNING aliases must also be quoted to match.
  assert.ok(sql.includes('"projectId" AS "n_projectId"'),
    `SQL must quote n_projectId alias. Got: ${sql.slice(0, 400)}`);
  assert.ok(sql.includes('"createdAt" AS "n_createdAt"'),
    `SQL must quote n_createdAt alias. Got: ${sql.slice(0, 400)}`);
  assert.ok(sql.includes('"updatedAt" AS "n_updatedAt"'),
    `SQL must quote n_updatedAt alias. Got: ${sql.slice(0, 400)}`);
});
