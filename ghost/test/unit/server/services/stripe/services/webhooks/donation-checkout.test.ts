import logging from '@tryghost/logging';
import sinon from 'sinon';
import { assert, describe, it } from 'vitest';
import { createMeter } from '../../../../../../../core/server/lib/tracing/create-meter';
import { createTracer } from '../../../../../../../core/server/lib/tracing/create-tracer';
import { Attribution } from '../../../../../../../core/server/lib/db-types/attribution';
import type { DonationPaymentEvent } from '../../../../../../../core/server/services/donations/donation-payment-event';
import {
  recordDonation,
  type DonationCheckoutDeps,
} from '../../../../../../../core/server/services/stripe/services/webhook/donation-checkout';
import { stripeTracking } from '../../../../../../../core/server/services/stripe/tracking';
import type { DonationCheckout } from '../../../../../../../core/server/services/stripe/webhook/webhook-event';

const shipNothing = { transport: { metric: async () => null }, logging: { error() {} } };
const tracking = stripeTracking({
  tracer: createTracer(shipNothing),
  meter: createMeter(shipNothing),
});

const checkout: DonationCheckout = {
  sessionId: 'cs_1',
  amount: 1000,
  currency: 'usd',
  customerId: null,
  donor: { name: 'A reader', email: 'reader@example.com' },
  message: null,
  attribution: Attribution.parse({}),
};

describe('recordDonation', function () {
  // The webhook outcome tests can't make the staff email fail, as the mailer logs a failed send
  // rather than throwing.
  it('records the donation and answers handled when the staff notification fails', async function () {
    const saved: DonationPaymentEvent[] = [];
    let notified: DonationPaymentEvent | undefined;
    const deps: DonationCheckoutDeps = {
      memberRepository: { get: async () => null },
      donationRepository: {
        existsByCheckoutSessionId: async () => false,
        save: async (donation) => {
          saved.push(donation);
        },
      },
      staffServiceEmails: {
        notifyDonationReceived: async ({ donationPaymentEvent }) => {
          notified = donationPaymentEvent;
          throw new Error('staff email failed');
        },
      },
      tracking,
    };
    const logged = sinon.stub(logging, 'error');

    try {
      const outcome = await recordDonation(deps, checkout);

      assert.deepEqual(outcome, { result: 'handled' });
      assert.equal(saved.length, 1);
      assert.equal(saved[0].stripeCheckoutSessionId, 'cs_1');
      assert.equal(notified, saved[0]);
      sinon.assert.calledOnce(logged);
    } finally {
      logged.restore();
    }
  });

  // The webhook outcome tests deliver one event at a time, so they can't make two deliveries of a
  // session both pass the check for a recorded one.
  it('answers handled without telling staff when another delivery saved the same session first', async function () {
    const sessionTaken = Object.assign(
      new Error(
        "Duplicate entry 'cs_1' for key 'donation_payment_events.donation_payment_events_stripe_checkout_session_id_unique'",
      ),
      { code: 'ER_DUP_ENTRY' },
    );
    let notified = false;
    const deps: DonationCheckoutDeps = {
      memberRepository: { get: async () => null },
      donationRepository: {
        existsByCheckoutSessionId: async () => false,
        save: async () => {
          throw sessionTaken;
        },
      },
      staffServiceEmails: {
        notifyDonationReceived: async () => {
          notified = true;
        },
      },
      tracking,
    };

    const outcome = await recordDonation(deps, checkout);

    assert.deepEqual(outcome, { result: 'handled' });
    assert.equal(notified, false);
  });

  // Only the session's own index means the donation is already recorded. Any other value that is
  // taken leaves this donation unsaved, so the webhook has to fail for Stripe to send it again.
  it('rejects, without telling staff, when the save fails on a unique value other than the session', async function () {
    const idTaken = Object.assign(
      new Error("Duplicate entry 'abc' for key 'donation_payment_events.PRIMARY'"),
      { code: 'ER_DUP_ENTRY' },
    );
    let notified = false;
    const deps: DonationCheckoutDeps = {
      memberRepository: { get: async () => null },
      donationRepository: {
        existsByCheckoutSessionId: async () => false,
        save: async () => {
          throw idTaken;
        },
      },
      staffServiceEmails: {
        notifyDonationReceived: async () => {
          notified = true;
        },
      },
      tracking,
    };

    let thrown: unknown;
    try {
      await recordDonation(deps, checkout);
    } catch (err) {
      thrown = err;
    }

    assert.equal(thrown, idTaken);
    assert.equal(notified, false);
  });
});
