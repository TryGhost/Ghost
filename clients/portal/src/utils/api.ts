import { HumanReadableError } from './errors';
import { fetchWithEdgeChallenge } from './edge-challenge';
import { transformApiSiteData, transformApiTiersData, getUrlHistory } from './helpers';
import type { ListedCustomField } from './custom-fields';
import type { Answers } from './tier-requirements';
import type { Member, MemberNewsletterPreferences } from '../types/member';
import type { ApiOffer } from '../types/offer';
import type { Newsletter, Site } from '../types/site';
import type { PendingPayment } from './pending-payment';

function readProperty(value: unknown, key: string): unknown {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
    ? Reflect.get(value, key)
    : undefined;
}

/** The members API client `setupGhostApi` builds. */
export type GhostApi = ReturnType<typeof setupGhostApi>;

/** A gift as the members API's gift redemption endpoints describe it. Dates are ISO strings. */
export type GiftRedemption = {
  token: string;
  cadence: 'month' | 'year';
  duration: number;
  currency: string;
  amount: number;
  buyer_name: string | null;
  recipient_name: string | null;
  recipient_email: string | null;
  message: string | null;
  expires_at: string;
  consumes_at: string | null;
  tier: { id: string; name: string; description: string | null; benefits: string[] };
};

/** A site the publisher recommends, as the Content API's `recommendations` endpoint lists it. */
export type Recommendation = {
  id: string;
  title: string;
  url: string;
  description: string | null;
  favicon: string | null;
  featured_image: string | null;
  one_click_subscribe: boolean;
};

/** What a magic link response offers for opening the member's inbox. */
export type InboxLinks = {
  desktop: string;
  android: string;
  provider: 'gmail' | 'yahoo' | 'outlook' | 'proton' | 'icloud' | 'hey' | 'aol' | 'mailru';
};

/** A tier as the Content API's `tiers` endpoint lists it. */
type ApiTier = Parameters<typeof transformApiTiersData>[0]['tiers'][number];

/** A newsletter as a signup names it: by id, or by name from a form's inputs. */
type NewsletterRef = Partial<Pick<Newsletter, 'id' | 'name'>>;

export type SetupGhostApiOptions = {
  siteUrl?: string | undefined;
  apiUrl?: string | undefined;
  apiKey?: string | undefined;
};

type RequestOptions = {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  credentials?: RequestCredentials | undefined;
  body?: string | undefined;
  edgeChallenge?: boolean;
};

/**
 * What a Stripe checkout, update or billing portal session request answers with: a URL to go to,
 * or a session for Stripe.js to open.
 */
export type StripeSessionResponse = {
  url?: string;
  publicKey?: string;
  sessionId?: string;
};

export type FeedbackOptions = {
  /** With `key`, identifies a member who is not signed in. */
  uuid?: string | null | undefined;
  key?: string | null | undefined;
  postId?: string | undefined;
  score?: number | undefined;
};

export type UpdateMemberOptions = {
  name?: string | undefined;
  subscribed?: boolean | undefined;
  newsletters?: Array<Pick<Newsletter, 'id'>> | undefined;
  enableCommentNotifications?: boolean | undefined;
  enableUpdatesAndAnnouncements?: boolean | undefined;
  metafields?: Record<string, Record<string, unknown>> | undefined;
};

export type SendMagicLinkOptions = {
  email?: string | undefined;
  emailType?: string | undefined;
  labels?: string[] | undefined;
  name?: string | null | undefined;
  oldEmail?: string | undefined;
  newsletters?: NewsletterRef[] | undefined;
  redirect?: string | undefined;
  integrityToken?: string | undefined;
  phonenumber?: string | undefined;
  customUrlHistory?: unknown[] | undefined;
  token?: string | null | undefined;
  giftToken?: string | null | undefined;
  autoRedirect?: boolean | undefined;
  includeOTC?: boolean | undefined;
};

export type MagicLinkResponse = {
  success?: boolean;
  inboxLinks?: InboxLinks;
  otc_ref?: string;
};

export type VerifyOTCOptions = {
  otc: string;
  otcRef: string;
  redirect?: string | undefined;
  integrityToken?: string | undefined;
};

export type VerifyOTCResponse = {
  redirectUrl?: string;
  errors?: Array<{ message?: string }>;
};

export type UpdateNewslettersOptions = {
  uuid: string | null | undefined;
  key: string | null | undefined;
  newsletters?: Array<Pick<Newsletter, 'id'>> | undefined;
  enableCommentNotifications?: boolean | undefined;
  enableUpdatesAndAnnouncements?: boolean | undefined;
};

