import { providerFailure, providerSuccess, providerUnknown } from './provider.contract.js';

const mockRequests = new Map();
const mockOutcomes = new Map();

export const emailProvider = {
    name: 'mock-email',
    guarantee: 'SIMULATED_ONLY',
    supportsIdempotency: true,
    supportsOutcomeLookup: true,
    async send({ notification, requestIdentity }) {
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
