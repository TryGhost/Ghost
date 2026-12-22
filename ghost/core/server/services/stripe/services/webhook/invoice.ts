import { uniqueViolationColumn } from '../../../../lib/db-errors';
import type { StripeSubscription } from '../../stripe-api-responses';
import type { WebhookOutcome } from '../../webhook/outcome';
import type { Invoice } from '../../webhook/webhook-event';

const PAYMENTS_TABLE = 'members_payment_events';
const INVOICE_COLUMN = 'stripe_invoice_id';

export interface InvoiceDeps {
  api: { getSubscription(id: string): Promise<StripeSubscription> };
  memberRepository: { get(filter: { customer_id: string }): Promise<{ id: string } | null> };
  eventRepository: {
    hasPaymentForInvoice(invoiceId: string): Promise<boolean>;
    registerPayment(payment: {
      member_id: string;
      currency: string;
      amount: number;
      stripe_invoice_id: string;
    }): Promise<unknown>;
  };
  productRepository: { get(filter: { stripe_product_id: string }): Promise<unknown> };
}

/**
 * Handles an `invoice.payment_succeeded` webhook event, which Stripe sends when a customer's
 * payment succeeds, by recording the payment for a subscription's invoice on the activity of the
 * member whose Stripe customer paid it. A $0 invoice, such as the start of a trial, records no
 * payment. A one-off invoice, such as a donation's, is recorded by its checkout instead, which
 * carries the donation's message. An invoice already recorded, as when Stripe sends its event
 * again, is left as it is, so one invoice is one payment.
 */
export async function recordInvoicePayment(
  deps: InvoiceDeps,
  { invoiceId, subscriptionId, amountPaid, currency, renewal }: Invoice,
): Promise<WebhookOutcome> {
  if (!subscriptionId) {
    return { result: 'handled' };
  }
  const { api, memberRepository, eventRepository, productRepository } = deps;
  // Before Stripe is asked for the subscription, so a failing request can't fail a repeated event.
  if (await eventRepository.hasPaymentForInvoice(invoiceId)) {
    return { result: 'handled' };
  }
  const subscription = await api.getSubscription(subscriptionId);

  const member = await memberRepository.get({ customer_id: subscription.customer });
  if (member) {
    if (amountPaid === 0) {
      return { result: 'handled' };
    }
    try {
      await eventRepository.registerPayment({
        member_id: member.id,
        currency,
        amount: amountPaid,
        stripe_invoice_id: invoiceId,
      });
    } catch (err) {
      // Deliveries of one invoice that overlap can both pass the check above. The one that saves
      // second finds the invoice's unique index taken by the other, so the payment is recorded.
      if (uniqueViolationColumn(err, PAYMENTS_TABLE) !== INVOICE_COLUMN) {
        throw err;
      }
    }
    return { result: 'handled' };
  }

  // A subscription with more than one price wasn't created by Ghost.
  if (!subscription.plan) {
    return { result: 'handled' };
  }
  // A subscription to another product isn't one of the site's tiers.
  const product = await productRepository.get({ stripe_product_id: subscription.plan.product });
  if (!product) {
    return { result: 'handled' };
  }
  // Ghost records the payment against a member, and no member has this customer. An invoice
  // can arrive before the checkout that makes the buyer a member, so Stripe is asked to send it
  // again, unless it's a renewal's: a subscription is renewed only long after its checkout.
  return {
    result: 'refused',
    reason: 'no_member_for_customer',
    owner: 'site',
    retry: !renewal,
  };
}
