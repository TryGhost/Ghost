import type { Offer } from './offer';
import type { GiftRedemption } from '../utils/api';
import type { GiftDuration } from '../utils/gift-subscriptions';
import type { OpenGift } from '../components/pages/gift-manage-page';

/** A page Portal can show, as `pages.ts` maps it to its component. */
export type PageName =
  | 'signin'
  | 'signup'
  | 'accountHome'
  | 'accountPlan'
  | 'accountProfile'
  | 'accountEmail'
  | 'signupNewsletter'
  | 'unsubscribe'
  | 'magiclink'
  | 'loading'
  | 'offer'
  | 'feedback'
  | 'emailSuppressed'
  | 'emailSuppressionFAQ'
  | 'emailReceivingFAQ'
  | 'support'
  | 'supportSuccess'
  | 'supportError'
  | 'recommendations'
  | 'gift'
  | 'giftRedemption'
  | 'giftManage'
  | 'giftSuccess'
  | 'share';

/** A page as a link or action asks for it: `default` is the signed-in or signed-out home page. */
export type PageRequest = PageName | 'default';

/**
 * Data a page reads, as one bag: each page sets and reads only its own fields, and `switchPage`
 * carries the bag over to the next page. On the offer page it holds the `Offer` itself, which is
 * why the offer's fields are here too.
 */
export type PageData = Partial<Omit<Offer, 'duration' | 'cadence' | 'name'>> & {
  // Sign-in and sign-up
  redirect?: string | undefined;
  email?: string | undefined;
  name?: string | undefined;
  plan?: string | undefined;
  phonenumber?: string | undefined;
  token?: string | null | undefined;
  offerId?: string | undefined;
  // Unsubscribe and email preferences, from an email's link
  uuid?: string | null | undefined;
  key?: string | null | undefined;
  newsletterUuid?: string | null | undefined;
  comments?: string | boolean | null | undefined;
  updatesAndAnnouncements?: string | boolean | null | undefined;
  /** `cancel` opens the account plan page on cancelling `subscriptionId`. Set to null once done. */
  action?: 'cancel' | 'unsubscribe' | null | undefined;
  subscriptionId?: string | undefined;
  // Post feedback
  postId?: string | undefined;
  score?: number | undefined;
  // Recommendations
  signup?: boolean | undefined;
  // FAQ pages opened straight from a link
  direct?: boolean | undefined;
  // Gifts
  giftStep?: 'plan' | 'delivery' | undefined;
  gift?: GiftRedemption | OpenGift | null | undefined;
  hash?: string | undefined;
  tierId?: string | null | undefined;
  cadence?: Offer['cadence'] | string | null | undefined;
  /** A gift's duration in months, or the offer's duration on the offer page. */
  duration?: GiftDuration | string | null | undefined;
  deliveryMethod?: 'email' | 'link' | undefined;
  deliveryDate?: string | null | undefined;
  scheduledAt?: number | null | undefined;
};
