import { vi } from 'vitest';
import { completePayment, SETTLE_CHECKS } from '../../src/utils/pending-payment';

const payment = {
  status: 'requires_action',
  clientSecret: 'pi_123_secret_456',
  publicKey: 'pk_test_123',
};

/**
 * Stripe.js, confirming the payment as `confirmed` and then reading it as each of `reads` in turn,
 * the last of them from then on.
 */
function stripeJs(confirmed: string | null, reads: string[] = []) {
  const stripe = {
    redirectToCheckout: vi.fn(() => Promise.resolve({})),
    confirmCardPayment: vi.fn(() =>
      Promise.resolve(confirmed ? { paymentIntent: { status: confirmed } } : {}),
    ),
    retrievePaymentIntent: vi.fn(() =>
      Promise.resolve({ paymentIntent: { status: reads.shift() ?? 'requires_action' } }),
    ),
  };
  window.Stripe = vi.fn(() => stripe);
  return stripe;
}

describe('completePayment', () => {
  afterEach(() => {
    delete window.Stripe;
    vi.useRealTimers();
  });

  test('has the member authenticate the payment with the site’s key', async () => {
    const stripe = stripeJs('succeeded');

    await expect(completePayment(payment)).resolves.toBe(true);
    expect(window.Stripe).toHaveBeenCalledWith('pk_test_123');
    expect(stripe.confirmCardPayment).toHaveBeenCalledWith('pi_123_secret_456');
    expect(stripe.retrievePaymentIntent).not.toHaveBeenCalled();
  });

  test('reads a payment Stripe.js reports unfinished again until it settles', async () => {
    vi.useFakeTimers();
    const stripe = stripeJs('requires_action', ['processing', 'succeeded']);

    const completing = completePayment(payment);
    await vi.advanceTimersByTimeAsync(SETTLE_CHECKS.delayMs);

    await expect(completing).resolves.toBe(true);
    expect(stripe.retrievePaymentIntent).toHaveBeenCalledTimes(2);
  });

  test('gives up on a payment that never settles', async () => {
    vi.useFakeTimers();
    const stripe = stripeJs('requires_action');

    const completing = completePayment(payment);
    await vi.advanceTimersByTimeAsync(SETTLE_CHECKS.delayMs * SETTLE_CHECKS.attempts);

    await expect(completing).resolves.toBe(false);
    expect(stripe.retrievePaymentIntent).toHaveBeenCalledTimes(SETTLE_CHECKS.attempts);
  });

  test('reports a failed authentication straight away', async () => {
    // Stripe.js answers a failed authentication with an error and no payment intent, which
    // returns to needing a payment method.
    const stripe = stripeJs(null, ['requires_payment_method']);

    await expect(completePayment(payment)).resolves.toBe(false);
    expect(stripe.retrievePaymentIntent).toHaveBeenCalledTimes(1);
  });

  test('does not retry a declined payment, which needs another card', async () => {
    const stripe = stripeJs('succeeded');

    await expect(completePayment({ ...payment, status: 'requires_payment_method' })).resolves.toBe(
      false,
    );
    expect(stripe.confirmCardPayment).not.toHaveBeenCalled();
  });

  test('fails when Stripe.js is not on the page', async () => {
    await expect(completePayment(payment)).rejects.toThrow('Stripe.js is not loaded');
  });
});
