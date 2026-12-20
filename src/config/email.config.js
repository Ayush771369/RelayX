import { AppError } from '../utils/appError.js';

export const EMAIL_PROVIDER_MOCK = 'mock';
export const EMAIL_PROVIDER_RESEND = 'resend';
export const SUPPORTED_EMAIL_PROVIDERS = [EMAIL_PROVIDER_MOCK, EMAIL_PROVIDER_RESEND];

export function loadEmailProviderConfig() {
  const provider = process.env.EMAIL_PROVIDER || EMAIL_PROVIDER_MOCK;

  if (!SUPPORTED_EMAIL_PROVIDERS.includes(provider)) {
    throw new AppError(
      `Unsupported EMAIL_PROVIDER '${provider}'. Supported values: ${SUPPORTED_EMAIL_PROVIDERS.join(', ')}`,
      500,
      'EMAIL_PROVIDER_CONFIG_ERROR'
    );
  }

  const config = {
    provider,
    resendApiKey: process.env.RESEND_API_KEY,
    resendFromEmail: process.env.RESEND_FROM_EMAIL,
  };

  if (provider === EMAIL_PROVIDER_RESEND) {
    if (!config.resendApiKey) {
      throw new AppError(
        'RESEND_API_KEY is required when EMAIL_PROVIDER is set to "resend"',
        500,
        'EMAIL_PROVIDER_CONFIG_ERROR'
      );
    }
    if (!config.resendFromEmail) {
      throw new AppError(
        'RESEND_FROM_EMAIL is required when EMAIL_PROVIDER is set to "resend"',
        500,
        'EMAIL_PROVIDER_CONFIG_ERROR'
      );
    }
  }

  return config;
}
