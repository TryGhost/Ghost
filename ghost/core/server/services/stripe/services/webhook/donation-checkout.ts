import { DonationPaymentEvent } from '../../../donations/donation-payment-event';
import type { StripeTracking } from '../../tracking';
import { completingCheckout, type WebhookOutcome } from '../../webhook/outcome';
import type { DonationCheckout } from '../../webhook/webhook-event';

/** A member, whose name and email a donation they make is recorded under. */
interface Member {
  id: string;
  get(attribute: 'name'): string | null;
  get(attribute: 'email'): string;
}

export interface DonationCheckoutDeps {
  memberRepository: { get(filter: { customer_id: string }): Promise<Member | null> };
  donationRepository: { save(donation: DonationPaymentEvent): Promise<void> };
  staffServiceEmails: {
    notifyDonationReceived(data: { donationPaymentEvent: DonationPaymentEvent }): Promise<void>;
  };
  tracking: Pick<StripeTracking, 'checkoutCompletion'>;
}

/**
 * Completes a donation's Checkout session by recording the donation under the name and email of
 * the member whose Stripe customer paid it, or else those the donor gave Stripe, and telling the
 * site's staff about it. Records a `stripe_checkout.complete` span.
 */
export async function recordDonation(
  deps: DonationCheckoutDeps,
  { amount, currency, customerId, donor, message, attribution }: DonationCheckout,
): Promise<WebhookOutcome> {
  return completingCheckout(deps.tracking, async (attempt) => {
    attempt.completing('donation');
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
      donationMessage: message,
      attribution,
    });
    await deps.donationRepository.save(donation);
    await deps.staffServiceEmails.notifyDonationReceived({
      donationPaymentEvent: donation,
    });
    return { result: 'handled' };
  });
}
