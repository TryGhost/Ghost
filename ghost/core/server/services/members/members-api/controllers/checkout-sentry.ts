import { checkoutSessionRefusalOf } from '../../../stripe/tracking';

interface StripeError {
  type: string;
  code?: string | null;
  param?: string | null;
}

interface Sentry {
  captureException(err: unknown, context: { fingerprint: string[] }): unknown;
}

export function reportUnexpectedFailure(sentry: Sentry, err: StripeError): void {
  if (checkoutSessionRefusalOf(err) === undefined) {
    sentry.captureException(err, {
      fingerprint: ['stripe_checkout', err.type, err.code ?? '', err.param ?? ''],
    });
  }
}
