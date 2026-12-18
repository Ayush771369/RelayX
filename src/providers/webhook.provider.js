import { providerFailure, providerSuccess } from './provider.contract.js';

export const webhookProvider = {
    name: 'placeholder-webhook',
    guarantee: 'NO_REAL_PROVIDER',
    supportsIdempotency: false,
    supportsOutcomeLookup: false,
    async send({ notification }) {
        const {url, event, data} = notification.payload;
        if (!url || !event || !data) return providerFailure(new Error('Invalid webhook payload'));
        await new Promise(resolve => setTimeout(resolve, 1000));
        console.log(`Webhook placeholder processed for ${url}`);
        return providerSuccess();
    }
};

export const sendWebhook = async (payload) => {
    const result = await webhookProvider.send({ notification: { payload }, requestIdentity: payload.notificationId });
    if (result.outcome !== 'DEFINITIVE_SUCCESS') throw new Error(result.error || 'Webhook provider failure');
};
