import React from 'react';
import * as Sentry from '@sentry/react';
import i18n, { t } from './utils/i18n';
import { chooseBestErrorMessage } from './utils/errors';
import TriggerButton from './components/trigger-button';
import Notification from './components/notification';
import PopupModal from './components/popup-modal';
import setupGhostApi from './utils/api';
import AppContext from './app-context';
import NotificationParser, { clearURLParams } from './utils/notifications';
import * as Fixtures from './utils/fixtures';
import { hasMode } from './utils/check-mode';
import { transformPortalAnchorToRelative } from './utils/transform-portal-anchor-to-relative';
import { getActivePage, isAccountPage, isOfferPage } from './pages';
import ActionHandler from './actions';
import { getGiftRedemptionErrorMessage } from './utils/gift-redemption-notification';
import { GIFT_DURATION_CATALOGUE, signupAccessAllowsGifts } from './utils/gift-subscriptions';
import { clearGiftFormState } from './components/pages/gift/form-state';
import { preloadGiftCardTextures } from './components/common/gift-card';
import { fetchMemberCustomFields } from './utils/custom-fields';
import './app.css';
import {
  hasRecommendations,
  arePaidMembersEnabled,
  createNotification,
  createPopupNotification,
  hasAvailablePrices,
  getCurrencySymbol,
  getFirstpromoterId,
  getPriceIdFromPageQuery,
  getProductCadenceFromPrice,
  getProductFromId,
  getQueryPrice,
  getSiteDomain,
  isActiveOffer,
  isRetentionOffer,
  isComplimentaryMember,
  isInviteOnly,
  isPaidMember,
  isRecentMember,
  isSentryEventAllowed,
  removePortalLinkFromUrl,
} from './utils/helpers';
import { validateHexColor } from './utils/sanitize-html';
import { handleDataAttributes } from './data-attributes';
import type { GhostApiClient, InitData } from './utils/api';
import type { PortalContext } from './app-context';
import type { OpenGift } from './components/pages/gift-manage-page';
import type { AppState } from './types/app-state';
import type { Member } from './types/member';
import type { PageData, PageRequest } from './types/navigation';
import type { Offer } from './types/offer';
import type { ActionArguments, ActionName, ActionResult } from './types/portal-action';
import type { PortalPlan, Site, TransistorPortalSettings } from './types/site';

export type AppProps = {
  siteUrl?: string | undefined;
  customSiteUrl?: string | undefined;
  apiUrl?: string | undefined;
  apiKey?: string | undefined;
  siteI18nEnabled?: boolean | undefined;
  locale?: string | undefined;
  /** In test mode, whether the popup opens on load. */
  showPopup?: boolean | undefined;
  /** A members API client to use instead of building one from the URLs. */
  api?: GhostApiClient | undefined;
};

/** What one source of state (dev fixtures, a Portal link, the preview URL, a notification) sets. */
type StateSource = Partial<Omit<AppState, 'site'>> & { site?: Site | undefined };

/** A Portal link's state, from a link that is not a stale gift redemption. */
type LinkData = StateSource & {
  staleGiftRedemptionRequest?: true;
  staleGiftManageRequest?: true;
};

/** The answer to a gift redemption request that a later Portal link has replaced. */
type StaleGiftRedemptionRequest = { staleGiftRedemptionRequest: true };

type GiftRedemptionData = Partial<
  Pick<AppState, 'page' | 'pageData' | 'notification' | 'showPopup' | 'notificationSequence'>
> & { staleGiftRedemptionRequest?: true };

/** The page a Portal link path or a `data-portal` attribute asks for. */
type LinkPathData = {
  page?: PageRequest;
  pageQuery?: string | undefined;
  pageData?: PageData;
};

/** The parts of a click on a `data-portal` element that its listener reads. */
type PortalTriggerEvent = Pick<Event, 'preventDefault' | 'currentTarget'>;

/** The offer the offer preview's query string describes; every value is the string it was given. */
type OfferPreviewData = {
  name?: string;
  code?: string;
  display_title?: string;
  display_description?: string;
  type?: string;
  cadence?: string;
  duration?: string;
  duration_in_months?: number;
  amount?: number;
  currency?: string;
  status?: string;
  tier?: { id: string };
  redemption_type?: string;
};

type OfferPreviewState = {
  page: 'accountPlan' | 'offer';
  offers?: OfferPreviewData[];
  pageData: OfferPreviewData | { action: 'cancel'; subscriptionId: string | undefined };
};

/** What the billing notification parser reads from the URL. */
type ParsedNotification = {
  type?: string;
  status?: string;
  duration?: number;
  autoHide?: boolean;
  closeable?: boolean;
};

type GiftRedemptionRequest = { requestId: number; token: string; hash: string };

type GhostScriptElement = HTMLScriptElement & { dataset: { accentColor?: string | undefined } };

function isOpenGift(gift: object): gift is OpenGift {
  return (
    'id' in gift &&
    typeof gift.id === 'string' &&
    'state' in gift &&
    typeof gift.state === 'string' &&
    ['scheduled', 'sending', 'sent', 'bounced', 'failed'].includes(gift.state) &&
    'status' in gift &&
    gift.status === 'purchased' &&
    'tier_name' in gift &&
    typeof gift.tier_name === 'string' &&
    'cadence' in gift &&
    (gift.cadence === 'month' || gift.cadence === 'year') &&
    'duration' in gift &&
    typeof gift.duration === 'number' &&
    'buyer_name' in gift &&
    (gift.buyer_name === null || typeof gift.buyer_name === 'string') &&
    'recipient_name' in gift &&
    (gift.recipient_name === null || typeof gift.recipient_name === 'string') &&
    'recipient_email' in gift &&
    (gift.recipient_email === null || typeof gift.recipient_email === 'string') &&
    'delivery_date' in gift &&
    (gift.delivery_date === null || typeof gift.delivery_date === 'string') &&
    'today' in gift &&
    typeof gift.today === 'string' &&
    'max_delivery_date' in gift &&
    typeof gift.max_delivery_date === 'string' &&
    'sent_at' in gift &&
    (gift.sent_at === null || typeof gift.sent_at === 'string') &&
    'link' in gift &&
    (gift.link === null || typeof gift.link === 'string') &&
    'expires_at' in gift &&
    (gift.expires_at === null || typeof gift.expires_at === 'string')
  );
}

function parsePreviewBoolean(value: string): boolean {
  const parsed: unknown = JSON.parse(value);
  if (typeof parsed !== 'boolean') {
    throw new TypeError('Portal preview requires a boolean setting');
  }
  return parsed;
}

function isTransistorPortalSettings(value: unknown): value is TransistorPortalSettings {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const enabled: unknown = Reflect.get(value, 'enabled');
  return (
    (enabled === undefined || typeof enabled === 'boolean') &&
    ['heading', 'description', 'button_text', 'url_template'].every((key) => {
      const setting: unknown = Reflect.get(value, key);
      return setting === null || setting === undefined || typeof setting === 'string';
    })
  );
}

const safeDecodeURIComponent = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    return null;
  }
};

const parseBooleanQueryParam = (value: string) => {
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  return undefined;
};

const staleGiftRedemptionRequestResult: StaleGiftRedemptionRequest = {
  staleGiftRedemptionRequest: true,
};

