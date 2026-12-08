import logging from '@tryghost/logging';
import { uniqueViolationColumn } from '../../../../lib/db-errors';
import { DonationPaymentEvent } from '../../../donations/donation-payment-event';
import type { StripeTracking } from '../../tracking';
import { completingCheckout, type WebhookOutcome } from '../../webhook/outcome';
import type { DonationCheckout } from '../../webhook/webhook-event';

const DONATIONS_TABLE = 'donation_payment_events';
const SESSION_COLUMN = 'stripe_checkout_session_id';

/** A member, whose name and email a donation they make is recorded under. */
interface Member {
  id: string;
  get(attribute: 'name'): string | null;
  get(attribute: 'email'): string;
}

export interface DonationCheckoutDeps {
  memberRepository: { get(filter: { customer_id: string }): Promise<Member | null> };
  donationRepository: {
    existsByCheckoutSessionId(sessionId: string): Promise<boolean>;
    save(donation: DonationPaymentEvent): Promise<void>;
  };
  staffServiceEmails: {
    notifyDonationReceived(data: { donationPaymentEvent: DonationPaymentEvent }): Promise<void>;
  };
  tracking: Pick<StripeTracking, 'checkoutCompletion'>;
}

/**
 * Completes a donation's Checkout session by recording the donation under the name and email of
 * the member whose Stripe customer paid it, or else those the donor gave Stripe, and telling the
 * site's staff about it. A session already recorded, as when Stripe sends its event again, is
 * left as it is, so one payment is one donation. Records a `stripe_checkout.complete` span.
 */
export async function recordDonation(
  deps: DonationCheckoutDeps,
  { sessionId, amount, currency, customerId, donor, message, attribution }: DonationCheckout,
): Promise<WebhookOutcome> {
  return completingCheckout(deps.tracking, async (attempt) => {
    attempt.completing('donation');
    if (await deps.donationRepository.existsByCheckoutSessionId(sessionId)) {
      return { result: 'handled' };
    }
    const member = customerId ? await deps.memberRepository.get({ customer_id: customerId }) : null;
    const email = member?.get('email') ?? donor.email;
    // A donation is recorded under an email address. A member always has one, and Stripe
    // collects one on every payment checkout, so this refuses only a checkout sent without it.
    // The donor's email comes from the event, which Stripe sends unchanged when it retries, so
    // Stripe is asked to retry only when the donor's Stripe customer could still become a
    // member's, whose email Ghost would then use.
    if (email === null) {
      return {
        result: 'refused',
        reason: 'unusable_customer',
        owner: 'site',
        retry: customerId !== null,
      };
    }

    const donation = DonationPaymentEvent.create({
      name: member?.get('name') ?? donor.name,
      email,
      memberId: member?.id ?? null,
      amount,
      currency,
      stripeCheckoutSessionId: sessionId,
      donationMessage: message,
      attribution,
    });
    // Read before saving, so a staff service that isn't ready fails the webhook with nothing saved.
    const staffServiceEmails = deps.staffServiceEmails;
    try {
      await deps.donationRepository.save(donation);
    } catch (err) {
      // Deliveries of one session that overlap can both pass the check above. The one that saves
      // second finds the session's unique index taken by the other, which tells the site's staff.
      if (uniqueViolationColumn(err, DONATIONS_TABLE) === SESSION_COLUMN) {
        return { result: 'handled' };
      }
      throw err;
    }
    // The donation is recorded, so a retry would stop at the check above and never send the email:
    // failing the webhook here would only report a failure Stripe can't put right.
    try {
      await staffServiceEmails.notifyDonationReceived({ donationPaymentEvent: donation });
    } catch (err) {
      logging.error(
        {
          event: { name: 'stripe_checkout.donation_notification_failed' },
          err,
          session_id: sessionId,
        },
        "Recorded a donation without telling the site's staff, as the email failed",
      );
    }
    return { result: 'handled' };
  });
}
