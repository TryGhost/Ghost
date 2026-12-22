import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import {
  recordInvoicePayment,
  type InvoiceDeps,
} from '../../../../../../../core/server/services/stripe/services/webhook/invoice';
import type { StripeSubscription } from '../../../../../../../core/server/services/stripe/stripe-api-responses';

const invoice = {
  invoiceId: 'in_1',
  subscriptionId: 'sub_1',
  amountPaid: 500,
  currency: 'usd',
  renewal: true,
};

/** The invoice command's dependencies, with every payment it saves failing with `err`. */
function depsFailingToSave(err: Error): InvoiceDeps {
  return {
    api: { getSubscription: async () => ({ customer: 'cus_1' }) as StripeSubscription },
    memberRepository: { get: async () => ({ id: 'member_1' }) },
    eventRepository: {
      hasPaymentForInvoice: async () => false,
      registerPayment: async () => {
        throw err;
      },
    },
    productRepository: { get: async () => null },
  };
}

function duplicateEntry(index: string): Error {
  return Object.assign(new Error(`Duplicate entry 'value' for key '${index}'`), {
    code: 'ER_DUP_ENTRY',
  });
}

describe('recordInvoicePayment', function () {
  it('answers handled for an invoice already recorded, without asking Stripe for its subscription', async function () {
    const deps = depsFailingToSave(new Error('saved the payment again'));
    deps.eventRepository.hasPaymentForInvoice = async (invoiceId) => invoiceId === 'in_1';
    deps.api.getSubscription = async () => {
      throw new Error('Stripe is unavailable');
    };

    assert.deepEqual(await recordInvoicePayment(deps, invoice), { result: 'handled' });
  });

  // The webhook outcome tests deliver one event at a time, so they can't make two deliveries of an
  // invoice both pass the check for a recorded one.
  it('answers handled when another delivery saved the same invoice first', async function () {
    const deps = depsFailingToSave(
      duplicateEntry('members_payment_events.members_payment_events_stripe_invoice_id_unique'),
    );

    assert.deepEqual(await recordInvoicePayment(deps, invoice), { result: 'handled' });
  });

  // Any other value that is taken leaves the payment unsaved, so the webhook has to fail for
  // Stripe to send it again.
  it('rejects when the save fails on a unique value other than the invoice', async function () {
    const idTaken = duplicateEntry('members_payment_events.PRIMARY');

    await assert.rejects(recordInvoicePayment(depsFailingToSave(idTaken), invoice), idTaken);
  });
});
