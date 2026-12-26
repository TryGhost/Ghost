import type { Attribution } from '../../lib/db-types/attribution';

export class DonationPaymentEvent {
  timestamp: Date;
  name: string | null;
  email: string;
  memberId: string | null;
  amount: number;
  currency: string;
  stripeCheckoutSessionId: string;
  donationMessage: string | null;

  attribution: Attribution;

  constructor(data: Omit<DonationPaymentEvent, 'timestamp'>, timestamp: Date) {
    this.timestamp = timestamp;

    this.name = data.name;
    this.email = data.email;
    this.memberId = data.memberId;
    this.amount = data.amount;
    this.currency = data.currency;
    this.stripeCheckoutSessionId = data.stripeCheckoutSessionId;
    this.donationMessage = data.donationMessage;

    this.attribution = data.attribution;
  }

  static create(data: Omit<DonationPaymentEvent, 'timestamp'>, timestamp?: Date) {
    return new DonationPaymentEvent(data, timestamp ?? new Date());
  }
}
