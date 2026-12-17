const emailAttempts = new Map();

const sendEmail = async (payload) => {
    const {to, subject, body, notificationId} = payload;
    if(!to || !subject || !body) {
        throw new Error('Invalid email payload');
    }

    const key = notificationId ?? `${to}:${subject}`;
    const attempt = (emailAttempts.get(key) ?? 0) + 1;
    emailAttempts.set(key, attempt);

    const delayMs = Number(process.env.MOCK_PROVIDER_DELAY_MS || 100);
    if (delayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
    }

    const failAttempts = Number(process.env.MOCK_PROVIDER_FAIL_ATTEMPTS || 0);
    if (attempt <= failAttempts) {
        throw new Error(`Controlled mock provider failure for ${key}`);
    }

    console.log(`Mock email sent for notification ${key}`);
};

const getEmailAttemptCount = (notificationId) => emailAttempts.get(notificationId) ?? 0;

export {
    sendEmail,
    getEmailAttemptCount,
}