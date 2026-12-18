import test from 'node:test';
import assert from 'node:assert/strict';
import { emailProvider } from '../src/providers/email.provider.js';
import { sendNotification } from '../src/services/notificationSender.service.js';
import { ProviderOutcomeType } from '../src/providers/provider.contract.js';

test('mock email stable request identity is deduplicated after success', async () => {
    const notification = {
        id: 'provider-contract-success-test',
        type: 'EMAIL',
        payload: { to: 'test@example.invalid', subject: 'test', body: 'test' }
    };
    process.env.MOCK_PROVIDER_FAIL_ATTEMPTS = '0';
    process.env.MOCK_PROVIDER_OUTCOME = 'DEFAULT';

    const first = await sendNotification(notification, notification.id);
    const second = await sendNotification(notification, notification.id);

    assert.equal(first.outcome, ProviderOutcomeType.DEFINITIVE_SUCCESS);
    assert.equal(second.outcome, ProviderOutcomeType.DEFINITIVE_SUCCESS);
    assert.equal(emailProvider.getInvocationCount(notification.id), 1);
});

test('unknown outcome without provider capabilities is not replayed', async () => {
    let calls = 0;
    const provider = {
        supportsIdempotency: false,
        supportsOutcomeLookup: false,
        async send() {
            calls++;
            return { outcome: ProviderOutcomeType.OUTCOME_UNKNOWN, error: 'unknown' };
        }
    };

    const result = await sendNotification(
        { id: 'unknown-test', type: 'TEST', payload: {} },
        'unknown-test',
        { TEST: provider }
    );

    assert.equal(result.outcome, ProviderOutcomeType.OUTCOME_UNKNOWN);
    assert.equal(calls, 1);
});

test('provider contract exposes capabilities explicitly', () => {
    assert.equal(emailProvider.guarantee, 'SIMULATED_ONLY');
    assert.equal(typeof emailProvider.supportsIdempotency, 'boolean');
    assert.equal(typeof emailProvider.supportsOutcomeLookup, 'boolean');
});
