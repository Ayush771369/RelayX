import { emailProvider } from '../providers/email.provider.js';
import { smsProvider } from '../providers/sms.provider.js';
import { pushProvider } from '../providers/push.provider.js';
import { webhookProvider } from '../providers/webhook.provider.js';
import { ProviderOutcomeType } from '../providers/provider.contract.js';

const providers = {
    EMAIL: emailProvider,
    SMS: smsProvider,
    PUSH: pushProvider,
    WEBHOOK: webhookProvider
};

const getProvider = (type, providerRegistry = providers) => {
    const provider = providerRegistry[type];
    if (!provider) throw new Error(`Unsupported notification type: ${type}`);
    return provider;
};

const sendNotification = async (notification, requestIdentity = notification.id, providerRegistry = providers) => {
    const provider = getProvider(notification.type, providerRegistry);
    let result = await provider.send({ notification, requestIdentity });

    if (result.outcome === ProviderOutcomeType.OUTCOME_UNKNOWN &&
        provider.supportsOutcomeLookup &&
        typeof provider.lookupOutcome === 'function') {
        result = await provider.lookupOutcome({ notification, requestIdentity });
    }

    if (result.outcome === ProviderOutcomeType.OUTCOME_UNKNOWN &&
        provider.supportsIdempotency &&
        typeof provider.send === 'function') {
        result = await provider.send({ notification, requestIdentity });
    }

    return { provider, ...result };
};

export { getProvider, sendNotification };