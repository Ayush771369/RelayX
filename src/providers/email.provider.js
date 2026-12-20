import { providerFailure, providerSuccess, providerUnknown } from './provider.contract.js';
import { appendFileSync } from 'node:fs';
import {
  EMAIL_PROVIDER_MOCK,
  EMAIL_PROVIDER_RESEND,
  loadEmailProviderConfig,
} from '../config/email.config.js';

// ---------------------------------------------------------------------------
// Resend client injection point (overridable in tests).
// ---------------------------------------------------------------------------
let createResendClient = (apiKey) => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Resend } = require('resend');
  return new Resend(apiKey);
};

export function setResendClientFactory(factory) {
  createResendClient = factory;
}

let resendClient = null;
let resendApiKeyCache = null;

function getResendClient(apiKey) {
  if (resendClient === null || resendApiKeyCache !== apiKey) {
    resendClient = createResendClient(apiKey);
    resendApiKeyCache = apiKey;
  }
  return resendClient;
}

// ---------------------------------------------------------------------------
// Configuration loading (lazy, so tests can switch providers without restart).
// ---------------------------------------------------------------------------
let emailProviderConfig = null;

function getEmailProviderConfig() {
  if (emailProviderConfig === null) {
    emailProviderConfig = loadEmailProviderConfig();
  }
  return emailProviderConfig;
}

export function validateEmailProviderConfig() {
  return loadEmailProviderConfig();
}

export function resetEmailProviderConfigForTesting() {
  emailProviderConfig = null;
  resendClient = null;
  resendApiKeyCache = null;
}

// ---------------------------------------------------------------------------
// Mock provider state (unchanged behavior).
// ---------------------------------------------------------------------------
const mockRequests = new Map();
const mockOutcomes = new Map();

async function mockSend({ notification, requestIdentity }) {
  const payload = notification.payload;
  if (!payload.to || !payload.subject || !payload.body) {
    return providerFailure(new Error('Invalid email payload'));
  }

  const prior = mockRequests.get(requestIdentity);
  if (prior?.outcome === 'SUCCESS') {
    return providerSuccess({ providerRequestIdentity: requestIdentity, simulatedIdempotentReplay: true });
  }
  const attempts = (prior?.attempts ?? 0) + 1;
  mockRequests.set(requestIdentity, { attempts, outcome: prior?.outcome });

  const delayMs = Number(process.env.MOCK_PROVIDER_DELAY_MS || 100);
  if (delayMs > 0) await new Promise((res) => setTimeout(res, delayMs));

  const simulatedOutcome = process.env.MOCK_PROVIDER_OUTCOME || 'DEFAULT';
  if (simulatedOutcome === 'UNKNOWN') {
    mockOutcomes.set(requestIdentity, 'UNKNOWN');
    mockRequests.set(requestIdentity, { attempts, outcome: 'UNKNOWN' });
    return providerUnknown(new Error('Simulated provider timeout'));
  }

  const failAttempts = Number(process.env.MOCK_PROVIDER_FAIL_ATTEMPTS || 0);
  if (attempts <= failAttempts) {
    mockOutcomes.set(requestIdentity, 'FAILURE');
    return providerFailure(new Error(`Controlled mock provider failure for ${requestIdentity}`));
  }

  mockOutcomes.set(requestIdentity, 'SUCCESS');
  mockRequests.set(requestIdentity, { attempts, outcome: 'SUCCESS' });
  if (process.env.MOCK_PROVIDER_REQUEST_LOG) {
    appendFileSync(
      process.env.MOCK_PROVIDER_REQUEST_LOG,
      JSON.stringify({ requestIdentity, outcome: 'SUCCESS', pid: process.pid, timestamp: new Date().toISOString() }) + '\n'
    );
  }
  console.log(`Mock email sent for notification ${requestIdentity}`);
  return providerSuccess({ providerRequestIdentity: requestIdentity });
}

function mockLookupOutcome({ requestIdentity }) {
  const outcome = mockOutcomes.get(requestIdentity);
  if (outcome === 'SUCCESS') return providerSuccess({ providerRequestIdentity: requestIdentity });
  if (outcome === 'FAILURE') return providerFailure(new Error(`Mock provider failure for ${requestIdentity}`));
  return providerUnknown(new Error(`No mock provider outcome for ${requestIdentity}`));
}

// ---------------------------------------------------------------------------
// Resend provider implementation.
// ---------------------------------------------------------------------------
function isNetworkOrTimeoutError(error) {
  const message = (error && error.message) ? String(error.message) : '';
  const name = (error && error.name) ? String(error.name) : '';
  const code = (error && error.code) ? String(error.code) : '';
  const combined = `${name} ${message} ${code}`.toLowerCase();

  const networkIndicators = [
    'econnrefused', 'econnreset', 'enotfound', 'etimedout',
    'socket hang up', 'network is unreachable',
  ];
  return networkIndicators.some(indicator => combined.includes(indicator));
}