export type CheckoutPlanOptions = {
  plan?: string | null | undefined;
  tierId?: string | undefined;
  cadence?: string | undefined;
  cancelUrl?: string | undefined;
  successUrl?: string | undefined;
  email?: string | undefined;
  name?: string | undefined;
  offerId?: string | undefined;
  newsletters?: NewsletterRef[] | undefined;
  metadata?: Record<string, unknown> | undefined;
};

export type CheckoutGiftOptions = {
  tierId?: string | undefined;
  cadence?: string | undefined;
  /** In months or years, by the cadence. Sent instead of the cadence when set. */
  duration?: number | undefined;
  email?: string | undefined;
  deliveryMethod?: 'email' | 'link' | undefined;
  recipientEmail?: string | undefined;
  recipientName?: string | undefined;
  buyerName?: string | undefined;
  personalMessage?: string | undefined;
  deliveryDate?: string | undefined;
};

export type CheckoutDonationOptions = {
  successUrl?: string | undefined;
  cancelUrl?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  personalNote?: string | undefined;
};

export type EditBillingOptions = {
  successUrl?: string | undefined;
  cancelUrl?: string | undefined;
  subscriptionId?: string | undefined;
};

export type ManageBillingOptions = {
  returnUrl?: string | undefined;
  subscriptionId?: string | undefined;
};

export type UpdateSubscriptionOptions = {
  subscriptionId: string;
  planName?: string | undefined;
  tierId?: string | undefined;
  cadence?: string | undefined;
  planId?: string | undefined;
  smartCancel?: boolean | undefined;
  cancelAtPeriodEnd?: boolean | undefined;
  cancellationReason?: string | undefined;
  /** The member's answers to what the new tier requires, by port. */
  answers?: Answers | undefined;
};

/** What `api.init` loads. `site` is what `transformApiSiteData` returns. */
export type InitData = {
  site: Site | null | undefined;
  member: Member | null;
  offers: ApiOffer[];
};

/** The members API client `setupGhostApi` builds. */
export type GhostApiClient = {
  site: {
    read(): Promise<unknown>;
    newsletters(): Promise<{ newsletters: Newsletter[] }>;
    tiers(): Promise<{ tiers: ApiTier[] }>;
    settings(): Promise<{ settings: Site }>;
    offer(options: { offerId: string }): Promise<{ offers: ApiOffer[] }>;
    recommendations(options?: {
      limit?: number | undefined;
    }): Promise<{ recommendations: Recommendation[] }>;
  };
  feedback: {
    add(options: FeedbackOptions): Promise<unknown>;
  };
  gift: {
    fetchRedemptionData(options: { token: string }): Promise<{ gifts: GiftRedemption[] }>;
    redeem(options: { token: string | null | undefined }): Promise<{ gifts: GiftRedemption[] }>;
    fetchManageData(options: { id: string; key: string }): Promise<unknown>;
    updateDelivery(options: {
      id: string;
      key: string;
      changes: { recipient_email?: string; delivery_date?: string; send_now?: true };
    }): Promise<unknown>;
  };
  recommendations: {
    trackClicked(options: { recommendationId: string }): void;
    trackSubscribed(options: { recommendationId: string }): void;
  };
  member: {
    /** The member's session token, or null when nobody is signed in. */
    identity(): Promise<string | null>;
    sessionData(): Promise<Member | null>;
    customFields(): Promise<ListedCustomField[]>;
    update(options: UpdateMemberOptions): Promise<Member>;
    deleteSuppression(): Promise<boolean>;
    getIntegrityToken(): Promise<string>;
    sendMagicLink(options: SendMagicLinkOptions): Promise<MagicLinkResponse>;
    verifyOTC(options: VerifyOTCOptions): Promise<VerifyOTCResponse>;
    signout(all?: boolean): Promise<string>;
    newsletters(options: {
      uuid: string | null | undefined;
      key: string | null | undefined;
    }): Promise<MemberNewsletterPreferences | null>;
    updateNewsletters(options: UpdateNewslettersOptions): Promise<MemberNewsletterPreferences>;
    updateEmailAddress(options: { email: string }): Promise<string>;
    checkoutPlan(options?: CheckoutPlanOptions): Promise<void>;
    continueGiftCheckout(): Promise<void>;
    checkoutGift(options?: CheckoutGiftOptions): Promise<void>;
    checkoutDonation(options?: CheckoutDonationOptions): Promise<StripeSessionResponse>;
    editBilling(options?: EditBillingOptions): Promise<void>;
    manageBilling(options?: ManageBillingOptions): Promise<void>;
    /** The payment a change waits on, or null once the change is made. */
    updateSubscription(options: UpdateSubscriptionOptions): Promise<PendingPayment | null>;
    offers(): Promise<{ offers: ApiOffer[] }>;
    applyOffer(options: { offerId: string | undefined; subscriptionId: string }): Promise<boolean>;
  };
  init(): Promise<InitData>;
};

