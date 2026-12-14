import type { AppState } from './app-state';
import type { PageData, PageName, PageRequest } from './navigation';
import type { NotificationMessage, NotificationStatus } from './notification';
import type { InboxLinks } from '../utils/api';
import type { FieldInput } from '../utils/custom-fields';
import type { GiftDuration } from '../utils/gift-subscriptions';

type NoData = Record<never, never>;

/** What each action in `actions.ts` reads from the data it is dispatched with. */
type ActionDataByName = {
  togglePopup: NoData;
  openPopup: {
    page?: PageRequest | undefined;
    pageQuery?: string | undefined;
    pageData?: PageData | null | undefined;
  };
  closePopup: NoData;
  switchPage: {
    page: PageName;
    lastPage?: PageName | null | undefined;
    pageData?: PageData | undefined;
  };
  openNotification: {
    action?: string | undefined;
    status?: NotificationStatus | undefined;
    autoHide?: boolean | undefined;
    closeable?: boolean | undefined;
    duration?: number | undefined;
    message?: NotificationMessage | undefined;
  };
  closeNotification: NoData;
  back: NoData;
  signout: NoData;
  signin: {
    email: string;
    phonenumber?: string | undefined;
    redirect?: string | undefined;
    token?: string | null | undefined;
  };
  startSigninOTCFromCustomForm: {
    email?: string | undefined;
    otcRef?: string | undefined;
    inboxLinks?: InboxLinks | undefined;
  };
  verifyOTC: {
    otc: string;
    otcRef: string;
    redirect?: string | undefined;
  };
  signup: {
    plan: string;
    tierId?: string | undefined;
    cadence?: string | undefined;
    email?: string | undefined;
    name?: string | undefined;
    newsletters?: Array<{ id?: string; name?: string }> | undefined;
    offerId?: string | undefined;
    phonenumber?: string | undefined;
    token?: string | null | undefined;
  };
  redeemGift: {
    giftToken?: string | null | undefined;
    email?: string | undefined;
    name?: string | undefined;
  };
  updateSubscription: {
    plan?: string | undefined;
    planId: string;
    subscriptionId: string;
    cancelAtPeriodEnd?: boolean | undefined;
    answers?: Record<string, unknown> | undefined;
    asked?: FieldInput[] | undefined;
  };
  cancelSubscription: {
    subscriptionId: string;
    cancelAtPeriodEnd?: boolean | undefined;
    cancellationReason?: string | undefined;
  };
  continueSubscription: { subscriptionId: string };
  applyOffer: { offerId: string | undefined; subscriptionId: string };
  updateNewsletter: { subscribed: boolean };
  updateProfile: {
    email: string;
    name?: string | undefined;
    metafields?: Record<string, Record<string, unknown>> | undefined;
  };
  refreshMemberData: NoData;
  clearPopupNotification: NoData;
  clearFieldErrors: NoData;
  editBilling: {
    successUrl?: string | undefined;
    cancelUrl?: string | undefined;
    subscriptionId?: string | undefined;
  };
  manageBilling: {
    returnUrl?: string | undefined;
    subscriptionId?: string | undefined;
  };
  checkoutPlan: {
    plan: string | null | undefined;
    offerId?: string | undefined;
    tierId?: string | undefined;
    cadence?: string | undefined;
  };
  continueGiftSubscription: NoData;
  checkoutGift: {
    tierId: string;
    cadence?: string | undefined;
    duration?: GiftDuration | undefined;
    email?: string | undefined;
    deliveryMethod?: 'email' | 'link' | undefined;
    recipientEmail?: string | undefined;
    recipientName?: string | undefined;
    buyerName?: string | undefined;
    personalMessage?: string | undefined;
    deliveryDate?: string | undefined;
  };
  updateNewsletterPreference: {
    newsletters?: Array<{ id: string }> | undefined;
    enableCommentNotifications?: boolean | undefined;
    enableUpdatesAndAnnouncements?: boolean | undefined;
    successMessage?: string | undefined;
  };
  showPopupNotification: {
    action?: string | undefined;
    message?: string | undefined;
    status?: NotificationStatus | undefined;
  };
  removeEmailFromSuppressionList: NoData;
  oneClickSubscribe: { siteUrl: string };
  trackRecommendationClicked: { recommendationId: string };
  trackRecommendationSubscribed: { recommendationId: string };
};

/** An action the App can dispatch: a handler in `actions.ts`. */
export type ActionName = keyof ActionDataByName;

/**
 * What `dispatchAction` reads from any action's data, besides what the action itself reads.
 * `throwErrors` rethrows a failure instead of turning it into a popup notification.
 */
type DispatchOptions = {
  throwErrors?: boolean | undefined;
};

/** The data an action is dispatched with. */
export type ActionData<Name extends ActionName = ActionName> = ActionDataByName[Name] &
  DispatchOptions;

/**
 * What an action hands back to be merged into the App's state. `updateMemberEmail`,
 * `updateMemberData` and `refreshMemberData` also report `success` and `error`.
 */
export type ActionResult = Partial<AppState> & {
  success?: boolean;
  error?: unknown;
};

/**
 * Dispatches an action. Resolves to what the action merged into state, or to undefined when the
 * action failed and its data did not ask for the error to be thrown.
 */
type PayloadFreeAction =
  | {
      [Name in ActionName]: keyof ActionDataByName[Name] extends never ? Name : never;
    }[ActionName]
  | 'openNotification'
  | 'startSigninOTCFromCustomForm'
  | 'editBilling'
  | 'manageBilling';

export type ActionArguments<Name extends ActionName> = [Name] extends [PayloadFreeAction]
  ? [data?: ActionData<Name>]
  : [data: ActionData<Name>];

export type DoAction = <Name extends ActionName>(
  action: Name,
  ...args: ActionArguments<Name>
) => Promise<ActionResult | undefined> | ActionResult;