function isDefinitiveResendError(error) {
  // Resend API returns structured errors with a statusCode for definitive rejections.
  // Network/timeout errors are treated as ambiguous (OUTCOME_UNKNOWN), not definitive failure.
  if (!error) return false;
  const statusCode = error.statusCode || error.status;
  if (statusCode && Number(statusCode) >= 400 && Number(statusCode) < 500) {
    return true;
  }
  const message = (error.message || '').toLowerCase();
  const definitiveIndicators = [
    'invalid api key', 'unauthorized', 'forbidden',
    'from email not verified', 'domain not verified',
    'invalid recipient', 'missing required',
  ];
  return definitiveIndicators.some(indicator => message.includes(indicator));
}

function extractResendEmailId(result) {
  if (!result) return undefined;
  if (result.data && result.data.id) return result.data.id;
  if (result.id) return result.id;
  return undefined;
}

async function resendSend({ notification, requestIdentity }) {
  const config = getEmailProviderConfig();

  if (config.provider !== EMAIL_PROVIDER_RESEND) {
    throw new Error('Resend provider invoked but EMAIL_PROVIDER is not "resend"');
  }

  if (!config.resendApiKey) {
    return providerFailure(
      new Error('RESEND_API_KEY is not configured'),
      { provider: 'resend', idempotencyKey: requestIdentity }
    );
  }
  if (!config.resendFromEmail) {
    return providerFailure(
      new Error('RESEND_FROM_EMAIL is not configured'),
      { provider: 'resend', idempotencyKey: requestIdentity }
    );
  }

  const payload = notification.payload || {};
  const client = getResendClient(config.resendApiKey);

  let result;
  try {
    result = await client.emails.send({
      from: config.resendFromEmail,
      to: payload.to,
      subject: payload.subject,
      text: payload.body,
      idempotencyKey: requestIdentity,
    });
  } catch (error) {
    // Do not assume every exception means the email was not sent.
    if (isNetworkOrTimeoutError(error) || !isDefinitiveResendError(error)) {
      return providerUnknown(error, {
        provider: 'resend',
        idempotencyKey: requestIdentity,
      });
    }
    return providerFailure(error, {
      provider: 'resend',
      idempotencyKey: requestIdentity,
    });
  }

  const emailId = extractResendEmailId(result);
  if (emailId) {
    return providerSuccess({
      provider: 'resend',
      emailId,
      idempotencyKey: requestIdentity,
    });
  }
  // Resend returned without an email ID — treat as ambiguous.
  return providerUnknown(new Error('Resend accepted the request but returned no email ID'), {
    provider: 'resend',
    idempotencyKey: requestIdentity,
  });
}

// ---------------------------------------------------------------------------
// Email provider object (contract-compliant).
// ---------------------------------------------------------------------------
export const emailProvider = {
  name: 'mock-email',
  guarantee: 'SIMULATED_ONLY',
  supportsIdempotency: true,
  supportsOutcomeLookup: true,
  async send({ notification, requestIdentity }) {
    let config;
    try {
      config = getEmailProviderConfig();
    } catch (error) {
      const providerName = process.env.EMAIL_PROVIDER === EMAIL_PROVIDER_RESEND
        ? EMAIL_PROVIDER_RESEND
        : 'unknown';
      return providerFailure(error, {
        provider: providerName,
        idempotencyKey: requestIdentity,
      });
    }
    if (config.provider === EMAIL_PROVIDER_RESEND) {
      return resendSend({ notification, requestIdentity });
    }
    return mockSend({ notification, requestIdentity });
  },
  async lookupOutcome({ requestIdentity }) {
    const config = getEmailProviderConfig();
    if (config.provider === EMAIL_PROVIDER_RESEND) {
      // Resend outcome lookup not implemented in this task.
      return providerUnknown(new Error('Outcome lookup not implemented for Resend provider'), {
        provider: 'resend',
        idempotencyKey: requestIdentity,
      });
    }
    return mockLookupOutcome({ requestIdentity });
  },
  getInvocationCount(requestIdentity) {
    return mockRequests.get(requestIdentity)?.attempts ?? 0;
  },
};

export const sendEmail = async (payload) => {
  const result = await emailProvider.send({
    notification: { id: payload.notificationId, payload },
    requestIdentity: payload.notificationId,
  });
  if (result.outcome !== 'DEFINITIVE_SUCCESS') throw new Error(result.error || 'Mock email provider failure');
};