function setupGhostApi({ siteUrl = window.location.origin, apiUrl, apiKey }: SetupGhostApiOptions) {
  const apiPath = 'members/api';

  function endpointFor({ resource }: { resource: string }): string {
    return `${siteUrl.replace(/\/$/, '')}/${apiPath}/${resource}/`;
  }

  function contentEndpointFor({
    resource,
    params = {},
  }: {
    resource: string;
    params?: Record<string, string | number>;
  }) {
    if (apiUrl && apiKey) {
      const searchParams = new URLSearchParams({
        ...params,
        key: apiKey,
      });
      return `${apiUrl.replace(/\/$/, '')}/${resource}/?${searchParams.toString()}`;
    }
    return '';
  }

  function makeRequest({
    url,
    method = 'GET',
    headers = {},
    credentials = undefined,
    body = undefined,
    edgeChallenge = false,
  }: RequestOptions) {
    const options: RequestInit = {
      method,
      headers,
      ...(credentials === undefined ? {} : { credentials }),
      ...(body === undefined ? {} : { body }),
    };
    return edgeChallenge ? fetchWithEdgeChallenge(url, options) : fetch(url, options);
  }
  const siteApi: GhostApiClient['site'] = {
    read() {
      const url = endpointFor({ resource: 'site' });
      return makeRequest({
        url,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      }).then(function (res) {
        if (res.ok) {
          return res.json();
        } else {
          throw new Error('Failed to fetch site data');
        }
      });
    },

    newsletters() {
      const url = contentEndpointFor({ resource: 'newsletters', params: { limit: 100 } });
      return makeRequest({
        url,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      }).then(function (res) {
        if (res.ok) {
          return res.json();
        } else {
          throw new Error('Failed to fetch site data');
        }
      });
    },

    tiers() {
      const url = contentEndpointFor({
        resource: 'tiers',
        params: { limit: 100, include: 'monthly_price,yearly_price,benefits,requirements' },
      });
      return makeRequest({
        url,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      }).then(function (res) {
        if (res.ok) {
          return res.json();
        } else {
          throw new Error('Failed to fetch site data');
        }
      });
    },

    settings() {
      const url = contentEndpointFor({ resource: 'settings' });
      return makeRequest({
        url,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      }).then(function (res) {
        if (res.ok) {
          return res.json();
        } else {
          throw new Error('Failed to fetch site data');
        }
      });
    },

    offer({ offerId }) {
      const url = contentEndpointFor({ resource: `offers/${offerId}` });
      return makeRequest({
        url,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      }).then(function (res) {
        if (res.ok) {
          return res.json();
        } else {
          throw new Error('Failed to fetch offer data');
        }
      });
    },

    recommendations({ limit = 100 } = { limit: 100 }) {
      const url = contentEndpointFor({ resource: 'recommendations', params: { limit } });
      return makeRequest({
        url,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      }).then(function (res) {
        if (res.ok) {
          return res.json();
        } else {
          throw new Error('Failed to fetch recommendations');
        }
      });
    },
  };

  const feedbackApi: GhostApiClient['feedback'] = {
    async add({ uuid, key, postId, score }) {
      let url = endpointFor({ resource: 'feedback' });
      if (uuid && key) {
        // only necessary if not logged in, and both are required if so
        url = url + `?uuid=${uuid}&key=${key}`;
      }
      const body = {
        feedback: [
          {
            post_id: postId,
            score,
          },
        ],
      };
      const res = await makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      });
      if (res.ok) {
        return res.json();
      } else {
        throw (
          (await HumanReadableError.fromApiResponse(res)) ?? new Error('Failed to save feedback')
        );
      }
    },
  };

  const handleGiftResponse = async (res: Response, fallbackMessage: string) => {
    if (res.ok) {
      return res.json();
    }

    const humanError = await HumanReadableError.fromApiResponse(res);
    if (humanError) {
      throw humanError;
    }

    throw new Error(fallbackMessage);
  };

  // The delivery details page relies on these fields, so a successful reply
  // without them (an empty body from a proxy, say) fails like a dropped
  // connection instead of showing a blank page or a save that didn't happen.
  const readBuyerGiftResponse = (json: unknown, fallbackMessage: string) => {
    const gifts = readProperty(json, 'gifts');
    const gift: unknown = Array.isArray(gifts) ? gifts[0] : undefined;
    const state = readProperty(gift, 'state');
    const recipientEmail = readProperty(gift, 'recipient_email');
    const isFinished =
      (state === 'closed' || state === 'with_buyer') &&
      typeof readProperty(gift, 'status') === 'string';
    const isOpen =
      typeof state === 'string' &&
      ['scheduled', 'sending', 'sent', 'bounced', 'failed'].includes(state) &&
      ['id', 'tier_name', 'today', 'max_delivery_date'].every(
        (field) => typeof readProperty(gift, field) === 'string',
      ) &&
      (typeof recipientEmail === 'string' || recipientEmail === null);
    if (!isFinished && !isOpen) {
      throw new Error(fallbackMessage);
    }
    return json;
  };

  const giftApi: GhostApiClient['gift'] = {
    async fetchRedemptionData({ token }) {
      const url = endpointFor({
        resource: `gifts/${encodeURIComponent(token)}/redeem`,
      });
      const res = await makeRequest({
        url,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
      });

      return handleGiftResponse(res, 'Failed to load gift data');
    },

    async redeem({ token }) {
      const url = endpointFor({
        resource: `gifts/${encodeURIComponent(String(token))}/redeem`,
      });
      const res = await makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({}),
      });

      return handleGiftResponse(res, 'Failed to redeem gift');
    },

    // The buyer's private delivery details link, from a scheduled gift's receipt
    async fetchManageData({ id, key }) {
      const url = endpointFor({
        resource: `gifts/manage/${encodeURIComponent(id)}/${encodeURIComponent(key)}`,
      });
      const res = await makeRequest({
        url,
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
      });

      return readBuyerGiftResponse(
        await handleGiftResponse(res, 'Failed to load gift data'),
        'Failed to load gift data',
      );
    },

    // Field errors keep the field they belong to, so the page can show them there,
    // and the code tells a gift that can't be changed from a save to try again.
    async updateDelivery({ id, key, changes }) {
      const url = endpointFor({
        resource: `gifts/manage/${encodeURIComponent(id)}/${encodeURIComponent(key)}`,
      });
      const res = await makeRequest({
        url,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify({ gifts: [changes] }),
      });
      const json: unknown = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errors = readProperty(json, 'errors');
        const apiError: unknown = Array.isArray(errors) ? errors[0] : undefined;
        const message =
          readProperty(apiError, 'context') ||
          readProperty(apiError, 'message') ||
          'Failed to update gift';
        const error = Object.assign(new Error(String(message)), {
          property: readProperty(apiError, 'property') || null,
          code: readProperty(apiError, 'code') || null,
        });
        throw error;
      }
      return readBuyerGiftResponse(json, 'Failed to update gift');
    },
  };

  const recommendationsApi: GhostApiClient['recommendations'] = {
    trackClicked({ recommendationId }) {
      const url = endpointFor({
        resource: 'recommendations/' + recommendationId + '/clicked',
      });
      navigator.sendBeacon(url);
    },

    trackSubscribed({ recommendationId }) {
      const url = endpointFor({
        resource: 'recommendations/' + recommendationId + '/subscribed',
      });
      navigator.sendBeacon(url);
    },
  };

  const memberApi: GhostApiClient['member'] = {
    identity() {
      const url = endpointFor({ resource: 'session' });
      return makeRequest({
        url,
        credentials: 'same-origin',
      }).then(function (res) {
        if (!res.ok || res.status === 204) {
          return null;
        }
        return res.text();
      });
    },

    sessionData() {
      const url = endpointFor({ resource: 'member' });
      return makeRequest({
        url,
        credentials: 'same-origin',
      }).then(function (res) {
        if (!res.ok || res.status === 204) {
          return null;
        }
        return res.json();
      });
    },

    /**
     * The custom fields the publisher has opened to members, in the publisher's order. A site
     * without the endpoint reads as no fields.
     */
    customFields() {
      const url = endpointFor({ resource: 'member/metafields/custom' });
      return makeRequest({
        url,
        credentials: 'same-origin',
      }).then(function (res) {
        if (!res.ok) {
          return [];
        }
        return res
          .json()
          .then((data) => data.members_metafields)
          .catch(() => []);
      });
    },

    update({
      name,
      subscribed,
      newsletters,
      enableCommentNotifications,
      enableUpdatesAndAnnouncements,
      metafields,
    }) {
      const url = endpointFor({ resource: 'member' });
      const body: {
        name: string | undefined;
        subscribed: boolean | undefined;
        newsletters: Array<Pick<Newsletter, 'id'>> | undefined;
        metafields?: Record<string, Record<string, unknown>>;
        enable_comment_notifications?: boolean;
        enable_updates_and_announcements?: boolean;
      } = {
        name,
        subscribed,
        newsletters,
      };
      if (metafields !== undefined) {
        body.metafields = metafields;
      }
      if (enableCommentNotifications !== undefined) {
        body.enable_comment_notifications = enableCommentNotifications;
      }
      if (enableUpdatesAndAnnouncements !== undefined) {
        body.enable_updates_and_announcements = enableUpdatesAndAnnouncements;
      }

      return makeRequest({
        url,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      }).then(async function (res) {
        if (!res.ok) {
          throw (
            (await HumanReadableError.fromApiResponse(res)) ?? new Error('Failed to update member')
          );
        }
        return res.json();
      });
    },

    deleteSuppression() {
      const url = endpointFor({ resource: 'member/suppression' });

      return makeRequest({
        url,
        method: 'DELETE',
      }).then(function (res) {
        if (!res.ok) {
          throw new Error('Your email has failed to resubscribe, please try again');
        }
        return true;
      });
    },

    async getIntegrityToken() {
      const url = endpointFor({ resource: 'integrity-token' });
      const res = await makeRequest({
        url,
        method: 'GET',
        edgeChallenge: true,
      });

      if (res.ok) {
        return res.text();
      } else {
        const humanError = await HumanReadableError.fromApiResponse(res);
        if (humanError) {
          throw humanError;
        }
        throw new Error('Failed to start a members session');
      }
    },

    async sendMagicLink({
      email,
      emailType,
      labels,
      name,
      oldEmail,
      newsletters,
      redirect,
      integrityToken,
      phonenumber,
      customUrlHistory,
      token,
      giftToken,
      autoRedirect = true,
      includeOTC,
    }) {
      const url = endpointFor({ resource: 'send-magic-link' });
      const body: Omit<
        SendMagicLinkOptions,
        'phonenumber' | 'customUrlHistory' | 'autoRedirect' | 'includeOTC'
      > & {
        requestSrc: string;
        honeypot: string | undefined;
        autoRedirect: boolean;
        includeOTC: boolean | undefined;
        urlHistory?: unknown[];
      } = {
        name,
        email,
        newsletters,
        oldEmail,
        emailType,
        labels,
        requestSrc: 'portal',
        redirect,
        integrityToken,
        // we don't actually use a phone #, this is from a hidden field to prevent bot activity
        honeypot: phonenumber,
        token,
        giftToken,
        autoRedirect,
        includeOTC,
      };
      const urlHistory = customUrlHistory ?? getUrlHistory();
      if (urlHistory) {
        body.urlHistory = urlHistory;
      }

      const res = await makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        edgeChallenge: true,
      });

      if (res.ok) {
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('application/json')) {
          try {
            return await res.json();
          } catch (e) {
            // fall through to response used pre-OTC
          }
        }
        return {};
      } else {
        const humanError = await HumanReadableError.fromApiResponse(res);
        if (humanError) {
          throw humanError;
        }
        throw new Error('Failed to send magic link email');
      }
    },

    async verifyOTC({ otc, otcRef, redirect, integrityToken }) {
      const url = endpointFor({ resource: 'verify-otc' });
      const body = {
        otc,
        otcRef,
        redirect,
        integrityToken,
      };

      const res = await makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (res.ok) {
        return await res.json();
      } else {
        const humanError = await HumanReadableError.fromApiResponse(res);
        if (humanError) {
          throw humanError;
        }
        throw new Error('Failed to verify code');
      }
    },

    signout(all = false) {
      const url = endpointFor({ resource: 'session' });
      return makeRequest({
        url,
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          all,
        }),
      }).then(function (res) {
        if (res.ok) {
          window.location.replace(siteUrl);
          return 'Success';
        } else {
          throw new Error('Failed to signout');
        }
      });
    },

    async newsletters({ uuid, key }) {
      let url = endpointFor({ resource: `member/newsletters` });
      url = url + `?uuid=${uuid}&key=${key}`;
      return makeRequest({
        url,
        credentials: 'same-origin',
      }).then(function (res) {
        if (!res.ok || res.status === 204) {
          return null;
        }
        return res.json();
      });
    },

    async updateNewsletters({
      uuid,
      newsletters,
      key,
      enableCommentNotifications,
      enableUpdatesAndAnnouncements,
    }) {
      let url = endpointFor({ resource: `member/newsletters` });
      url = url + `?uuid=${uuid}&key=${key}`;
      const body: {
        newsletters: Array<Pick<Newsletter, 'id'>> | undefined;
        enable_comment_notifications?: boolean;
        enable_updates_and_announcements?: boolean;
      } = {
        newsletters,
      };

      if (enableCommentNotifications !== undefined) {
        body.enable_comment_notifications = enableCommentNotifications;
      }

      if (enableUpdatesAndAnnouncements !== undefined) {
        body.enable_updates_and_announcements = enableUpdatesAndAnnouncements;
      }

      return makeRequest({
        url,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }).then(function (res) {
        if (res.ok) {
          return res.json();
        } else {
          throw new Error('Failed to update email preferences');
        }
      });
    },

    async updateEmailAddress({ email }) {
      const identity = await api.member.identity();
      const url = endpointFor({ resource: 'member/email' });
      const body = {
        email,
        identity,
      };

      return makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }).then(async function (res) {
        if (res.ok) {
          return 'Success';
        } else {
          const errData: unknown = await res.json();
          const err = readProperty(readProperty(errData, 'errors'), '0');
          const errMssg =
            readProperty(err, 'message') || 'Failed to send email address verification email';
          throw new Error(String(errMssg));
        }
      });
    },

    async checkoutPlan({
      plan,
      tierId,
      cadence,
      cancelUrl,
      successUrl,
      email: customerEmail,
      name,
      offerId,
      newsletters,
      metadata = {},
    } = {}) {
      const siteUrlObj = new URL(siteUrl);
      const identity = await api.member.identity();
      const url = endpointFor({ resource: 'create-stripe-checkout-session' });

      if (!successUrl) {
        const checkoutSuccessUrl = window.location.href.startsWith(siteUrlObj.href)
          ? new URL(window.location.href)
          : new URL(siteUrl);
        checkoutSuccessUrl.searchParams.set('stripe', 'success');
        successUrl = checkoutSuccessUrl.href;
      }
      if (!cancelUrl) {
        const checkoutCancelUrl = window.location.href.startsWith(siteUrlObj.href)
          ? new URL(window.location.href)
          : new URL(siteUrl);
        checkoutCancelUrl.searchParams.set('stripe', 'cancel');
        cancelUrl = checkoutCancelUrl.href;
      }
      const metadataObj = {
        name,
        newsletters: JSON.stringify(newsletters),
        requestSrc: 'portal',
        fp_tid: (window.FPROM || window.$FPROM)?.data?.tid,
        urlHistory: getUrlHistory(),
        ...metadata,
      };

      const body: {
        priceId?: string | null | undefined;
        offerId: string | undefined;
        identity: string | null;
        metadata: Record<string, unknown>;
        successUrl: string;
        cancelUrl: string;
        customerEmail?: string;
        tierId?: string | null;
        cadence?: string | null;
      } = {
        priceId: offerId ? null : plan,
        offerId,
        identity,
        metadata: metadataObj,
        successUrl,
        cancelUrl,
      };

      if (customerEmail) {
        body.customerEmail = customerEmail;
      }

      if (tierId && cadence) {
        delete body.priceId;
        body.tierId = offerId ? null : tierId;
        body.cadence = offerId ? null : cadence;
      }
      return makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })
        .then(async function (res) {
          if (!res.ok) {
            const errData: unknown = await res.json();
            const err = readProperty(readProperty(errData, 'errors'), '0');
            const errMssg = readProperty(err, 'message') || 'Failed to signup, please try again.';
            const error: Error & { code?: unknown } = new Error(String(errMssg));
            error.code = readProperty(err, 'code');
            throw error;
          }
          return res.json();
        })
        .then(function (responseBody) {
          if (responseBody.url) {
            return window.location.assign(responseBody.url);
          }
          if (!window.Stripe) {
            throw new TypeError('window.Stripe is not a function');
          }
          const stripe = window.Stripe(responseBody.publicKey);
          return stripe
            .redirectToCheckout({
              sessionId: responseBody.sessionId,
            })
            .then(function (redirectResult) {
              if (redirectResult.error) {
                throw new Error(redirectResult.error.message);
              }
            });
        });
    },

    async continueGiftCheckout() {
      const siteUrlObj = new URL(siteUrl);
      const identity = await api.member.identity();
      const url = endpointFor({ resource: 'create-stripe-checkout-session' });

      const checkoutSuccessUrl = window.location.href.startsWith(siteUrlObj.href)
        ? new URL(window.location.href)
        : new URL(siteUrl);
      checkoutSuccessUrl.searchParams.set('stripe', 'success');

      const checkoutCancelUrl = window.location.href.startsWith(siteUrlObj.href)
        ? new URL(window.location.href)
        : new URL(siteUrl);
      checkoutCancelUrl.searchParams.set('stripe', 'cancel');

      const body = {
        type: 'subscription',
        continueFromGift: true,
        identity,
        successUrl: checkoutSuccessUrl.href,
        cancelUrl: checkoutCancelUrl.href,
        metadata: {
          checkoutType: 'upgrade',
          requestSrc: 'portal',
          urlHistory: getUrlHistory(),
        },
      };

      return makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })
        .then(async function (res) {
          if (!res.ok) {
            const errData: unknown = await res.json();
            const err = readProperty(readProperty(errData, 'errors'), '0');
            const errMssg =
              readProperty(err, 'message') ||
              'Failed to continue gift subscription, please try again.';
            throw new Error(String(errMssg));
          }
          return res.json();
        })
        .then(function (responseBody) {
          if (responseBody.url) {
            return window.location.assign(responseBody.url);
          }
          if (!window.Stripe) {
            throw new TypeError('window.Stripe is not a function');
          }
          const stripe = window.Stripe(responseBody.publicKey);
          return stripe
            .redirectToCheckout({
              sessionId: responseBody.sessionId,
            })
            .then(function (redirectResult) {
              if (redirectResult.error) {
                throw new Error(redirectResult.error.message);
              }
            });
        });
    },

    async checkoutGift({
      tierId,
      cadence,
      duration,
      email: customerEmail,
      deliveryMethod,
      recipientEmail,
      recipientName,
      buyerName,
      personalMessage,
      deliveryDate,
    } = {}) {
      const siteUrlObj = new URL(siteUrl);
      const url = endpointFor({ resource: 'create-stripe-checkout-session' });

      let identity: string | null = null;
      try {
        identity = await api.member.identity();
      } catch (e) {
        // Not authenticated - that's fine for gift purchases
      }

      const cancelUrlObj = window.location.href.startsWith(siteUrlObj.href)
        ? new URL(window.location.href)
        : new URL(siteUrl);
      cancelUrlObj.hash = duration === undefined ? '#/portal/gift' : '#/portal/gift/delivery';

      const body: Omit<CheckoutGiftOptions, 'email'> & {
        identity: string | null;
        metadata: { requestSrc: string };
        type: 'gift';
        cancelUrl: string;
        customerEmail?: string;
      } = {
        identity,
        metadata: {
          requestSrc: 'portal',
        },
        type: 'gift',
        tierId,
        ...(duration === undefined ? { cadence } : { duration }),
        ...(deliveryMethod !== undefined ? { deliveryMethod } : {}),
        ...(recipientEmail ? { recipientEmail } : {}),
        ...(recipientName ? { recipientName } : {}),
        ...(buyerName ? { buyerName } : {}),
        ...(personalMessage ? { personalMessage } : {}),
        ...(deliveryDate ? { deliveryDate } : {}),
        cancelUrl: cancelUrlObj.href,
      };

      if (customerEmail) {
        body.customerEmail = customerEmail;
      }

      const response = await makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      let responseJson: unknown = {};
      try {
        responseJson = await response.json();
      } catch (e) {
        // response may not be JSON (e.g. HTML error page from proxy)
      }

      if (!response.ok) {
        const error = readProperty(readProperty(responseJson, 'errors'), '0');

        if (error) {
          throw error;
        }

        throw new Error('Failed to process gift checkout, please try again.');
      }

      const checkoutUrl = readProperty(responseJson, 'url');
      if (typeof checkoutUrl === 'string' && checkoutUrl) {
        return window.location.assign(checkoutUrl);
      }

      throw new Error('Failed to process gift checkout, please try again.');
    },

    async checkoutDonation({ successUrl, cancelUrl, metadata = {}, personalNote = '' } = {}) {
      const identity = await api.member.identity();
      const url = endpointFor({ resource: 'create-stripe-checkout-session' });

      const metadataObj = {
        fp_tid: (window.FPROM || window.$FPROM)?.data?.tid,
        urlHistory: getUrlHistory(),
        ...metadata,
      };

      const body = {
        identity,
        metadata: metadataObj,
        successUrl,
        cancelUrl,
        type: 'donation',
        personalNote,
      };

      const response = await makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      const responseJson = await response.json();

      if (!response.ok) {
        const error = responseJson?.errors?.[0];
        if (error) {
          throw error;
        }

        throw new Error("We're unable to process your payment right now. Please try again later.");
      }

      return responseJson;
    },

    async editBilling({ successUrl, cancelUrl, subscriptionId } = {}) {
      const siteUrlObj = new URL(siteUrl);
      const identity = await api.member.identity();
      const url = endpointFor({ resource: 'create-stripe-update-session' });
      if (!successUrl) {
        const checkoutSuccessUrl = new URL(siteUrl);
        checkoutSuccessUrl.searchParams.set('stripe', 'billing-update-success');
        successUrl = checkoutSuccessUrl.href;
      }

      if (!cancelUrl) {
        const checkoutCancelUrl = window.location.href.startsWith(siteUrlObj.href)
          ? new URL(window.location.href)
          : new URL(siteUrl);
        checkoutCancelUrl.searchParams.set('stripe', 'billing-update-cancel');
        cancelUrl = checkoutCancelUrl.href;
      }
      return makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          identity,
          subscription_id: subscriptionId,
          successUrl,
          cancelUrl,
        }),
      })
        .then(function (res) {
          if (!res.ok) {
            throw new Error('Unable to create stripe checkout session');
          }
          return res.json();
        })
        .then(function (result) {
          if (!window.Stripe) {
            throw new TypeError('window.Stripe is not a function');
          }
          const stripe = window.Stripe(result.publicKey);
          return stripe.redirectToCheckout({
            sessionId: result.sessionId,
          });
        })
        .then(function (result) {
          if (result.error) {
            throw new Error(result.error.message);
          }
        })
        .catch(function (err) {
          throw err;
        });
    },

    async manageBilling({ returnUrl, subscriptionId } = {}) {
      const identity = await api.member.identity();
      const url = endpointFor({
        resource: 'create-stripe-billing-portal-session',
      });
      if (!returnUrl) {
        const returnUrlObj = new URL(siteUrl);
        returnUrlObj.searchParams.set('stripe', 'billing-portal-closed');
        returnUrl = returnUrlObj.href;
      }

      return makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          identity,
          subscription_id: subscriptionId,
          returnUrl,
        }),
      })
        .then(function (res) {
          if (!res.ok) {
            throw new Error('Unable to create Stripe billing portal session');
          }
          return res.json();
        })
        .then(function (result) {
          return window.location.assign(result.url);
        })
        .catch(function (err) {
          throw err;
        });
    },

    async updateSubscription({
      subscriptionId,
      tierId,
      cadence,
      planId,
      smartCancel,
      cancelAtPeriodEnd,
      cancellationReason,
      answers,
    }) {
      const identity = await api.member.identity();
      const url = endpointFor({ resource: 'subscriptions' }) + subscriptionId + '/';
      const body: {
        smart_cancel: boolean | undefined;
        cancel_at_period_end: boolean | undefined;
        cancellation_reason: string | undefined;
        identity: string | null;
        priceId?: string | undefined;
        answers: Answers | undefined;
        tierId?: string;
        cadence?: string;
      } = {
        smart_cancel: smartCancel,
        cancel_at_period_end: cancelAtPeriodEnd,
        cancellation_reason: cancellationReason,
        identity,
        priceId: planId,
        // The member's answers to what the new tier requires, by port, saved with the change.
        answers: answers && Object.keys(answers).length > 0 ? answers : undefined,
      };

      if (tierId && cadence) {
        delete body.priceId;
        body.tierId = tierId;
        body.cadence = cadence;
      }

      // Thrown rather than returned: `fetch` treats a refusal as a response, so a
      // caller that only awaits this would carry on and tell the member their plan
      // changed when it did not.
      const res = await makeRequest({
        url,
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        // A refused answer comes back naming its port, which is how the page places it.
        throw (
          (await HumanReadableError.fromApiResponse(res)) ??
          new Error('Failed to update subscription')
        );
      }

      if (res.status === 204) {
        return null;
      }
      const { pendingPayment } = await res.json();
      return pendingPayment;
    },

    async offers() {
      const identity = await api.member.identity();
      const url = endpointFor({ resource: 'member/offers' });

      return makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ identity }),
      })
        .then(function (res) {
          if (!res.ok) {
            return { offers: [] };
          }
          return res.json();
        })
        .catch(function () {
          return { offers: [] };
        });
    },

    async applyOffer({ offerId, subscriptionId }) {
      const identity = await api.member.identity();
      const url = endpointFor({
        resource: `subscriptions/${subscriptionId}/apply-offer`,
      });

      const res = await makeRequest({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          identity,
          offer_id: offerId,
        }),
      });

      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(errorText || 'Failed to apply offer');
      }

      return true;
    },
  };

  const init: GhostApiClient['init'] = async () => {
    const [member] = await Promise.all([api.member.sessionData()]);
    let site: Site | null | undefined = {};
    let newsletters: Newsletter[] = [];
    let tiers: ApiTier[] = [];
    let settings: Site = {};
    let offers: ApiOffer[] = [];

    try {
      [{ settings }, { tiers }, { newsletters }] = await Promise.all([
        api.site.settings(),
        api.site.tiers(),
        api.site.newsletters(),
      ]);
      site = {
        ...settings,
        newsletters,
        tiers: transformApiTiersData({ tiers }),
      };
    } catch (e) {
      // Ignore
    }

    if (member && member.paid) {
      try {
        const offersData = await api.member.offers();

        offers = offersData.offers || [];
      } catch (e) {
        // eslint-disable-next-line no-console
        console.warn('[Portal] Failed to load member offers:', e);
      }
    }

    site = transformApiSiteData({ site });

    return { site, member, offers };
  };

  const api: GhostApiClient = {
    site: siteApi,
    feedback: feedbackApi,
    gift: giftApi,
    recommendations: recommendationsApi,
    member: memberApi,
    init,
  };

  return api;
}

export default setupGhostApi;
