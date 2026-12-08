import { clearURLParams } from '../utils/notifications';
import { journey } from './index';
import { RETURN_PARAM, returning } from './recorder';

export function signUpJourney(plan: unknown, signedIn: boolean) {
  if (typeof plan === 'string' && plan.toLowerCase() === 'free') {
    return 'sign_up_free';
  }
  return signedIn ? 'upgrade' : 'sign_up_paid';
}

export function readerSees({
  page,
  signedIn,
  paid,
}: {
  page: string | null;
  signedIn: boolean;
  paid: boolean;
}) {
  if (page === 'signin' && !signedIn) {
    journey.start('sign_in');
  } else if (page === 'signup' && !signedIn) {
    journey.start('sign_up_free', { couldBe: ['sign_up_paid'] });
  } else if (page === 'offer') {
    journey.start(signedIn ? 'upgrade' : 'sign_up_paid');
  } else if (page === 'accountPlan' && signedIn) {
    journey.start(paid ? 'change_tier' : 'upgrade');
  } else if (page !== 'magiclink' && page !== 'loading') {
    journey.leave();
  }
}

function resultOf(params: URLSearchParams) {
  const stripe = params.get('stripe');
  const success = params.get('success');
  if (stripe === 'cancel') {
    return 'abandoned';
  }
  if (stripe === 'success' || success === 'true') {
    return 'success';
  }
  return success === 'false' ? 'failure' : undefined;
}

export function readerReturned() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has(RETURN_PARAM)) {
    return;
  }
  const back = returning(params.get(RETURN_PARAM));
  const result = resultOf(params);
  clearURLParams([RETURN_PARAM]);
  if (!back || !result) {
    return;
  }
  journey.resume(back);
  if (result === 'failure') {
    journey.fail(back.name, { code: params.get('errorCode') });
  } else {
    journey.end(back.name, { result });
  }
}
