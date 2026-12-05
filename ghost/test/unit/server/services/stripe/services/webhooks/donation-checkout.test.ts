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

const shipNothing = { transport: { metric: async () => null }, logging: { error() {} } };
const tracking = stripeTracking({
  tracer: createTracer(shipNothing),
  meter: createMeter(shipNothing),
});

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
      const outcome = await recordDonation(deps, {
        sessionId: 'cs_1',
        amount: 1000,
        currency: 'usd',
        customerId: null,
        donor: { name: 'A reader', email: 'reader@example.com' },
        message: null,
        attribution: Attribution.parse({}),
      });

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
    let notified = false;
    const deps: DonationCheckoutDeps = {
      memberRepository: { get: async () => null },
      donationRepository: {
        existsByCheckoutSessionId: async () => false,
        save: async () => {
          throw Object.assign(new Error("Duplicate entry 'cs_1'"), { code: 'ER_DUP_ENTRY' });
        },
      },
      staffServiceEmails: {
        notifyDonationReceived: async () => {
          notified = true;
        },
      },
      tracking,
    };

    const outcome = await recordDonation(deps, {
      sessionId: 'cs_1',
      amount: 1000,
      currency: 'usd',
      customerId: null,
      donor: { name: 'A reader', email: 'reader@example.com' },
      message: null,
      attribution: Attribution.parse({}),
    });

    assert.deepEqual(outcome, { result: 'handled' });
    assert.equal(notified, false);
  });
});
