import type { z } from 'zod';
import { AttributionColumns } from '../../lib/db-types/attribution';
import { DonationPaymentEvent } from './donation-payment-event';

type DonationRepository = {
  save(event: DonationPaymentEvent): Promise<void>;
  existsByCheckoutSessionId(checkoutSessionId: string): Promise<boolean>;
};

type BookshelfModelInstance = unknown;
type BookshelfOptions = unknown;
type BookshelfModel<T extends BookshelfModelInstance> = {
  add(data: Partial<T>, unfilteredOptions?: BookshelfOptions): Promise<T>;
  findOne(data: Partial<T>, options?: BookshelfOptions): Promise<T | null>;
};
type DonationEventModelInstance = BookshelfModelInstance & {
  name: string | null;
  email: string;
  member_id: string | null;
  amount: number;
  currency: string;
  stripe_checkout_session_id: string | null;
  donation_message: string | null;
} & z.output<typeof AttributionColumns>;
type DonationPaymentEventBookshelfModel = BookshelfModel<DonationEventModelInstance>;

export class DonationBookshelfRepository implements DonationRepository {
  #Model: DonationPaymentEventBookshelfModel;

  constructor({
    DonationPaymentEventModel,
  }: {
    DonationPaymentEventModel: DonationPaymentEventBookshelfModel;
  }) {
    this.#Model = DonationPaymentEventModel;
  }

  async existsByCheckoutSessionId(checkoutSessionId: string): Promise<boolean> {
    const existing = await this.#Model.findOne(
      { stripe_checkout_session_id: checkoutSessionId },
      { require: false },
    );
    return !!existing;
  }

  async save(event: DonationPaymentEvent) {
    await this.#Model.add({
      name: event.name,
      email: event.email,
      member_id: event.memberId,
      amount: event.amount,
      currency: event.currency,
      stripe_checkout_session_id: event.stripeCheckoutSessionId,
      donation_message: event.donationMessage,

      ...AttributionColumns.parse(event.attribution),
    });
  }
}
