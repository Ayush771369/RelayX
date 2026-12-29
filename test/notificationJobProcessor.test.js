import test from 'node:test';
import assert from 'node:assert/strict';
import { createNotificationJobProcessor } from '../src/workers/notificationJobProcessor.js';
import { ProviderOutcomeType } from '../src/providers/provider.contract.js';
import { persistTerminalNotificationState } from '../src/workers/terminalNotificationState.js';

const NotificationStatus = {
    PENDING: 'PENDING',
    PROCESSING: 'PROCESSING',
    SENT: 'SENT',
    FAILED: 'FAILED',
    DELIVERY_UNKNOWN: 'DELIVERY_UNKNOWN'
};
const ProviderOutcome = {
    PENDING: 'PENDING',
    DEFINITIVE_SUCCESS: 'DEFINITIVE_SUCCESS',
    DEFINITIVE_FAILURE: 'DEFINITIVE_FAILURE',
    OUTCOME_UNKNOWN: 'OUTCOME_UNKNOWN'
};

test('known provider success retries persistence without provider resend', async () => {
    let providerCalls = 0;
    let sentFailures = 1;
    const notification = {
        id: 'known-success',
        status: NotificationStatus.PENDING,
        provider_request_key: null,
        provider_outcome: ProviderOutcome.PENDING,
        processing_started_at: null,
        createdAt: new Date('2026-01-01T00:00:00Z')
    };
    const prisma = {
        notification: {
            findUnique: async () => notification,
            updateMany: async () => { notification.status = NotificationStatus.PROCESSING; return { count: 1 }; },
            update: async ({ data }) => {
                if (data.provider_outcome) notification.provider_outcome = data.provider_outcome;
                if (data.status === NotificationStatus.SENT && sentFailures > 0) {
                    sentFailures--;
                    throw new Error('transient SENT persistence failure');
                }
                if (data.status) notification.status = data.status;
            }
        }
    };
    const processor = createNotificationJobProcessor({
        prisma,
        NotificationStatus,
        ProviderOutcome,
        sendNotification: async () => {
            providerCalls++;
            return { outcome: ProviderOutcomeType.DEFINITIVE_SUCCESS };
        }
    });
    const job = { data: { entity_id: notification.id }, async updateData(data) { this.data = data; } };

    await assert.rejects(processor(job), /SENT_PERSISTENCE_PENDING/);
    await processor(job);

    assert.equal(providerCalls, 1);
    assert.equal(notification.status, NotificationStatus.SENT);
});

test('unknown outcome persists unknown and does not resend', async () => {
    let providerCalls = 0;
    const notification = {
        id: 'unknown',
        status: NotificationStatus.PENDING,
        provider_request_key: null,
        provider_outcome: ProviderOutcome.PENDING,
        processing_started_at: null,
        createdAt: new Date('2026-01-01T00:00:00Z')
    };
    const prisma = {
        notification: {
            findUnique: async () => notification,
            updateMany: async () => { notification.status = NotificationStatus.PROCESSING; return { count: 1 }; },
            update: async ({ data }) => { if (data.status) notification.status = data.status; }
        }
    };
    const processor = createNotificationJobProcessor({
        prisma,
        NotificationStatus,
        ProviderOutcome,
        sendNotification: async () => {
            providerCalls++;
            return { outcome: ProviderOutcomeType.OUTCOME_UNKNOWN };
        }
    });
    const job = { data: { entity_id: notification.id }, async updateData(data) { this.data = data; } };

    await processor(job);
    assert.equal(providerCalls, 1);
    assert.equal(notification.status, NotificationStatus.DELIVERY_UNKNOWN);
});

test('permanent SENT persistence failure never invokes provider again', async () => {
    let providerCalls = 0;
    const notification = {
        id: 'permanent-persistence',
        status: NotificationStatus.PENDING,
        provider_request_key: null,
        provider_outcome: ProviderOutcome.PENDING,
        processing_started_at: null,
        createdAt: new Date('2026-01-01T00:00:00Z')
    };
    const prisma = {
        notification: {
            findUnique: async () => notification,
            updateMany: async () => { notification.status = NotificationStatus.PROCESSING; return { count: 1 }; },
            update: async ({ data }) => {
                if (data.provider_outcome) notification.provider_outcome = data.provider_outcome;
                if (data.status === NotificationStatus.SENT) throw new Error('permanent SENT failure');
            }
        }
    };
    const processor = createNotificationJobProcessor({
        prisma,
        NotificationStatus,
        ProviderOutcome,
        sendNotification: async () => {
            providerCalls++;
            return { outcome: ProviderOutcomeType.DEFINITIVE_SUCCESS };
        }
    });
    const job = { data: { entity_id: notification.id }, async updateData(data) { this.data = data; } };

    await assert.rejects(processor(job), /SENT_PERSISTENCE_PENDING/);
    await assert.rejects(processor(job), /permanent SENT failure/);
    assert.equal(providerCalls, 1);
    assert.notEqual(notification.status, NotificationStatus.FAILED);
});

