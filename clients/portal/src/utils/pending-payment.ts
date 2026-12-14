/**
 * The payment a member's change of plan waits on, as the members API answers the change with it.
 * Ghost makes a change of plan wait on its payment, so when the member's bank asks them to
 * authenticate it (3D Secure) the change isn't made unpaid. The member completes the payment here,
 * and Stripe makes the change once it's paid.
 */
export interface PendingPayment {
  /** The payment intent's status, such as `requires_action` or `requires_payment_method`. */
  status: string;
  clientSecret: string;
  /** The site's Stripe publishable key, to confirm the payment with. */
  publicKey: string;
}

interface PaymentIntent {
  status: string;
}

/** The part of Stripe.js used here, which Ghost loads on a site that takes payments. */
interface StripeJs {
  redirectToCheckout(options: { sessionId: string }): Promise<{ error?: { message: string } }>;
  confirmCardPayment(clientSecret: string): Promise<{ paymentIntent?: PaymentIntent }>;
  retrievePaymentIntent(clientSecret: string): Promise<{ paymentIntent?: PaymentIntent }>;
}

declare global {
  interface Window {
    Stripe?: (publicKey: string) => StripeJs;
  }
}

/**
 * How often, and how far apart, a payment Stripe.js reports as unfinished is read again. Stripe.js
 * can read the payment intent right after the member authenticates, before the authorised charge
 * settles it, and report it unfinished although it succeeds a moment later.
 */
export const SETTLE_CHECKS = { attempts: 5, delayMs: 1000 };

const wait = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Has the member complete `payment`, opening their bank's authentication over the page when it
 * asks for it. A payment that was declined isn't retried: the member would need another card.
 * @returns Whether the payment succeeded, which makes the change of plan.
 */
export async function completePayment(payment: PendingPayment): Promise<boolean> {
  if (payment.status !== 'requires_action') {
    return false;
  }
  if (!window.Stripe) {
    throw new Error('Stripe.js is not loaded, so the payment cannot be authenticated');
  }
  const stripe = window.Stripe(payment.publicKey);
  const { paymentIntent } = await stripe.confirmCardPayment(payment.clientSecret);
  if (paymentIntent?.status === 'succeeded') {
    return true;
  }

  for (let attempt = 1; attempt <= SETTLE_CHECKS.attempts; attempt += 1) {
    const { paymentIntent: settling } = await stripe.retrievePaymentIntent(payment.clientSecret);
    if (settling?.status === 'succeeded') {
      return true;
    }
    if (!['processing', 'requires_action'].includes(settling?.status ?? '')) {
      return false;
    }
    if (attempt < SETTLE_CHECKS.attempts) {
      await wait(SETTLE_CHECKS.delayMs);
    }
  }
  return false;
}
