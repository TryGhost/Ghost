import type { Offer, OfferDuration, OfferType } from './offer';
import type { Newsletter } from './site';
import type { HeldMetafields } from '../utils/tier-requirements';

type MemberStatus = 'free' | 'paid' | 'comped' | 'gift';

export type SubscriptionPrice = {
  id: string;
  price_id: string;
  nickname: string;
  amount: number;
  interval: string;
  type: string;
  currency: string;
  product: { id: string; product_id: string };
};

export type Discount = {
  offer_id: string;
  start: string;
  end: string | null;
  duration: OfferDuration;
  duration_in_months?: number;
  type: OfferType;
  amount: number;
};

export type NextPayment = {
  original_amount: number;
  amount: number;
  interval: string;
  currency: string;
  discount: Discount | null;
};

export type Subscription = {
  /** Empty for the subscription Ghost makes up for a complimentary or gift member. */
  id: string;
  customer: { id: string; name: string | null; email: string };
  plan: { id: string; nickname: string; amount: number; interval: string; currency: string };
  /** `getMemberSubscription` falls back to `plan` when this is missing. */
  price?: SubscriptionPrice;
  status: string;
  start_date: string;
  default_payment_card_last4: string | null;
  cancel_at_period_end: boolean;
  cancellation_reason: string | null;
  current_period_end: string | null;
  trial_end_at?: string | null;
  offer?: Offer | null;
  offer_redemptions?: Offer[];
  next_payment?: NextPayment | null;
  tier?: { id: string; name: string; expiry_at?: string | null } | null;
};

/** A newsletter as a member's own record lists it. */
export type MemberNewsletter = Pick<
  Newsletter,
  'id' | 'uuid' | 'name' | 'description' | 'sort_order'
>;

export type EmailSuppression = {
  suppressed: boolean;
  info: { reason: string; timestamp: string } | null;
};

/** A signed-in member, as the members API's `member` endpoint returns them. */
export type Member = {
  uuid: string;
  email: string;
  name: string | null;
  firstname: string | null;
  avatar_image: string | null;
  subscribed: boolean;
  paid: boolean;
  status: MemberStatus;
  subscriptions: Subscription[];
  created_at?: string;
  expertise?: string | null;
  unsubscribe_url?: string;
  enable_comment_notifications?: boolean;
  enable_updates_and_announcements?: boolean;
  can_comment?: boolean;
  commenting?: unknown;
  newsletters?: MemberNewsletter[];
  email_suppression?: EmailSuppression;
  metafields?: HeldMetafields;
};

/** A member's email preferences, as the members API's `member/newsletters` endpoint returns them. */
export type MemberNewsletterPreferences = Pick<
  Member,
  | 'uuid'
  | 'email'
  | 'name'
  | 'newsletters'
  | 'enable_comment_notifications'
  | 'enable_updates_and_announcements'
  | 'status'
>;
