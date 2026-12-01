import type { Owner } from '../../../../lib/tracing/outcome';
import { classifyFailure } from '../../../stripe/failures';

const REPORTED: Record<Owner, boolean> = {
  ghost: true,
  dependency: true,
  site: false,
  buyer: false,
};

interface StripeError {
  type: string;
  code?: string | null;
  param?: string | null;
}

interface Sentry {
  captureException(err: unknown, context: { fingerprint: string[] }): unknown;
}

export function reportUnexpectedFailure(sentry: Sentry, err: StripeError): void {
  if (REPORTED[classifyFailure(err).owner]) {
    sentry.captureException(err, {
      fingerprint: ['stripe_checkout', err.type, err.code ?? '', err.param ?? ''],
    });
  }
}
