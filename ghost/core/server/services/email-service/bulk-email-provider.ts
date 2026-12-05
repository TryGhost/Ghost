import errors from '@tryghost/errors';
import { z } from 'zod';
// @ts-expect-error This module lacks type definitions.
import MailgunEmailProvider from './mailgun-email-provider';
import { ResendEmailProvider, type BulkEmailProvider } from './resend-email-provider';
import { ResendConfig } from '../../lib/resend/resend-schemas';

type Config = {
  get: (key: string) => unknown;
};

/**
 * Bulk email providers Ghost can send newsletters through, chosen with
 * `bulkEmail.provider` in config. Mailgun is the default.
 */
export const BulkEmailProviderName = z.enum(['mailgun', 'resend']);
export type BulkEmailProviderName = z.infer<typeof BulkEmailProviderName>;

export function getBulkEmailProviderName(config: Config): BulkEmailProviderName {
  const provider = config.get('bulkEmail:provider');
  if (provider === undefined || provider === null || provider === '') {
    return 'mailgun';
  }
  const parsed = BulkEmailProviderName.safeParse(provider);
  if (!parsed.success) {
    throw new errors.IncorrectUsageError({
      message: `Unknown bulkEmail.provider "${String(provider)}"`,
      help: `Supported providers: ${BulkEmailProviderName.options.join(', ')}`,
    });
  }
  return parsed.data;
}

/**
 * Whether newsletters can be sent: Mailgun or Resend set up in config. The Mailgun settings
 * set in Admin are checked separately, as before.
 */
export function isBulkEmailConfiguredInConfig(config: Config): boolean {
  if (getBulkEmailProviderName(config) === 'resend') {
    const resend = ResendConfig.safeParse(config.get('bulkEmail:resend') ?? {});
    return resend.success && !!resend.data.apiKey;
  }
  const bulkEmail = config.get('bulkEmail');
  return (
    typeof bulkEmail === 'object' &&
    bulkEmail !== null &&
    !!('mailgun' in bulkEmail && bulkEmail.mailgun)
  );
}

export function createBulkEmailProvider({
  config,
  mailgunClient,
}: {
  config: Config;
  mailgunClient: unknown;
}): BulkEmailProvider {
  if (getBulkEmailProviderName(config) === 'resend') {
    return new ResendEmailProvider({ config });
  }
  return new MailgunEmailProvider({ mailgunClient, config });
}