test('definitive provider failure remains a provider failure for retry policy', async () => {
    const notification = {
        id: 'definitive-failure',
        status: NotificationStatus.PENDING,
        provider_request_key: null,
        provider_outcome: ProviderOutcome.PENDING,
        processing_started_at: null,
        createdAt: new Date('2026-01-01T00:00:00Z')
    };
    const prisma = {
        notification: {
            findUnique: async () => notification,
            updateMany: async () => { notification.status = NotificationStatus.PROCESSING; return { count: 1 }; },
            update: async () => {}
        }
    };
    const processor = createNotificationJobProcessor({
        prisma,
        NotificationStatus,
        ProviderOutcome,
        sendNotification: async () => ({
            outcome: ProviderOutcomeType.DEFINITIVE_FAILURE,
            error: 'provider rejected notification'
        })
    });
    const job = { data: { entity_id: notification.id }, async updateData(data) { this.data = data; } };

    await assert.rejects(processor(job), /provider rejected notification/);
});

test('crash recovery with durable provider success skips provider and persists SENT', async () => {
    let providerCalls = 0;
    const notification = {
        id: 'crash-success',
        status: NotificationStatus.PROCESSING,
        provider_request_key: 'crash-success',
        provider_outcome: ProviderOutcome.DEFINITIVE_SUCCESS,
        processing_started_at: null,
        createdAt: new Date('2026-01-01T00:00:00Z')
    };
    const prisma = {
        notification: {
            findUnique: async () => notification,
            update: async ({ data }) => { if (data.status) notification.status = data.status; }
        }
    };
    const processor = createNotificationJobProcessor({
        prisma,
        NotificationStatus,
        ProviderOutcome,
        sendNotification: async () => { providerCalls++; return { outcome: ProviderOutcomeType.DEFINITIVE_SUCCESS }; }
    });
    const job = { data: { entity_id: notification.id }, async updateData(data) { this.data = data; } };

    await processor(job);
    assert.equal(providerCalls, 0);
    assert.equal(notification.status, NotificationStatus.SENT);
});

test('provider success with permanent SENT persistence failure remains known success', async () => {
    const notification = { provider_request_key: 'provider-request-stable' };
    const prisma = {
        notification: {
            update: async ({ data }) => Object.assign(notification, data)
        }
    };

    await persistTerminalNotificationState({
        prisma,
        notificationId: 'provider-success-permanent',
        status: NotificationStatus.DELIVERY_UNKNOWN,
        providerOutcome: ProviderOutcome.DEFINITIVE_SUCCESS,
        error: new Error('SENT persistence unavailable')
    });

    assert.equal(notification.status, NotificationStatus.DELIVERY_UNKNOWN);
    assert.equal(notification.provider_outcome, ProviderOutcome.DEFINITIVE_SUCCESS);
    assert.equal(notification.provider_request_key, 'provider-request-stable');
});

test('provider success with transient SENT persistence failure can persist SENT', async () => {
    let providerCalls = 0;
    let sentFailures = 1;
    const notification = {
        id: 'known-success-transient',
        status: NotificationStatus.PENDING,
        provider_request_key: null,
        provider_outcome: ProviderOutcome.PENDING,
        processing_started_at: null,
        createdAt: new Date('2026-01-01T00:00:00Z')
    };
    const prisma = {
        notification: {
            findUnique: async () => notification,
            updateMany: async () => { notification.status = NotificationStatus.PROCESSING; return { count: 1 }; },
            update: async ({ data }) => {
                if (data.provider_outcome) notification.provider_outcome = data.provider_outcome;
                if (data.status === NotificationStatus.SENT && sentFailures > 0) {
                    sentFailures--;
                    throw new Error('transient SENT persistence failure');
                }
                if (data.status) notification.status = data.status;
            }
        }
    };
    const processor = createNotificationJobProcessor({
        prisma,
        NotificationStatus,
        ProviderOutcome,
        sendNotification: async () => {
            providerCalls++;
            return { outcome: ProviderOutcomeType.DEFINITIVE_SUCCESS };
        }
    });
    const job = { data: { entity_id: notification.id }, async updateData(data) { this.data = data; } };

    await assert.rejects(processor(job), /SENT_PERSISTENCE_PENDING/);
    await processor(job);

    assert.equal(providerCalls, 1);
    assert.equal(notification.status, NotificationStatus.SENT);
});

test('genuine provider outcome unknown remains unknown', async () => {
    const notification = { provider_request_key: 'unknown-request' };
    const prisma = {
        notification: {
            update: async ({ data }) => Object.assign(notification, data)
        }
    };

    await persistTerminalNotificationState({
        prisma,
        notificationId: 'unknown-provider',
        status: NotificationStatus.DELIVERY_UNKNOWN,
        providerOutcome: ProviderOutcome.OUTCOME_UNKNOWN,
        error: new Error('provider outcome could not be determined')
    });

    assert.equal(notification.status, NotificationStatus.DELIVERY_UNKNOWN);
    assert.equal(notification.provider_outcome, ProviderOutcome.OUTCOME_UNKNOWN);
    assert.equal(notification.provider_request_key, 'unknown-request');
});

test('exhausted definitive provider failure retains FAILED semantics', async () => {
    const notification = { provider_request_key: 'failed-request' };
    const prisma = {
        notification: {
            update: async ({ data }) => Object.assign(notification, data)
        }
    };

    await persistTerminalNotificationState({
        prisma,
        notificationId: 'definitive-failure',
        status: NotificationStatus.FAILED,
        providerOutcome: ProviderOutcome.DEFINITIVE_FAILURE,
        error: new Error('provider exhausted retries')
    });

    assert.equal(notification.status, NotificationStatus.FAILED);
    assert.equal(notification.provider_outcome, ProviderOutcome.DEFINITIVE_FAILURE);
    assert.equal(notification.provider_request_key, 'failed-request');
});
