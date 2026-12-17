import { providerFailure, providerSuccess } from './provider.contract.js';

export const smsProvider = {
    name: 'placeholder-sms',
    guarantee: 'NO_REAL_PROVIDER',
    supportsIdempotency: false,
    supportsOutcomeLookup: false,
    async send({ notification }) {
        const {phoneNumber, message} = notification.payload;
        if (!phoneNumber || !message) return providerFailure(new Error('Invalid SMS payload'));
        await new Promise(resolve => setTimeout(resolve, 1000));
        console.log(`SMS placeholder processed for ${phoneNumber}`);
        return providerSuccess();
    }
};

export const sendSMS = async (payload) => {
    const result = await smsProvider.send({ notification: { payload }, requestIdentity: payload.notificationId });
    if (result.outcome !== 'DEFINITIVE_SUCCESS') throw new Error(result.error || 'SMS provider failure');
};
