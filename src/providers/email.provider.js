import { providerFailure, providerSuccess, providerUnknown } from './provider.contract.js';
import { appendFileSync } from 'node:fs';
import { loadEmailProviderConfig } from '../config/email.config.js';

// Validate email provider configuration at startup. When EMAIL_PROVIDER is set
// to "resend", required credentials must be present or the module fails to load
// with a clear configuration error. Mock mode requires no Resend credentials.
const emailProviderConfig = loadEmailProviderConfig();

const mockRequests = new Map();
const mockOutcomes = new Map();

export const emailProvider = {
    name: 'mock-email',
    guarantee: 'SIMULATED_ONLY',
    supportsIdempotency: true,
    supportsOutcomeLookup: true,
    async send({ notification, requestIdentity }) {
        if (process.env.MOCK_PROVIDER_URL) {
            const response = await fetch(process.env.MOCK_PROVIDER_URL, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ requestIdentity, notification })
            });
            if (!response.ok) {
                return providerFailure(new Error(`Independent mock provider HTTP ${response.status}`));
            }
            const result = await response.json();
            if (result.outcome === 'DEFINITIVE_SUCCESS') {
                return providerSuccess({ providerRequestIdentity: requestIdentity, independentMock: true });
            }
            if (result.outcome === 'OUTCOME_UNKNOWN') {
                return providerUnknown(new Error(result.error || 'Independent mock provider unknown outcome'));
            }
            return providerFailure(new Error(result.error || 'Independent mock provider failure'));
        }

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
        if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs));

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
    },
    async lookupOutcome({ requestIdentity }) {
        const outcome = mockOutcomes.get(requestIdentity);
        if (outcome === 'SUCCESS') return providerSuccess({ providerRequestIdentity: requestIdentity });
        if (outcome === 'FAILURE') return providerFailure(new Error(`Mock provider failure for ${requestIdentity}`));
        return providerUnknown(new Error(`No mock provider outcome for ${requestIdentity}`));
    },
    getInvocationCount(requestIdentity) {
        return mockRequests.get(requestIdentity)?.attempts ?? 0;
    }
};

export const sendEmail = async (payload) => {
    const result = await emailProvider.send({
        notification: { id: payload.notificationId, payload },
        requestIdentity: payload.notificationId
    });
    if (result.outcome !== 'DEFINITIVE_SUCCESS') throw new Error(result.error || 'Mock email provider failure');
};