const giftManagePath = /^\/portal\/gift\/manage\/([^/?#]+)\/([^/?#]+)\/?$/;
const isGiftManageHash = (hash: string) => giftManagePath.test(hash.slice(1).split('?')[0] ?? '');

const staleGiftManageRequestResult: LinkData = { staleGiftManageRequest: true };

const DEV_MODE_DATA: StateSource = {
  showPopup: true,
  site: Fixtures.site,
  member: Fixtures.member.free,
  page: 'accountEmail',
  ...Fixtures.paidMemberOnTier(),
  pageData: Fixtures.offer,
};

type SentryErrorBoundaryProps = {
  site: Pick<Site, 'portal_sentry'> | null;
  children: React.ReactNode;
};

function SentryErrorBoundary({ site, children }: SentryErrorBoundaryProps) {
  const { portal_sentry: portalSentry } = site || {};
  if (portalSentry && portalSentry.dsn) {
    return <Sentry.ErrorBoundary>{children}</Sentry.ErrorBoundary>;
  }
  return <>{children}</>;
}

export default class App extends React.Component<AppProps, AppState> {
  declare _redemptionRequestId: number;
  declare currentRedemptionToken: string | null;
  declare giftManageRequest: symbol | null;
  declare bodyScroll: string | undefined;
  declare bodyMargin: string | undefined;
  declare timeoutId: ReturnType<typeof setTimeout> | undefined;
  declare customTriggerButtons: NodeListOf<Element> | Element[];
  declare clickHandler: (event: PortalTriggerEvent) => Promise<void>;
  /** Set once init has the site and member. */
  declare hashHandler: (() => void) | undefined;
  /** Set when init starts, before anything reads it. */
  declare GhostApi: GhostApiClient;

  constructor(props: AppProps) {
    super(props);

    this.setupCustomTriggerButton();

    this.state = {
      site: null,
      member: null,
      // The custom fields open to members, asked for with the member during init.
      customFields: [],
      offers: [],
      page: 'loading',
      showPopup: false,
      action: 'init:running',
      actionErrorMessage: null,
      // Inputs the site refused on the last save, keyed as the page names them, so the
      // box that was refused carries the message rather than a notification floating
      // above six that all look fine.
      fieldErrors: {},
      initStatus: 'running',
      lastPage: null,
      notification: null,
      notificationSequence: -1,
      customSiteUrl: props.customSiteUrl,
      locale: props.locale,
      scrollbarWidth: 0,
    };

    this._redemptionRequestId = 0;
    this.currentRedemptionToken = null;
  }

  override componentDidMount() {
    const scrollbarWidth = this.getScrollbarWidth();
    this.setState({ scrollbarWidth });

    this.initSetup();
  }

  override componentDidUpdate(
    _prevProps: AppProps,
    prevState: Partial<Pick<AppState, 'showPopup' | 'initStatus'>>,
  ) {
    /**Handle custom trigger class change on popup open state change */
    if (prevState.showPopup !== this.state.showPopup) {
      this.handleCustomTriggerClassUpdate();

      /** Remove background scroll when popup is opened */
      try {
        if (this.state.showPopup) {
          /** When modal is opened, store current overflow and set as hidden */
          this.bodyScroll = window.document?.body?.style?.overflow;
          this.bodyMargin = window.getComputedStyle(document.body).getPropertyValue('margin-right');
          window.document.body.style.overflow = 'hidden';
          if (this.state.scrollbarWidth) {
            window.document.body.style.marginRight = `calc(${this.bodyMargin} + ${this.state.scrollbarWidth}px)`;
          }
        } else {
          /** When the modal is hidden, reset overflow property for body */
          window.document.body.style.overflow = this.bodyScroll || '';
          if (!this.bodyMargin || this.bodyMargin === '0px') {
            window.document.body.style.marginRight = '';
          } else {
            window.document.body.style.marginRight = this.bodyMargin;
          }
          if (this.state.reloadOnPopupClose) {
            window.location.reload();
          }
        }
      } catch (e) {
        /** Ignore any errors for scroll handling */
      }
    }

    if (this.state.initStatus === 'success' && prevState.initStatus !== this.state.initStatus) {
      const { siteUrl } = this.props;
      const contextState = this.getContextFromState();
      this.sendPortalReadyEvent();
      handleDataAttributes({
        siteUrl,
        site: contextState.site,
        member: contextState.member,
        offers: contextState.offers,
        doAction: contextState.doAction,
        captureException: Sentry.captureException,
      });
    }
  }

  override componentWillUnmount() {
    /**Clear timeouts and event listeners on unmount */
    clearTimeout(this.timeoutId);
    if (this.customTriggerButtons) {
      this.customTriggerButtons.forEach((customTriggerButton) => {
        customTriggerButton.removeEventListener('click', this.clickHandler);
      });
    }
    if (this.hashHandler) {
      window.removeEventListener('hashchange', this.hashHandler, false);
    }
  }

  sendPortalReadyEvent() {
    if (window.self !== window.parent) {
      window.parent.postMessage(
        {
          type: 'portal-ready',
          payload: {},
        },
        '*',
      );
    }
  }

  // User for adding trailing margin to prevent layout shift when popup appears
  getScrollbarWidth() {
    // Create a temporary div
    const div = document.createElement('div');
    div.style.visibility = 'hidden';
    div.style.overflow = 'scroll'; // forcing scrollbar to appear
    document.body.appendChild(div);

    // Create an inner div
    // const inner = document.createElement('div');
    document.body.appendChild(div);

    // Calculate the width difference
    const scrollbarWidth = div.offsetWidth - div.clientWidth;

    // Clean up
    document.body.removeChild(div);

    return scrollbarWidth;
  }

  /** Setup custom trigger buttons handling on page */
  setupCustomTriggerButton() {
    // Handler for custom buttons
    this.clickHandler = async (event: PortalTriggerEvent) => {
      event.preventDefault();
      const target = event.currentTarget;
      let pagePath: string | undefined;
      if (target instanceof Element) {
        pagePath = target.getAttribute('data-portal') ?? undefined;
      }
      const linkData = this.getPageFromLinkPath(pagePath);
      if (!linkData) {
        return;
      }
      const { page, pageQuery, pageData } = linkData;
      if (this.state.initStatus === 'success') {
        // Opening a page from a button leaves the hash alone, so a pending
        // delivery details lookup would otherwise still count as current.
        this.giftManageRequest = null;
        if (page === 'gift' && !arePaidMembersEnabled({ site: this.state.site })) {
          this.invalidateGiftRedemptionRequest();
          removePortalLinkFromUrl();

          return;
        }
        if (page === 'giftRedemption' && pageData?.token) {
          const redemptionRequest = this.startGiftRedemptionRequest(pageData.token);
          const giftLinkData = await this.fetchGiftRedemptionData(redemptionRequest);

          if (!this.isCurrentGiftRedemptionRequest(redemptionRequest)) {
            return;
          }

          this.setState((previous) => ({ ...previous, ...giftLinkData }));
          return;
        }

        this.invalidateGiftRedemptionRequest();
        if (pageQuery && pageQuery !== 'free') {
          this.handleSignupQuery({ site: this.state.site, pageQuery });
        } else {
          this.dispatchAction('openPopup', { page, pageQuery, pageData });
        }
      }
    };
    const customTriggerSelector = '[data-portal]';
    const popupCloseClass = 'gh-portal-close';
    this.customTriggerButtons = document.querySelectorAll(customTriggerSelector) || [];
    this.customTriggerButtons.forEach((customTriggerButton) => {
      customTriggerButton.classList.add(popupCloseClass);
      // Remove any existing event listener
      customTriggerButton.removeEventListener('click', this.clickHandler);
      customTriggerButton.addEventListener('click', this.clickHandler);
    });
  }

  /** Handle portal class set on custom trigger buttons */
  handleCustomTriggerClassUpdate() {
    const popupOpenClass = 'gh-portal-open';
    const popupCloseClass = 'gh-portal-close';
    this.customTriggerButtons?.forEach((customButton) => {
      const elAddClass = this.state.showPopup ? popupOpenClass : popupCloseClass;
      const elRemoveClass = this.state.showPopup ? popupCloseClass : popupOpenClass;
      customButton.classList.add(elAddClass);
      customButton.classList.remove(elRemoveClass);
    });
  }

  startGiftRedemptionRequest(token: string): GiftRedemptionRequest {
    this._redemptionRequestId += 1;
    this.currentRedemptionToken = token;

    return {
      requestId: this._redemptionRequestId,
      token,
      hash: window.location.hash,
    };
  }

  invalidateGiftRedemptionRequest() {
    this._redemptionRequestId += 1;
    this.currentRedemptionToken = null;
  }

  isCurrentGiftRedemptionRequest({ requestId, token, hash }: GiftRedemptionRequest) {
    return (
      this._redemptionRequestId === requestId &&
      this.currentRedemptionToken === token &&
      window.location.hash === hash
    );
  }

  /** Initialize portal setup on load, fetch data and setup state*/
  async initSetup() {
    try {
      // Fetch data from API, links, preview, dev sources
      const {
        site,
        member,
        offers,
        customFields,
        page,
        showPopup,
        popupNotification,
        notification,
        notificationSequence,
        lastPage,
        pageQuery,
        pageData,
      } = await this.fetchData();
      const i18nLanguage = this.props.siteI18nEnabled
        ? this.props.locale || site.locale || 'en'
        : 'en';
      i18n.changeLanguage(i18nLanguage);

      const state = {
        site,
        member,
        offers,
        customFields,
        page,
        lastPage,
        pageQuery,
        showPopup,
        pageData,
        popupNotification,
        notification,
        notificationSequence,
        dir: i18n.dir() || 'ltr',
        action: 'init:success',
        initStatus: 'success' as const,
        locale: i18nLanguage,
      };

      this.setState(state, () => {
        this.handleSignupQuery({ site, pageQuery, member });
      });

      // Listen to preview mode changes
      this.hashHandler = () => {
        this.updateStateForPreviewLinks();
      };
      window.addEventListener('hashchange', this.hashHandler, false);

      // the signup card will ship hidden by default,
      // so we need to show it if the member is not logged in
      if (!member) {
        const formElements = document.querySelectorAll<HTMLElement>('[data-lexical-signup-form]');
        if (formElements.length > 0) {
          formElements.forEach((element) => {
            element.style.display = '';
          });
        }
      }

      this.setupRecommendationButtons();

      // avoid portal links switching to homepage (e.g. from absolute link copy/pasted from Admin)
      this.transformPortalLinksToRelative();
    } catch (e) {
      /* eslint-disable no-console */
      console.error(`[Portal] Failed to initialize:`, e);
      /* eslint-enable no-console */
      this.setState({
        action: 'init:failed',
        initStatus: 'failed',
      });
    }
  }

  /** Fetch state data from all available sources */
  async fetchData() {
    const { site: apiSiteData, member, offers } = await this.fetchApiData();
    const { site: devSiteData, ...restDevData } = this.fetchDevData();
    // The hash listener is not installed until startup finishes. The initial
    // lookup (or the parallel custom fields request) can outlast its route.
    // The hash is read once each lookup settles, as a lookup that opens no
    // page clears its own link: only a later change means the visitor moved on.
    let linkHash;
    let isManageLink = isGiftManageHash(window.location.hash);
    const readLinkData = async () => {
      const data = await this.fetchLinkData(apiSiteData, member);
      linkHash = window.location.hash;
      return data;
    };
    // Asked for beside the link data rather than after it: the account settings page is
    // drawn from these, and a member who opens it should not wait for a round trip that
    // could have been made while the page was still loading.
    let [linkData, customFields] = await Promise.all([
      readLinkData(),
      fetchMemberCustomFields({ api: this.GhostApi, member }),
    ]);
    while (
      linkData?.staleGiftRedemptionRequest ||
      linkData?.staleGiftManageRequest ||
      (linkHash !== window.location.hash &&
        (isManageLink || isGiftManageHash(window.location.hash)))
    ) {
      isManageLink = isGiftManageHash(window.location.hash);
      linkData = await readLinkData();
    }
    const { site: linkSiteData, ...restLinkData } = linkData;
    const { site: previewSiteData, ...restPreviewData } = this.fetchPreviewData();
    const { site: notificationSiteData, ...restNotificationData } = this.fetchNotificationData();
    const page = '';
    return {
      member,
      offers,
      customFields,
      page,
      site: {
        ...apiSiteData,
        ...linkSiteData,
        ...previewSiteData,
        ...notificationSiteData,
        ...devSiteData,
        plans: {
          ...(devSiteData || {}).plans,
          ...(apiSiteData || {}).plans,
          ...(previewSiteData || {}).plans,
        },
      },
      ...restDevData,
      ...restLinkData,
      ...restNotificationData,
      ...restPreviewData,
    };
  }

  /** Fetch state for Dev mode */
  fetchDevData(): StateSource {
    // Setup custom dev mode data from fixtures
    if (hasMode(['dev']) && !this.state.customSiteUrl) {
      return DEV_MODE_DATA;
    }

    // Setup test mode data
    if (hasMode(['test'])) {
      return {
        showPopup: this.props.showPopup !== undefined ? this.props.showPopup : true,
      };
    }
    return {};
  }

  /**Fetch state from Offer Preview mode query string*/
  fetchOfferQueryStrData(qs = ''): OfferPreviewState {
    const qsParams = new URLSearchParams(qs);
    const data: OfferPreviewData = {};
    // Handle the query params key/value pairs
    for (const pair of qsParams.entries()) {
      const key = pair[0];
      const value = decodeURIComponent(pair[1]);
      if (key === 'name') {
        data.name = value || '';
      } else if (key === 'code') {
        data.code = value || '';
      } else if (key === 'display_title') {
        data.display_title = value || '';
      } else if (key === 'display_description') {
        data.display_description = value || '';
      } else if (key === 'type') {
        data.type = value || '';
      } else if (key === 'cadence') {
        data.cadence = value || '';
      } else if (key === 'duration') {
        data.duration = value || '';
      } else if (key === 'duration_in_months' && !isNaN(Number(value))) {
        data.duration_in_months = Number(value);
      } else if (key === 'amount' && !isNaN(Number(value))) {
        data.amount = Number(value);
      } else if (key === 'currency') {
        data.currency = value || '';
      } else if (key === 'status') {
        data.status = value || '';
      } else if (key === 'tier_id') {
        data.tier = {
          id: value || Fixtures.offer.tier.id,
        };
      } else if (key === 'redemption_type') {
        data.redemption_type = value || 'signup';
      }
    }

    if (data.redemption_type === 'retention') {
      const previewSubscriptionId = Fixtures.member.preview?.subscriptions?.[0]?.id;

      return {
        page: 'accountPlan',
        offers: [data],
        pageData: {
          action: 'cancel',
          subscriptionId: previewSubscriptionId,
        },
      };
    }

    return {
      page: 'offer',
      pageData: data,
    };
  }

  /** Fetch state from Preview mode Query String */
  fetchQueryStrData(qs = '') {
    const qsParams = new URLSearchParams(qs);
    const data: { site: Site & { plans: NonNullable<Site['plans']> }; page?: string } = {
      site: {
        plans: {},
      },
    };

    const allowedPlans: PortalPlan[] = [];
    let portalPrices: string[] | undefined;
    let portalProducts: string[] | null = null;
    let monthlyPrice: number | undefined,
      yearlyPrice: number | undefined,
      currency: string | undefined;
    // Handle the query params key/value pairs
    for (const pair of qsParams.entries()) {
      const key = pair[0];

      // Note: this needs to be cleaned up, there is no reason why we need to double encode/decode
      const value = decodeURIComponent(pair[1]);

      if (key === 'button') {
        data.site.portal_button = parsePreviewBoolean(value);
      } else if (key === 'name') {
        data.site.portal_name = parsePreviewBoolean(value);
      } else if (key === 'signupGiftPromotion') {
        const enabled = parseBooleanQueryParam(value);
        if (enabled !== undefined) {
          data.site.portal_signup_gift_promotion = enabled;
        }
      } else if (key === 'accountGiftPromotion') {
        const enabled = parseBooleanQueryParam(value);
        if (enabled !== undefined) {
          data.site.portal_account_gift_promotion = enabled;
        }
      } else if (key === 'isFree' && JSON.parse(value)) {
        allowedPlans.push('free');
      } else if (key === 'isMonthly' && JSON.parse(value)) {
        allowedPlans.push('monthly');
      } else if (key === 'isYearly' && JSON.parse(value)) {
        allowedPlans.push('yearly');
      } else if (key === 'portalPrices') {
        portalPrices = value ? value.split(',') : [];
      } else if (key === 'portalProducts') {
        portalProducts = value ? value.split(',') : [];
      } else if (key === 'page' && value) {
        data.page = value;
      } else if (key === 'accentColor' && (value === '' || value)) {
        data.site.accent_color = value;
      } else if (key === 'buttonIcon' && value) {
        data.site.portal_button_icon = value;
      } else if (key === 'signupButtonText') {
        data.site.portal_button_signup_text = value || '';
      } else if (key === 'signupTermsHtml') {
        data.site.portal_signup_terms_html = value || '';
      } else if (key === 'signupCheckboxRequired') {
        data.site.portal_signup_checkbox_required = parsePreviewBoolean(value);
      } else if (key === 'buttonStyle' && value) {
        data.site.portal_button_style = value;
      } else if (key === 'monthlyPrice' && !isNaN(Number(value))) {
        data.site.plans.monthly = Number(value);
        monthlyPrice = Number(value);
      } else if (key === 'yearlyPrice' && !isNaN(Number(value))) {
        data.site.plans.yearly = Number(value);
        yearlyPrice = Number(value);
      } else if (key === 'currency' && value) {
        const currencyValue = value.toUpperCase();
        data.site.plans.currency = currencyValue;
        data.site.plans.currency_symbol = getCurrencySymbol(currencyValue);
        currency = currencyValue;
      } else if (key === 'disableBackground') {
        data.site.disableBackground = parsePreviewBoolean(value);
      } else if (key === 'previewTheme') {
        data.site.preview_theme = value;
      } else if (key === 'membersSignupAccess' && value) {
        data.site.members_signup_access = value;
      } else if (key === 'portalDefaultPlan' && value) {
        data.site.portal_default_plan = value;
      } else if (key === 'transistorPortalSettings' && value) {
        const settings: unknown = JSON.parse(value);
        if (!isTransistorPortalSettings(settings)) {
          throw new TypeError('Portal preview requires Transistor settings');
        }
        data.site.transistor_portal_settings = settings;
      }
    }
    data.site.portal_plans = allowedPlans;
    data.site.portal_products = portalProducts;
    if (portalPrices) {
      data.site.portal_plans = portalPrices;
    } else if (monthlyPrice && yearlyPrice && currency) {
      data.site.prices = [
        {
          id: 'monthly',
          stripe_price_id: 'dummy_stripe_monthly',
          stripe_product_id: 'dummy_stripe_product',
          active: 1,
          nickname: 'Monthly',
          currency,
          amount: monthlyPrice,
          type: 'recurring',
          interval: 'month',
        },
        {
          id: 'yearly',
          stripe_price_id: 'dummy_stripe_yearly',
          stripe_product_id: 'dummy_stripe_product',
          active: 1,
          nickname: 'Yearly',
          currency,
          amount: yearlyPrice,
          type: 'recurring',
          interval: 'year',
        },
      ];
    }

    return data;
  }

  /**Fetch state data for billing notification */
  fetchNotificationData(): StateSource {
    const { type, status, duration, autoHide, closeable }: ParsedNotification =
      NotificationParser({ billingOnly: true }) || {};
    if (type === 'stripe:billing-update') {
      if (status === 'success') {
        const popupNotification = createPopupNotification({
          type,
          status,
          duration,
          closeable,
          autoHide: autoHide ?? false,
          state: this.state,
          message: status === 'success' ? 'Billing info updated successfully' : '',
        });
        return {
          showPopup: true,
          popupNotification,
        };
      }
      return {
        showPopup: true,
      };
    }
    return {};
  }

  /** Fetch state from Portal Links */
  async fetchGiftRedemptionData(request: GiftRedemptionRequest): Promise<GiftRedemptionData> {
    const { token } = request;
    try {
      const response = await this.GhostApi.gift.fetchRedemptionData({ token });

      return {
        showPopup: true,
        notification: null,
        page: 'giftRedemption' as const,
        pageData: {
          token,
          gift: response?.gifts?.[0] || null,
        },
      };
    } catch (error) {
      // The link in the address bar may no longer be this one.
      if (!this.isCurrentGiftRedemptionRequest(request)) {
        return staleGiftRedemptionRequestResult;
      }
      removePortalLinkFromUrl();

      const errorCode: unknown =
        error && (typeof error === 'object' || typeof error === 'function')
          ? Reflect.get(error, 'code')
          : undefined;
      const notification = createNotification({
        type: 'giftRedemption:failed',
        status: 'error',
        autoHide: false,
        closeable: true,
        state: this.state,
        message: getGiftRedemptionErrorMessage({ code: errorCode }),
      });

      return {
        showPopup: false,
        pageData: null,
        notification,
        notificationSequence: notification.count,
      };
    }
  }

  /** The buyer's delivery details page, from the private link in their receipt */
  async fetchGiftManageData({ id, key }: { id: string; key: string }): Promise<LinkData> {
    const request = Symbol();
    const hash = window.location.hash;
    this.giftManageRequest = request;
    const isCurrent = () => this.giftManageRequest === request && window.location.hash === hash;
    try {
      const response = await this.GhostApi.gift.fetchManageData({ id, key });
      if (!isCurrent()) {
        return staleGiftManageRequestResult;
      }
      if (
        !response ||
        typeof response !== 'object' ||
        !('gifts' in response) ||
        !Array.isArray(response.gifts)
      ) {
        throw new TypeError('Gift management requires a gifts response');
      }
      const gift: unknown = response.gifts[0];
      if (!gift || typeof gift !== 'object' || !('state' in gift)) {
        throw new TypeError('Gift management requires a gift');
      }

      // A gift with nothing left to change (redeemed, expired, refunded)
      // opens no page: the site shows the same notice a used gift link does.
      if (gift.state === 'closed' || gift.state === 'with_buyer') {
        removePortalLinkFromUrl();
        const codes: Record<string, string | undefined> = {
          redeemed: 'GIFT_REDEEMED',
          consumed: 'GIFT_CONSUMED',
          expired: 'GIFT_EXPIRED',
          refunded: 'GIFT_REFUNDED',
        };
        const code =
          'status' in gift && typeof gift.status === 'string' ? codes[gift.status] : undefined;
        const notification = createNotification({
          type: 'giftManage:finished',
          status: 'error',
          autoHide: false,
          closeable: true,
          state: this.state,
          message: code
            ? getGiftRedemptionErrorMessage({ code }).subtitle
            : t('This link is no longer valid.'),
        });

        return {
          showPopup: false,
          pageData: null,
          notification,
          notificationSequence: notification.count,
        };
      }

      if (!isOpenGift(gift)) {
        throw new TypeError('Gift management requires delivery details');
      }
      return {
        showPopup: true,
        notification: null,
        page: 'giftManage',
        pageData: {
          id,
          key,
          hash,
          gift,
        },
      };
    } catch (error) {
      if (!isCurrent()) {
        return staleGiftManageRequestResult;
      }
      removePortalLinkFromUrl();

      // Only Ghost can say the link is wrong. A dropped connection or a server
      // error says nothing about it.
      const notification = createNotification({
        type: 'giftManage:failed',
        status: 'error',
        autoHide: false,
        closeable: true,
        state: this.state,
        message:
          error &&
          (typeof error === 'object' || typeof error === 'function') &&
          Reflect.get(error, 'code') === 'GIFT_NOT_FOUND'
            ? t('This link is no longer valid.')
            : t('Something went wrong, please try again later.'),
      });

      return {
        showPopup: false,
        pageData: null,
        notification,
        notificationSequence: notification.count,
      };
    }
  }

  async fetchLinkData(
    site: InitData['site'],
    member: Member | null | undefined,
  ): Promise<LinkData> {
    this.invalidateGiftRedemptionRequest();
    this.giftManageRequest = null;

    const siteUrl = () => {
      if (!site) {
        throw new TypeError('This Portal link requires site data');
      }
      return site.url;
    };
    const qParams = new URLSearchParams(window.location.search);

    if (qParams.get('stripe') === 'gift-purchase-success') {
      const token = qParams.get('gift_token');
      const tierId = qParams.get('gift_tier');
      const cadence = qParams.get('gift_cadence');
      const duration = Number(qParams.get('gift_duration'));
      const deliveryMethod = qParams.get('gift_delivery');
      const deliveryDateParam = qParams.get('gift_delivery_date');
      const deliveryDate = /^\d{4}-\d{2}-\d{2}$/.test(deliveryDateParam || '')
        ? deliveryDateParam
        : null;
      // Exact send instant in epoch ms; a delivery date without it means
      // the send already happened.
      const scheduledAtParam = Number(qParams.get('gift_scheduled_at'));
      const scheduledAt =
        Number.isFinite(scheduledAtParam) && scheduledAtParam > 0 ? scheduledAtParam : null;
      clearURLParams([
        'stripe',
        'gift_token',
        'gift_tier',
        'gift_cadence',
        'gift_duration',
        'gift_delivery',
        'gift_delivery_date',
        'gift_scheduled_at',
      ]);
      if (token) {
        clearGiftFormState();
        return {
          showPopup: true,
          page: 'giftSuccess',
          pageData: {
            token,
            tierId,
            cadence,
            duration:
              GIFT_DURATION_CATALOGUE.find((giftDuration) => giftDuration === duration) ?? null,
            deliveryMethod: deliveryMethod === 'email' ? 'email' : 'link',
            deliveryDate,
            scheduledAt,
          },
        };
      }
    }

    if (qParams.get('action') === 'unsubscribe') {
      // if the user is unsubscribing from a newsletter with an old unsubscribe link that we can't validate, push them to newsletter mgmt where they have to log in
      if (qParams.get('key') && qParams.get('uuid')) {
        return {
          showPopup: true,
          page: 'unsubscribe',
          pageData: {
            uuid: qParams.get('uuid'),
            key: qParams.get('key'),
            newsletterUuid: qParams.get('newsletter'),
            comments: qParams.get('comments'),
            updatesAndAnnouncements: qParams.get('updatesandannouncements'),
          },
        };
      } else {
        // any malformed unsubscribe links should simply go to email prefs
        return {
          showPopup: true,
          page: 'accountEmail',
          pageData: {
            newsletterUuid: qParams.get('newsletter'),
            action: 'unsubscribe',
            redirect: siteUrl() + '#/portal/account/newsletters',
          },
        };
      }
    }

    if (
      hasRecommendations({ site }) &&
      qParams.get('action') === 'signup' &&
      qParams.get('success') === 'true'
    ) {
      // After a successful signup, we show the recommendations if they are enabled
      return {
        showPopup: true,
        page: 'recommendations',
        pageData: {
          signup: true,
        },
      };
    }

    const [path, hashQueryString] = window.location.hash.substr(1).split('?');
    const hashQuery = new URLSearchParams(hashQueryString ?? '');
    const productMonthlyPriceQueryRegex = /^(?:(\w+?))?\/monthly$/;
    const productYearlyPriceQueryRegex = /^(?:(\w+?))?\/yearly$/;
    const offersRegex = /^offers\/(\w+?)\/?$/;
    const giftRedemptionRegex = /^\/portal\/gift\/redeem\/([^/?#]+)\/?$/;
    const linkRegex = /^\/portal\/?(?:\/(\w+(?:\/\w+)*))?\/?$/;
    const shareRegex = /^\/share\/?$/;
    const feedbackRegex = /^\/feedback\/(\w+?)\/(\w+?)\/?$/;

    const [, postId, scoreString] = path?.match(feedbackRegex) ?? [];
    if (postId && scoreString) {
      const score = parseInt(scoreString);
      if (score === 1 || score === 0) {
        // if logged in, submit feedback
        if (member || (hashQuery.get('uuid') && hashQuery.get('key'))) {
          return {
            showPopup: true,
            page: 'feedback',
            pageData: {
              uuid: hashQuery.get('uuid'),
              key: hashQuery.get('key'),
              postId,
              score,
            },
          };
        } else {
          return {
            showPopup: true,
            page: 'signin',
            pageData: {
              redirect: siteUrl() + `#/feedback/${postId}/${score}/`,
            },
          };
        }
      }
    }
    const [, id, key] = path?.match(giftManagePath) ?? [];
    if (id && key) {
      preloadGiftCardTextures(siteUrl());
      return this.fetchGiftManageData({ id, key });
    }
    const [, encodedGiftToken] = path?.match(giftRedemptionRegex) ?? [];
    if (encodedGiftToken) {
      const decodedToken = safeDecodeURIComponent(encodedGiftToken);
      if (!decodedToken) {
        return {};
      }

      preloadGiftCardTextures(siteUrl());
      const redemptionRequest = this.startGiftRedemptionRequest(decodedToken);
      const giftLinkData = await this.fetchGiftRedemptionData(redemptionRequest);

      if (!this.isCurrentGiftRedemptionRequest(redemptionRequest)) {
        return staleGiftRedemptionRequestResult;
      }

      return giftLinkData;
    }
    if (path && shareRegex.test(path)) {
      return {
        showPopup: true,
        page: 'share',
      };
    }

    const linkMatch = path?.match(linkRegex);
    if (linkMatch) {
      const [, pagePath] = linkMatch;

      const { page, pageQuery, pageData } = this.getPageFromLinkPath(pagePath) || {};

      // If user is not logged in and trying to access an account page,
      // redirect to signin with a redirect URL back to the intended page
      if (!member && page && isAccountPage({ page })) {
        return {
          showPopup: true,
          page: 'signin',
          pageData: {
            redirect: siteUrl() + `#/portal/${pagePath}/`,
          },
        };
      }

      if (page === 'gift' && !arePaidMembersEnabled({ site })) {
        removePortalLinkFromUrl();

        return {};
      }

      // sites without gifts show a message instead of the gift card
      if (page === 'gift' && signupAccessAllowsGifts({ site })) {
        preloadGiftCardTextures(siteUrl());
      }

      const lastPage = page === 'accountPlan' || page === 'accountProfile' ? 'accountHome' : null;
      const showPopup =
        pageQuery === 'monthly' ||
        pageQuery === 'yearly' ||
        productMonthlyPriceQueryRegex.test(pageQuery ?? '') ||
        productYearlyPriceQueryRegex.test(pageQuery ?? '') ||
        offersRegex.test(pageQuery ?? '')
          ? false
          : true;

      // External callers (e.g. comments-ui) can request a post-sign-in redirect
      // via #/portal/signin?redirect=<url>. Passed through unvalidated — the
      // members middleware only honours same-site redirects at magic-link exchange.
      const requestedRedirect = hashQuery.get('redirect');
      const resolvedPageData =
        page === 'signin' && requestedRedirect
          ? { ...(pageData || {}), redirect: requestedRedirect }
          : pageData;

      return {
        showPopup,
        ...(page ? { page } : {}),
        ...(pageQuery ? { pageQuery } : {}),
        ...(resolvedPageData ? { pageData: resolvedPageData } : {}),
        ...(lastPage ? { lastPage } : {}),
      };
    }
    return {};
  }

  /** Fetch state from Preview mode */
  fetchPreviewData(): StateSource {
    const [, qs] = window.location.hash.substr(1).split('?');
    if (hasMode(['preview'])) {
      let data: StateSource = {};
      try {
        if (hasMode(['offerPreview'])) {
          data = this.fetchOfferQueryStrData(qs);
        } else {
          data = this.fetchQueryStrData(qs);
        }
      } catch (error) {
        Sentry.captureException(error);
        return {};
      }
      return {
        ...data,
        showPopup: true,
      };
    }
    return {};
  }

  /* Get the accent color from data attributes */
  getColorOverride() {
    const scriptTag = document.querySelector<GhostScriptElement>('script[data-ghost]');
    if (scriptTag && scriptTag.dataset.accentColor) {
      return scriptTag.dataset.accentColor;
    }
    return false;
  }

  /** Fetch site, member session data and member offers with Ghost Apis  */
  async fetchApiData(): Promise<Partial<InitData>> {
    const { siteUrl, customSiteUrl, apiUrl, apiKey } = this.props;
    try {
      this.GhostApi = this.props.api || setupGhostApi({ siteUrl, apiUrl, apiKey });
      const { site, member, offers } = await this.GhostApi.init();

      const colorOverride = this.getColorOverride();
      if (colorOverride) {
        if (!site) {
          throw new TypeError('Site data is required to override its accent color');
        }
        site.accent_color = colorOverride;
      }

      this.setupFirstPromoter({ site, member });
      this.setupSentry({ site });
      return { site, member, offers };
    } catch (e) {
      if (hasMode(['dev', 'test'], { customSiteUrl })) {
        return {};
      }

      throw e;
    }
  }

  /** Setup Sentry */
  setupSentry({ site }: { site: InitData['site'] }) {
    if (hasMode(['test'])) {
      return;
    }
    if (!site) {
      throw new TypeError('Site data is required to configure Sentry');
    }
    const {
      portal_sentry: portalSentry,
      portal_version: portalVersion,
      version: ghostVersion,
    } = site;
    const appVersion = REACT_APP_VERSION || portalVersion;
    const releaseTag = `portal@${appVersion}|ghost@${ghostVersion}`;
    if (portalSentry && portalSentry.dsn) {
      Sentry.init({
        dsn: portalSentry.dsn,
        environment: portalSentry.env || 'development',
        release: releaseTag,
        beforeSend: (event) => {
          if (isSentryEventAllowed({ event })) {
            return event;
          }
          return null;
        },
        allowUrls: [/https?:\/\/((www)\.)?unpkg\.com\/@tryghost\/portal/],
      });
    }
  }

  /** Setup Firstpromoter script */
  setupFirstPromoter({ site, member }: { site: InitData['site']; member: Member | null }) {
    if (hasMode(['test'])) {
      return;
    }
    const firstPromoterId = getFirstpromoterId({ site });
    let siteDomain = getSiteDomain({ site });
    // Replace any leading subdomain and prefix the siteDomain with
    // a `.` to allow the FPROM cookie to be accessible across all subdomains
    // or the root.
    siteDomain = siteDomain?.replace(/^(\S*\.)?(\S*\.\S*)$/i, '.$2');

    if (firstPromoterId && siteDomain) {
      const fpScript = document.createElement('script');
      fpScript.type = 'text/javascript';
      fpScript.async = !0;
      fpScript.src = 'https://cdn.firstpromoter.com/fprom.js';
      const onLoad = () => {
        const _t = 'readyState' in fpScript ? fpScript.readyState : undefined;
        if (!_t || 'complete' === _t || 'loaded' === _t) {
          try {
            if (!window.$FPROM) {
              return;
            }
            window.$FPROM.init(firstPromoterId, siteDomain);
            if (member && isRecentMember({ member })) {
              const email = member.email;
              const uid = member.uuid;
              if (window.$FPROM) {
                window.$FPROM.trackSignup({ email, uid });
              } else {
                const _fprom = window._fprom || [];
                window._fprom = _fprom;
                _fprom.push(['event', 'signup']);
                _fprom.push(['email', email]);
                _fprom.push(['uid', uid]);
              }
            }
          } catch (err) {
            // Log FP tracking failure
          }
        }
      };
      fpScript.onload = onLoad;
      Object.assign(fpScript, { onreadystatechange: onLoad });
      const firstScript = document.getElementsByTagName('script')[0];
      if (firstScript && firstScript.parentNode) {
        firstScript.parentNode.insertBefore(fpScript, firstScript);
      }
    }
  }

  /** Handle actions from across App and update App state */
  async dispatchAction<Name extends ActionName>(
    action: Name,
    ...[data]: ActionArguments<Name>
  ): Promise<ActionResult | undefined> {
    clearTimeout(this.timeoutId);
    // Opening a page leaves the hash alone, so a pending delivery details
    // lookup would otherwise still count as current and replace it.
    if (action === 'openPopup') {
      this.giftManageRequest = null;
    }
    this.setState({
      action: `${action}:running`,
      actionErrorMessage: null,
    });
    try {
      const updatedState = await ActionHandler({
        action,
        data,
        state: this.state,
        api: this.GhostApi,
      });
      this.setState((previous) => ({ ...previous, ...updatedState }));

      /** Reset action state after short timeout if not failed*/
      if (updatedState && updatedState.action && !updatedState.action.includes(':failed')) {
        this.timeoutId = setTimeout(() => {
          this.setState({
            action: '',
          });
        }, 2000);
      }
      return updatedState;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`[Portal] Failed to dispatch action: ${action}`, error);

      if (data && data.throwErrors) {
        throw error;
      }

      const popupNotification = createPopupNotification({
        type: `${action}:failed`,
        autoHide: true,
        closeable: true,
        status: 'error',
        state: this.state,
        meta: {
          error,
        },
      });
      this.setState({
        action: `${action}:failed`,
        actionErrorMessage: chooseBestErrorMessage(
          error,
          t(
            'An unexpected error occured. Please try again or <a>contact support</a> if the error persists.',
          ),
        ),
        popupNotification,
      });
      return undefined;
    }
  }

  /**Handle state update for preview url and Portal Link changes */
  async updateStateForPreviewLinks() {
    if (this.state.page === 'giftManage' && this.state.pageData?.hash !== window.location.hash) {
      this.setState({ showPopup: false, page: null, pageData: null, lastPage: null });
    }
    const { site: previewSite, ...restPreviewData } = this.fetchPreviewData();
    if (!this.state.site) {
      return;
    }
    const linkData = await this.fetchLinkData(this.state.site, this.state.member);
    if (linkData?.staleGiftRedemptionRequest || linkData?.staleGiftManageRequest) {
      return;
    }

    const { site: linkSite, ...restLinkData } = linkData;
    const isLeavingGiftPage = this.state.page === 'gift' && restLinkData.page !== 'gift';
    if (isLeavingGiftPage) {
      clearGiftFormState();
    }
    const shouldCloseGiftPopup = isLeavingGiftPage && !restLinkData.page;

    const updatedState = {
      site: {
        ...this.state.site,
        ...(linkSite || {}),
        ...(previewSite || {}),
        plans: {
          ...(this.state.site && this.state.site.plans),
          ...(linkSite || {}).plans,
          ...(previewSite || {}).plans,
        },
      },
      ...restLinkData,
      ...restPreviewData,
      ...(shouldCloseGiftPopup ? { showPopup: false, lastPage: null } : {}),
    };
    this.handleSignupQuery({ site: updatedState.site, pageQuery: updatedState.pageQuery });
    this.setState((previous) => ({ ...previous, ...updatedState }));
  }

  /** Handle Portal offer urls */
  async handleOfferQuery({
    site,
    offerId,
    member = this.state.member,
  }: {
    site: Site | null | undefined;
    offerId: string;
    member?: Member | null | undefined;
  }) {
    removePortalLinkFromUrl();

    const isEligibleMember = !isPaidMember({ member }) || isComplimentaryMember({ member });

    if (!isEligibleMember) {
      const notification = createNotification({
        type: 'offer:failed',
        status: 'error',
        autoHide: false,
        closeable: true,
        state: this.state,
        message: t('You already have an active subscription.'),
      });

      await this.dispatchAction('closePopup');
      this.setState({
        notification,
        notificationSequence: notification.count,
      });
      return;
    }

    try {
      const offerData = await this.GhostApi.site.offer({ offerId });
      const offer = offerData?.offers[0];

      if (!offer || !offer.tier) {
        return;
      }

      // Retention offers are only triggered during a member cancellation flow - they cannot be accessed via an offer link
      if (isRetentionOffer({ offer })) {
        return;
      }

      if (!isActiveOffer({ site, offer })) {
        return;
      }

      this.dispatchAction('openPopup', {
        page: 'offer',
        pageData: offer,
      });
    } catch (e) {
      // ignore invalid portal url
    }
  }

  /** Handle direct signup link for a price */
  handleSignupQuery({
    site,
    pageQuery,
    member,
  }: {
    site: Site | null | undefined;
    pageQuery: string | undefined;
    member?: Member | null | undefined;
  }) {
    const offerQueryRegex = /^offers\/(\w+?)\/?$/;
    let priceId: string | null | undefined = pageQuery;
    const [, offerId] = (pageQuery || '').match(offerQueryRegex) ?? [];
    if (offerId) {
      this.handleOfferQuery({ site, offerId, member });
      return;
    }
    if (getPriceIdFromPageQuery({ site, pageQuery })) {
      priceId = getPriceIdFromPageQuery({ site, pageQuery });
    }
    const queryPrice = getQueryPrice({ site, priceId });
    if (pageQuery && pageQuery !== 'free') {
      removePortalLinkFromUrl();
      const plan = (typeof queryPrice === 'object' && queryPrice?.id) || priceId;
      if (plan !== 'free') {
        this.dispatchAction('openPopup', {
          page: 'loading',
        });
      }
      const productCadence = getProductCadenceFromPrice({ site, priceId: plan });
      if (!productCadence || !plan) {
        throw new TypeError('A Portal signup link requires a plan and product cadence');
      }
      const { tierId, cadence } = productCadence;
      this.dispatchAction('signup', { plan, tierId, cadence });
    }
  }

  /**Get Portal page from Link/Data-attribute path*/
  getPageFromLinkPath(path: string | undefined): LinkPathData | null {
    const customPricesSignupRegex = /^signup\/?(?:\/(\w+?))?\/?$/;
    const customMonthlyProductSignup = /^signup\/?(?:\/(\w+?))\/monthly\/?$/;
    const customYearlyProductSignup = /^signup\/?(?:\/(\w+?))\/yearly\/?$/;
    const customOfferRegex = /^offers\/(\w+?)\/?$/;
    const giftRedemptionRegex = /^gift\/redeem\/([^/?#]+)\/?$/;

    if (path === undefined || path === '') {
      return {
        page: 'default',
      };
    }

    const [, encodedGiftToken] = path.match(giftRedemptionRegex) ?? [];
    if (encodedGiftToken) {
      const decodedToken = safeDecodeURIComponent(encodedGiftToken);
      if (!decodedToken) {
        return null;
      }

      return {
        page: 'giftRedemption',
        pageData: {
          token: decodedToken,
        },
      };
    }
    if (customOfferRegex.test(path)) {
      return {
        pageQuery: path,
      };
    }
    if (path === 'signup') {
      return {
        page: 'signup',
      };
    }
    const [, monthlyProductId] = path.match(customMonthlyProductSignup) ?? [];
    if (monthlyProductId) {
      return {
        page: 'signup',
        pageQuery: `${monthlyProductId}/monthly`,
      };
    }
    const [, yearlyProductId] = path.match(customYearlyProductSignup) ?? [];
    if (yearlyProductId) {
      return {
        page: 'signup',
        pageQuery: `${yearlyProductId}/yearly`,
      };
    }
    const customPricesSignupMatch = path.match(customPricesSignupRegex);
    if (customPricesSignupMatch) {
      const [, pageQuery] = customPricesSignupMatch;
      return {
        page: 'signup',
        pageQuery,
      };
    }
    if (path === 'signup/free') {
      return {
        page: 'signup',
        pageQuery: 'free',
      };
    } else if (path === 'signup/monthly') {
      return {
        page: 'signup',
        pageQuery: 'monthly',
      };
    } else if (path === 'signup/yearly') {
      return {
        page: 'signup',
        pageQuery: 'yearly',
      };
    } else if (path === 'signin') {
      return {
        page: 'signin',
      };
    } else if (path === 'account') {
      return {
        page: 'accountHome',
      };
    } else if (path === 'account/plans') {
      return {
        page: 'accountPlan',
      };
    } else if (path === 'account/profile') {
      return {
        page: 'accountProfile',
      };
    } else if (path === 'account/newsletters') {
      return {
        page: 'accountEmail',
      };
    } else if (path === 'support') {
      return {
        page: 'support',
      };
    } else if (path === 'support/success') {
      return {
        page: 'supportSuccess',
      };
    } else if (path === 'support/error') {
      return {
        page: 'supportError',
      };
    } else if (path === 'recommendations') {
      return {
        page: 'recommendations',
        pageData: {
          signup: false,
        },
      };
    } else if (path === 'gift') {
      return {
        page: 'gift',
        pageData: {
          giftStep: 'plan',
        },
      };
    } else if (path === 'gift/delivery') {
      return {
        page: 'gift',
        pageData: {
          giftStep: 'delivery',
        },
      };
    } else if (path === 'share') {
      return {
        page: 'share',
      };
    } else if (path === 'account/newsletters/help') {
      return {
        page: 'emailReceivingFAQ',
        pageData: {
          direct: true,
        },
      };
    } else if (path === 'account/newsletters/disabled') {
      return {
        page: 'emailSuppressionFAQ',
        pageData: {
          direct: true,
        },
      };
    }

    return {
      page: 'default',
    };
  }

  /**Get Accent color from site data*/
  getAccentColor() {
    const { accent_color: accentColor } = this.state.site || {};
    return validateHexColor(accentColor);
  }

  getRetentionPreviewMember({
    site,
    offers,
  }: {
    site: Site | null;
    offers: Offer[] | undefined;
  }): Member {
    const retentionOffer = (offers || []).find((offer) => isRetentionOffer({ offer }));
    const productId = retentionOffer?.tier?.id;
    const product = productId ? getProductFromId({ site, productId }) : null;
    const price =
      product && retentionOffer
        ? retentionOffer.cadence === 'year'
          ? product.yearlyPrice
          : product.monthlyPrice
        : null;
    const previewMember = Fixtures.member.preview;
    const previewSubscription = previewMember?.subscriptions?.[0];

    if (!previewSubscription?.price || !product || !price) {
      return previewMember;
    }

    return {
      ...previewMember,
      subscriptions: [
        {
          ...previewSubscription,
          plan: {
            ...previewSubscription.plan,
            amount: price.amount,
            interval: price.interval,
            currency: price.currency.toUpperCase(),
          },
          price: {
            ...previewSubscription.price,
            price_id: price.id,
            amount: price.amount,
            interval: price.interval,
            currency: price.currency,
            product: {
              ...previewSubscription.price?.product,
              product_id: product.id,
            },
          },
          tier: { id: product.id, name: product.name },
        },
      ],
    };
  }

  /**Get final page set in App context from state data*/
  getContextPage({
    site,
    page,
    member,
  }: {
    site: Site | null;
    page: AppState['page'];
    member: Member | null | undefined;
  }) {
    /**Set default page based on logged-in status */
    if (!page || page === 'default') {
      const loggedOutPage =
        isInviteOnly({ site }) || !hasAvailablePrices({ site }) ? 'signin' : 'signup';
      page = member ? 'accountHome' : loggedOutPage;
    }

    return getActivePage({ page });
  }

  /**Get final member set in App context from state data*/
  getContextMember({
    site,
    page,
    member,
    offers,
    pageData,
    customSiteUrl,
  }: Pick<AppState, 'site' | 'page' | 'member' | 'offers' | 'pageData' | 'customSiteUrl'>) {
    if (hasMode(['dev', 'preview'], { customSiteUrl })) {
      /** Use dummy member(free or paid) for account pages in dev/preview mode*/
      if (page && (isAccountPage({ page }) || isOfferPage({ page }))) {
        if (hasMode(['dev'], { customSiteUrl })) {
          return member || Fixtures.member.free;
        } else if (hasMode(['preview'])) {
          if (page === 'accountPlan' && pageData?.action === 'cancel') {
            return this.getRetentionPreviewMember({ site, offers });
          }

          return Fixtures.member.preview;
        } else {
          return Fixtures.member.paid;
        }
      }

      /** Ignore member for non-account pages in dev/preview mode*/
      return null;
    }
    return member;
  }

  /**Get final App level context from App state*/
  getContextFromState() {
    const {
      site,
      member,
      offers,
      action,
      actionErrorMessage,
      page,
      lastPage,
      showPopup,
      pageQuery,
      pageData,
      popupNotification,
      notification,
      customSiteUrl,
      dir,
      scrollbarWidth,
      otcRef,
      inboxLinks,
      customFields,
      fieldErrors,
    } = this.state;
    if (!site) {
      throw new Error('Portal context is available after the site loads');
    }
    const contextPage = this.getContextPage({ site, page, member });
    const contextMember = this.getContextMember({
      site,
      page: contextPage,
      member,
      offers,
      pageData,
      customSiteUrl,
    });
    return {
      api: this.GhostApi,
      site,
      offers,
      action,
      actionErrorMessage,
      brandColor: this.getAccentColor(),
      page: contextPage,
      pageQuery,
      pageData,
      member: contextMember,
      customFields,
      fieldErrors,
      lastPage,
      showPopup,
      popupNotification,
      notification,
      customSiteUrl,
      dir,
      scrollbarWidth,
      otcRef,
      inboxLinks,
      doAction: (_action, ...args) => this.dispatchAction(_action, ...args),
    } satisfies PortalContext;
  }

  getRecommendationButtons() {
    const customTriggerSelector = '[data-recommendation]';
    return document.querySelectorAll(customTriggerSelector) || [];
  }

  /** Setup click tracking for recommendation buttons */
  setupRecommendationButtons() {
    // Handler for custom buttons
    const clickHandler = (event: Event) => {
      // Send beacons for recommendation clicks
      const target = event.currentTarget;
      if (!(target instanceof Element)) {
        return;
      }
      const recommendationId = target.getAttribute('data-recommendation');

      if (recommendationId) {
        this.dispatchAction('trackRecommendationClicked', {
          recommendationId,
          // eslint-disable-next-line no-console
        }).catch(console.error);
      } else {
        // eslint-disable-next-line no-console
        console.warn('[Portal] Invalid usage of data-recommendation attribute');
      }
    };

    const elements = this.getRecommendationButtons();
    for (const element of elements) {
      element.addEventListener('click', clickHandler, { passive: true });
    }
  }

  /**
   * Transform any portal links to use relative paths
   *
   * Prevents unwanted/unnecessary switches to the home page when opening the
   * portal. Especially useful for copy/pasted links from Admin screens.
   */
  transformPortalLinksToRelative() {
    document
      .querySelectorAll<HTMLAnchorElement>('a[href*="#/portal"], a[href*="#/share"]')
      .forEach(transformPortalAnchorToRelative);
  }

  override render() {
    if (this.state.initStatus === 'success') {
      return (
        <SentryErrorBoundary site={this.state.site}>
          <AppContext.Provider value={this.getContextFromState()}>
            <PopupModal />
            <TriggerButton />
            <Notification />
          </AppContext.Provider>
        </SentryErrorBoundary>
      );
    }
    return null;
  }
}
