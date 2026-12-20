import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEmailProviderConfig } from '../src/config/email.config.js';

function envSnapshot() {
  return {
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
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

// ==================== TESTS ====================

test('default EMAIL_PROVIDER is mock', async () => {
  const snapshot = envSnapshot();
  try {
    delete process.env.EMAIL_PROVIDER;
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;

    const config = loadEmailProviderConfig();

    assert.equal(config.provider, 'mock');
    assert.equal(config.resendApiKey, undefined);
    assert.equal(config.resendFromEmail, undefined);
  } finally {
    restoreEnv(snapshot);
  }
});

test('explicit mock selection works without Resend credentials', async () => {
  const snapshot = envSnapshot();
  try {
    process.env.EMAIL_PROVIDER = 'mock';
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;

    const config = loadEmailProviderConfig();

    assert.equal(config.provider, 'mock');
    assert.equal(config.resendApiKey, undefined);
    assert.equal(config.resendFromEmail, undefined);
  } finally {
    restoreEnv(snapshot);
  }
});

test('resend selection with valid configuration returns config', async () => {
  const snapshot = envSnapshot();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key_12345';
    process.env.RESEND_FROM_EMAIL = 'notifications@example.com';

    const config = loadEmailProviderConfig();

    assert.equal(config.provider, 'resend');
    assert.equal(config.resendApiKey, 're_test_key_12345');
    assert.equal(config.resendFromEmail, 'notifications@example.com');
  } finally {
    restoreEnv(snapshot);
  }
});

test('resend selection with missing API key throws clear error', async () => {
  const snapshot = envSnapshot();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    delete process.env.RESEND_API_KEY;
    process.env.RESEND_FROM_EMAIL = 'notifications@example.com';

    assert.throws(
      () => loadEmailProviderConfig(),
      (err) => {
        assert.equal(err.status, 500);
        assert.equal(err.code, 'EMAIL_PROVIDER_CONFIG_ERROR');
        assert.ok(err.message.includes('RESEND_API_KEY'));
        return true;
      },
      'Should throw AppError about missing RESEND_API_KEY'
    );
  } finally {
    restoreEnv(snapshot);
  }
});

test('resend selection with missing sender email throws clear error', async () => {
  const snapshot = envSnapshot();
  try {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_test_key_12345';
    delete process.env.RESEND_FROM_EMAIL;

    assert.throws(
      () => loadEmailProviderConfig(),
      (err) => {
        assert.equal(err.status, 500);
        assert.equal(err.code, 'EMAIL_PROVIDER_CONFIG_ERROR');
        assert.ok(err.message.includes('RESEND_FROM_EMAIL'));
        return true;
      },
      'Should throw AppError about missing RESEND_FROM_EMAIL'
    );
  } finally {
    restoreEnv(snapshot);
  }
});

test('unsupported EMAIL_PROVIDER value throws clear error', async () => {
  const snapshot = envSnapshot();
  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
    process.env.EMAIL_PROVIDER = 'sendgrid';

    assert.throws(
      () => loadEmailProviderConfig(),
      (err) => {
        assert.equal(err.status, 500);
        assert.equal(err.code, 'EMAIL_PROVIDER_CONFIG_ERROR');
        assert.ok(err.message.includes('Unsupported EMAIL_PROVIDER'));
        assert.ok(err.message.includes('sendgrid'));
        assert.ok(err.message.includes('mock'));
        assert.ok(err.message.includes('resend'));
        return true;
      },
      'Should throw AppError about unsupported provider'
    );
  } finally {
    restoreEnv(snapshot);
  }
});
