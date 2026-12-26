import errors from '@tryghost/errors';
import type { EmailProviderName } from './provider';

/**
 * `transient`: the provider accepted nothing, and the same request may succeed later.
 * `permanent`: the provider accepted nothing, and the same request will fail again.
 * `outcome-unknown`: the provider may have accepted it, such as after a timeout.
 */
export type EmailProviderFailure = 'transient' | 'permanent' | 'outcome-unknown';

/**
 * Why a provider didn't accept a send. Callers branch on `failure`, never on which provider
 * failed. It never carries the request payload, which holds member data.
 */
export class EmailProviderError extends errors.EmailError {
  readonly provider: EmailProviderName;
  readonly failure: EmailProviderFailure;
  /** The provider's own code for the failure, if it gave one */
  readonly providerCode: string | null;

  constructor({
    provider,
    failure,
    message,
    statusCode,
    providerCode,
    context,
    help,
    err,
  }: {
    provider: EmailProviderName;
    failure: EmailProviderFailure;
    message: string;
    statusCode: number | null;
    providerCode: string | null;
    context?: string;
    help?: string;
    err?: Error;
  }) {
    super({
      message,
      statusCode: statusCode ?? undefined,
      context,
      help,
      err,
      code: 'BULK_EMAIL_SEND_FAILED',
    });
    this.provider = provider;
    this.failure = failure;
    this.providerCode = providerCode;
  }
}
