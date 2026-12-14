import type { AppState } from '../../src/types/app-state';
import type { GhostApi } from '../../src/utils/api';
type ApiGroup = Exclude<keyof GhostApi, 'init'>;

/** The API methods a test stubs, by group. */
export type ApiStubs = { [Group in ApiGroup]?: Partial<GhostApi[Group]> } & {
  init?: GhostApi['init'];
};

function notStubbed(name: string): () => never {
  return () => {
    throw new Error(`api.${name} was called, but the test did not stub it`);
  };
}

/** An API client made of the test's stubs; every method the test did not stub throws when called. */
export function stubApi(stubs: ApiStubs = {}): GhostApi {
  return {
    site: {
      read: notStubbed('site.read'),
      newsletters: notStubbed('site.newsletters'),
      tiers: notStubbed('site.tiers'),
      settings: notStubbed('site.settings'),
      offer: notStubbed('site.offer'),
      recommendations: notStubbed('site.recommendations'),
      ...stubs.site,
    },
    feedback: {
      add: notStubbed('feedback.add'),
      ...stubs.feedback,
    },
    gift: {
      fetchRedemptionData: notStubbed('gift.fetchRedemptionData'),
      redeem: notStubbed('gift.redeem'),
      fetchManageData: notStubbed('gift.fetchManageData'),
      updateDelivery: notStubbed('gift.updateDelivery'),
      ...stubs.gift,
    },
    recommendations: {
      trackClicked: notStubbed('recommendations.trackClicked'),
      trackSubscribed: notStubbed('recommendations.trackSubscribed'),
      ...stubs.recommendations,
    },
    member: {
      identity: notStubbed('member.identity'),
      sessionData: notStubbed('member.sessionData'),
      customFields: notStubbed('member.customFields'),
      update: notStubbed('member.update'),
      deleteSuppression: notStubbed('member.deleteSuppression'),
      getIntegrityToken: notStubbed('member.getIntegrityToken'),
      sendMagicLink: notStubbed('member.sendMagicLink'),
      verifyOTC: notStubbed('member.verifyOTC'),
      signout: notStubbed('member.signout'),
      newsletters: notStubbed('member.newsletters'),
      updateNewsletters: notStubbed('member.updateNewsletters'),
      updateEmailAddress: notStubbed('member.updateEmailAddress'),
      checkoutPlan: notStubbed('member.checkoutPlan'),
      continueGiftCheckout: notStubbed('member.continueGiftCheckout'),
      checkoutGift: notStubbed('member.checkoutGift'),
      checkoutDonation: notStubbed('member.checkoutDonation'),
      editBilling: notStubbed('member.editBilling'),
      manageBilling: notStubbed('member.manageBilling'),
      updateSubscription: notStubbed('member.updateSubscription'),
      offers: notStubbed('member.offers'),
      applyOffer: notStubbed('member.applyOffer'),
      ...stubs.member,
    },
    init: stubs.init ?? notStubbed('init'),
  };
}

/** The App's state as its constructor sets it before init, with the fields a test gives. */
export function stubState(state: Partial<AppState> = {}): AppState {
  return {
    site: null,
    member: null,
    customFields: [],
    offers: [],
    page: 'loading',
    showPopup: false,
    action: 'init:running',
    actionErrorMessage: null,
    fieldErrors: {},
    initStatus: 'running',
    lastPage: null,
    notification: null,
    notificationSequence: -1,
    customSiteUrl: undefined,
    locale: undefined,
    scrollbarWidth: 0,
    ...state,
  };
}
