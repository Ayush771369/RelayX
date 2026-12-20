import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emailProvider,
  resetEmailProviderConfigForTesting,
  setResendClientFactory,
} from '../src/providers/email.provider.js';
import { ProviderOutcomeType } from '../src/providers/provider.contract.js';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------
const baseNotification = {
  id: 'notif-1',
  projectId: 'proj-1',
  type: 'EMAIL',
  status: 'PENDING',
  payload: {
    to: 'user@example.com',
    subject: 'Hello',
    body: 'Welcome to NotifyX!',
  },
};

function envSnapshot() {
  return {
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    MOCK_PROVIDER_OUTCOME: process.env.MOCK_PROVIDER_OUTCOME,
  };
}

function restoreEnv(snapshot) {
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

// Reset the provider's internal config cache between tests so the lazy loader
// re-reads env on the next call.
function resetConfigCache() {
  resetEmailProviderConfigForTesting();
}

// ---------------------------------------------------------------------------
// Mock Resend SDK factory
// ---------------------------------------------------------------------------
function createMockResendClient(sendResult, sendError) {
  let lastCall = null;
  const client = {
    emails: {
      send: async (params) => {
        lastCall = params;
        if (sendError) throw sendError;
        return sendResult;
      },
    },
  };
  return { client, getLastCall: () => lastCall };
}

function setMockResend(sendResult, sendError) {
  const { client, getLastCall } = createMockResendClient(sendResult, sendError);
  setResendClientFactory(() => client);
  return getLastCall;
}

function restoreResendFactory() {
  setResendClientFactory((apiKey) => {
    const { Resend } = require('resend');
    return new Resend(apiKey);
  });
}

// ==================== TESTS ====================

test('mock mode remains functional', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'mock';
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
    delete process.env.MOCK_PROVIDER_OUTCOME;

    const result = await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'req-mock-1',
    });

    assert.equal(result.outcome, ProviderOutcomeType.DEFINITIVE_SUCCESS);
    assert.ok(result.details.providerRequestIdentity);
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});

test('successful Resend response returns DEFINITIVE_SUCCESS with email ID', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'notifications@example.com';

    const getLastCall = setMockResend(
      { data: { id: 'resend_email_123' } },
      null
    );

    const result = await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'req-resend-success',
    });

    assert.equal(result.outcome, ProviderOutcomeType.DEFINITIVE_SUCCESS);
    assert.equal(result.details.emailId, 'resend_email_123');
    assert.equal(result.details.provider, 'resend');
    assert.equal(result.details.idempotencyKey, 'req-resend-success');
    assert.ok(!result.error);
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});

test('definitive Resend rejection returns DEFINITIVE_FAILURE', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'notifications@example.com';

    const rejectionError = new Error('From email not verified');
    rejectionError.statusCode = 400;
    rejectionError.name = 'ResendError';

    setMockResend(null, rejectionError);

    const result = await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'req-resend-reject',
    });

    assert.equal(result.outcome, ProviderOutcomeType.DEFINITIVE_FAILURE);
    assert.ok(result.error);
    assert.equal(result.error, 'From email not verified');
    assert.equal(result.details.provider, 'resend');
    assert.equal(result.details.idempotencyKey, 'req-resend-reject');
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});

test('ambiguous timeout/network error returns OUTCOME_UNKNOWN', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'notifications@example.com';

    const networkError = new Error('connect ECONNREFUSED 127.0.0.1:443');
    networkError.code = 'ECONNREFUSED';
    networkError.name = 'FetchError';

    setMockResend(null, networkError);

    const result = await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'req-resend-network',
    });

    assert.equal(result.outcome, ProviderOutcomeType.OUTCOME_UNKNOWN);
    assert.ok(result.error);
    assert.equal(result.details.provider, 'resend');
    assert.equal(result.details.idempotencyKey, 'req-resend-network');
    assert.ok(!result.details.emailId);
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});

test('idempotency key propagation to Resend', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.RESEND_FROM_EMAIL = 'notifications@example.com';

    const getLastCall = setMockResend(
      { data: { id: 'resend_email_idem' } },
      null
    );

    await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'idempotency-key-abc-123',
    });

    const lastCall = getLastCall();
    assert.equal(lastCall.idempotencyKey, 'idempotency-key-abc-123');
    assert.equal(lastCall.from, 'notifications@example.com');
    assert.equal(lastCall.to, 'user@example.com');
    assert.equal(lastCall.subject, 'Hello');
    assert.equal(lastCall.text, 'Welcome to NotifyX!');
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});

test('no silent fallback from Resend to mock', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    // No RESEND_API_KEY or RESEND_FROM_EMAIL set.

    const result = await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'req-resend-no-config',
    });

    assert.equal(result.outcome, ProviderOutcomeType.DEFINITIVE_FAILURE);
    assert.ok(result.error);
    assert.ok(
      result.error.includes('RESEND_API_KEY') || result.error.includes('RESEND_FROM_EMAIL')
    );
    assert.equal(result.details.provider, 'resend');
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});

test('missing RESEND_API_KEY returns DEFINITIVE_FAILURE', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_FROM_EMAIL = 'notifications@example.com';
    delete process.env.RESEND_API_KEY;

    const result = await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'req-no-api-key',
    });

    assert.equal(result.outcome, ProviderOutcomeType.DEFINITIVE_FAILURE);
    assert.ok(result.error);
    assert.ok(result.error.includes('RESEND_API_KEY'));
    assert.equal(result.details.provider, 'resend');
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});

test('missing RESEND_FROM_EMAIL returns DEFINITIVE_FAILURE', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key';
    delete process.env.RESEND_FROM_EMAIL;

    const result = await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'req-no-from-email',
    });

    assert.equal(result.outcome, ProviderOutcomeType.DEFINITIVE_FAILURE);
    assert.ok(result.error);
    assert.ok(result.error.includes('RESEND_FROM_EMAIL'));
    assert.equal(result.details.provider, 'resend');
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});

test('unsupported EMAIL_PROVIDER returns DEFINITIVE_FAILURE', async () => {
  const snapshot = envSnapshot();
  resetConfigCache();
  try {
    process.env.EMAIL_PROVIDER = 'sendgrid';
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;

    const result = await emailProvider.send({
      notification: baseNotification,
      requestIdentity: 'req-unsupported',
    });

    assert.equal(result.outcome, ProviderOutcomeType.DEFINITIVE_FAILURE);
    assert.ok(result.error);
    assert.equal(result.details.provider, 'unknown');
  } finally {
    restoreEnv(snapshot);
    resetConfigCache();
    restoreResendFactory();
  }
});
