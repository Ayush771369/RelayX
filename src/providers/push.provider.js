import { providerFailure, providerSuccess } from './provider.contract.js';

export const pushProvider = {
    name: 'placeholder-push',
    guarantee: 'NO_REAL_PROVIDER',
    supportsIdempotency: false,
    supportsOutcomeLookup: false,
    async send({ notification }) {
        const {devicetoken, title, message} = notification.payload;
        if (!devicetoken || !title || !message) return providerFailure(new Error('Invalid push payload'));
        await new Promise(resolve => setTimeout(resolve, 1000));
        console.log(`Push placeholder processed for device ${devicetoken}`);
        return providerSuccess();
    }
};

export const sendPush = async (payload) => {
    const result = await pushProvider.send({ notification: { payload }, requestIdentity: payload.notificationId });
    if (result.outcome !== 'DEFINITIVE_SUCCESS') throw new Error(result.error || 'Push provider failure');
};
