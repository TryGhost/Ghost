import { mockResponse } from './utils/mock-response';
import { iframeDocument, requestBody, required } from './utils/assertions';
import type { SiteFixture, MemberFixture, OfferFixture } from './utils/test-fixtures';
import App from '../src/app';
import {
  offer as FixtureOffer,
  site as FixturesSite,
  member as FixtureMember,
} from './utils/test-fixtures';
import { fireEvent, appRender, within, waitFor } from './utils/test-utils';
import setupGhostApi from '../src/utils/api';
import * as helpers from '../src/utils/helpers';
import { formSubmitHandler, planClickHandler, handleDataAttributes } from '../src/data-attributes';
import { getOfferData } from '../src/utils/fixtures-generator';
import { vi } from 'vitest';

// Mock data
function getMockData({
  newsletterQuerySelectorResult = null,
  loggedInMember,
}: {
  newsletterQuerySelectorResult?: { value: string }[] | null;
  loggedInMember?: MemberFixture;
} = {}) {
  const site = FixturesSite.singleTier.basic;
  const member = loggedInMember ?? null;

  const errorEl = {
    innerText: '',
  };
  const siteUrl = 'https://portal.localhost';
  const submitHandler = () => {};
  const clickHandler = () => {};

  const dataset: { membersForm: string; membersOtc?: string } = { membersForm: 'signup' };
  const form = {
    removeEventListener: vi.fn(),
    classList: { remove: vi.fn(), add: vi.fn() },
    dataset,
    addEventListener: vi.fn(),
  };
  vi.spyOn(form.classList, 'add');

  const element = {
    removeEventListener: () => {},
    dataset: {
      membersPlan: 'monthly',
      membersSuccess: 'https://portal.localhost/success',
      membersCancel: 'https://portal.localhost/cancel',
    },
    classList: {
      remove: () => {},
      add: () => {},
    },
    addEventListener: () => {},
  };

  const event = {
    preventDefault: () => {},
    target: {
      querySelector: (elem: string) => {
        if (elem === 'input[data-members-email]') {
          return {
            value: 'jamie@example.com',
          };
        }
        if (elem === 'input[data-members-name]') {
          return {
            value: 'Jamie Larsen',
          };
        }
        return undefined;
      },
      querySelectorAll: (elem: string) => {
        if (elem === 'input[data-members-label]') {
          return [
            {
              value: 'Gold',
            },
          ];
        }
        if (
          elem ===
            'input[type=hidden][data-members-newsletter], input[type=checkbox][data-members-newsletter]:checked, input[type=radio][data-members-newsletter]:checked' &&
          newsletterQuerySelectorResult
        ) {
          return newsletterQuerySelectorResult;
        }
        return undefined;
      },
    },
  };

  return {
    event,
    form,
    siteUrl,
    submitHandler,
    errorEl,
    clickHandler,
    site,
    member,
    element,
  };
}

describe('Member Data attributes:', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Mock global fetch
    vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (String(url).includes('send-magic-link')) {
        return Promise.resolve(
          mockResponse({
            ok: true,
            json: async () => ({ success: true }),
          }),
        );
      }

      if (String(url).includes('api/integrity-token')) {
        return Promise.resolve(
          mockResponse({
            ok: true,
            text: async () => 'testtoken',
          }),
        );
      }

      if (String(url).includes('api/session')) {
        return Promise.resolve(
          mockResponse({
            ok: true,
            text: async () => {
              return 'session-identity';
            },
          }),
        );
      }

      if (String(url).includes('create-stripe-checkout-session')) {
        return Promise.resolve(
          mockResponse({
            ok: true,
            json: async () => {
              return {
                publicKey: 'key-xyz',
              };
            },
          }),
        );
      }
      return Promise.resolve(mockResponse({}));
    });

    // Mock global Stripe
    vi.stubGlobal(
      'Stripe',
      vi.fn(() => {
        return {
          redirectToCheckout: () => {
            return Promise.resolve({});
          },
        };
      }),
    );

    // Mock url history method
    vi.spyOn(helpers, 'getUrlHistory').mockImplementation(() => {
      return [
        {
          path: '/blog/',
          refMedium: null,
          refSource: 'ghost-explore',
          refUrl: 'https://example.com/blog/',
          time: 1611234567890,
        },
      ];
    });

    // Mock window.location
    const locationMock = vi.fn();
    Object.defineProperty(window, 'location', { value: { assign: locationMock }, writable: true });
    window.location.href = new URL('https://portal.localhost').href;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  describe('data-members-form', () => {
    test('allows free signup', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData();

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
      });

      expect(window.fetch).toHaveBeenCalledTimes(2);
      const expectedBody = JSON.stringify({
        email: 'jamie@example.com',
        emailType: 'signup',
        labels: ['Gold'],
        name: 'Jamie Larsen',
        autoRedirect: true,
        urlHistory: [
          {
            path: '/blog/',
            refMedium: null,
            refSource: 'ghost-explore',
            refUrl: 'https://example.com/blog/',
            time: 1611234567890,
          },
        ],
        integrityToken: 'testtoken',
      });
      expect(window.fetch).toHaveBeenLastCalledWith(
        'https://portal.localhost/members/api/send-magic-link/',
        { body: expectedBody, headers: { 'Content-Type': 'application/json' }, method: 'POST' },
      );
    });

    test('trims whitespace from name on signup', async () => {
      // Simulate a name input with leading/trailing whitespace
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData();
      const originalQuerySelector = event.target.querySelector;
      event.target.querySelector = vi.fn((selector) => {
        if (selector === 'input[data-members-name]') {
          return { value: '  Jamie Larsen  ' };
        }
        return originalQuerySelector(selector);
      });

      // Capture the request body sent to the API
      let capturedRequestBody: { name: string } | undefined;
      vi.mocked(window.fetch).mockImplementation((url, options) => {
        if (String(url).includes('send-magic-link')) {
          capturedRequestBody = JSON.parse(requestBody(required(options)));
          return Promise.resolve(mockResponse({ ok: true, json: async () => ({ success: true }) }));
        }
        if (String(url).includes('integrity-token')) {
          return Promise.resolve(mockResponse({ ok: true, text: async () => 'token' }));
        }
        return Promise.resolve(mockResponse({}));
      });

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
      });

      expect(capturedRequestBody?.name).toBe('Jamie Larsen');
    });

    test('requests OTC magic link and opens Portal when flagged with data-members-otc=true', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData();
      form.dataset.membersForm = 'signin';
      form.dataset.membersOtc = 'true';

      const originalQuerySelector = event.target.querySelector;
      event.target.querySelector = vi.fn((selector) => {
        if (selector === 'input[data-members-email]') {
          return { value: ' jamie@example.com ' };
        }
        return originalQuerySelector(selector);
      });

      const doAction = vi.fn(() => Promise.resolve());

      const json = async () => ({ otc_ref: 'otc_test_ref' });
      vi.mocked(window.fetch).mockImplementation((url) => {
        if (String(url).includes('send-magic-link')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              json,
              clone: () => mockResponse({ json }),
            }),
          );
        }

        if (String(url).includes('integrity-token')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              text: async () => 'testtoken',
            }),
          );
        }

        return Promise.resolve(mockResponse({ ok: true }));
      });

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
        doAction,
      });

      const magicLinkCall = vi
        .mocked(window.fetch)
        .mock.calls.find(([fetchUrl]) => String(fetchUrl).includes('send-magic-link'));
      const capturedBody = JSON.parse(requestBody(required(magicLinkCall)[1]));
      expect(capturedBody.includeOTC).toBe(true);
      expect(doAction).toHaveBeenCalledWith('startSigninOTCFromCustomForm', {
        email: 'jamie@example.com',
        otcRef: 'otc_test_ref',
      });
      expect(form.classList.add).toHaveBeenCalledWith('success');
    });

    test('captures exceptions when OTC action fails', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData();
      form.dataset.membersForm = 'signin';
      form.dataset.membersOtc = 'true';

      const originalQuerySelector = event.target.querySelector;
      event.target.querySelector = vi.fn((selector) => {
        if (selector === 'input[data-members-email]') {
          return { value: ' jamie@example.com ' };
        }
        return originalQuerySelector(selector);
      });

      const actionErrorMessage = new Error('failed to start OTC sign-in');
      const doAction = vi.fn(() => {
        throw actionErrorMessage;
      });
      const captureException = vi.fn();
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const json = async () => ({ otc_ref: 'otc_test_ref' });
      vi.mocked(window.fetch).mockImplementation((url) => {
        if (String(url).includes('send-magic-link')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              json,
              clone: () => mockResponse({ json }),
            }),
          );
        }

        if (String(url).includes('integrity-token')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              text: async () => 'testtoken',
            }),
          );
        }

        return Promise.resolve(mockResponse({ ok: true }));
      });

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
        doAction,
        captureException,
      });

      expect(doAction).toHaveBeenCalledWith('startSigninOTCFromCustomForm', {
        email: 'jamie@example.com',
        otcRef: 'otc_test_ref',
      });
      expect(captureException).toHaveBeenCalledWith(actionErrorMessage);
      expect(consoleSpy).toHaveBeenCalledWith(actionErrorMessage);
      expect(form.classList.add).toHaveBeenCalledWith('success');

      consoleSpy.mockRestore();
    });
  });

  describe('data-members-plan', () => {
    test('allows new member paid signup via direct checkout', async () => {
      const { event, errorEl, siteUrl, clickHandler, site, member, element } = getMockData();

      const paidTier = site.products.find((p) => p.type === 'paid');

      await planClickHandler({ event, errorEl, siteUrl, clickHandler, site, member, el: element });
      expect(window.fetch).toHaveBeenNthCalledWith(
        1,
        'https://portal.localhost/members/api/session',
        {
          credentials: 'same-origin',
        },
      );
      const expectedBody = {
        cadence: 'month',
        tierId: required(paidTier).id,
        identity: 'session-identity',
        successUrl: 'https://portal.localhost/success',
        cancelUrl: 'https://portal.localhost/cancel',
        metadata: {
          urlHistory: [
            {
              path: '/blog/',
              refMedium: null,
              refSource: 'ghost-explore',
              refUrl: 'https://example.com/blog/',
              time: 1611234567890,
            },
          ],
        },
      };
      expect(window.fetch).toHaveBeenNthCalledWith(
        2,
        'https://portal.localhost/members/api/create-stripe-checkout-session/',
        {
          body: JSON.stringify(expectedBody),
          headers: {
            'Content-Type': 'application/json',
          },
          method: 'POST',
        },
      );
    });

    test('allows free member upgrade via direct checkout', async () => {
      const { event, errorEl, siteUrl, clickHandler, site, member, element } = getMockData({
        loggedInMember: FixtureMember.free,
      });
      const paidTier = site.products.find((p) => p.type === 'paid');

      await planClickHandler({ event, errorEl, siteUrl, clickHandler, site, member, el: element });
      expect(window.fetch).toHaveBeenNthCalledWith(
        1,
        'https://portal.localhost/members/api/session',
        {
          credentials: 'same-origin',
        },
      );
      const expectedBody = {
        cadence: 'month',
        tierId: required(paidTier).id,
        identity: 'session-identity',
        successUrl: 'https://portal.localhost/success',
        cancelUrl: 'https://portal.localhost/cancel',
        metadata: {
          checkoutType: 'upgrade',
          urlHistory: [
            {
              path: '/blog/',
              refMedium: null,
              refSource: 'ghost-explore',
              refUrl: 'https://example.com/blog/',
              time: 1611234567890,
            },
          ],
        },
      };
      expect(window.fetch).toHaveBeenNthCalledWith(
        2,
        'https://portal.localhost/members/api/create-stripe-checkout-session/',
        {
          body: JSON.stringify(expectedBody),
          headers: {
            'Content-Type': 'application/json',
          },
          method: 'POST',
        },
      );
    });

    test('shows an error instead of crashing when no paid tier is available', async () => {
      const { event, errorEl, siteUrl, member, element } = getMockData();
      const site = FixturesSite.singleTier.onlyFreePlan;
      const clickHandler = () => {};
      element.addEventListener = vi.fn();

      vi.mocked(window.fetch).mockImplementation((url) => {
        if (String(url).includes('api/session')) {
          return Promise.resolve(mockResponse({ ok: true, text: async () => 'session-identity' }));
        }
        return Promise.resolve(mockResponse({ ok: false }));
      });

      await planClickHandler({ event, errorEl, siteUrl, clickHandler, site, member, el: element });

      const [, checkoutOptions] = required(vi.mocked(window.fetch).mock.calls[1]);
      expect(JSON.parse(requestBody(checkoutOptions))).not.toHaveProperty('tierId');
      expect(errorEl.innerText).toBe('Could not create Stripe checkout session');
      expect(element.addEventListener).toHaveBeenCalledWith('click', clickHandler);
    });
  });

  describe('data-members-manage-billing', () => {
    test('opens Stripe billing portal on click', async () => {
      const siteUrl = 'https://portal.localhost';
      const billingPortalUrl = 'https://billing.stripe.com/session/test_session';

      // Setup fetch mock for billing portal
      vi.mocked(window.fetch).mockImplementation((url) => {
        if (String(url).includes('api/session')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              text: async () => 'session-identity',
            }),
          );
        }
        if (String(url).includes('create-stripe-billing-portal-session')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              json: async () => ({ url: billingPortalUrl }),
            }),
          );
        }
        return Promise.resolve(mockResponse({}));
      });

      // Create element with data attribute
      document.body.innerHTML = `
                <button data-members-manage-billing>Manage Billing</button>
            `;

      handleDataAttributes({ siteUrl });

      const button = document.querySelector('[data-members-manage-billing]');
      fireEvent.click(required(button));

      // Wait for promises to resolve
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(window.fetch).toHaveBeenCalledWith('https://portal.localhost/members/api/session', {
        credentials: 'same-origin',
      });
      expect(window.fetch).toHaveBeenCalledWith(
        'https://portal.localhost/members/api/create-stripe-billing-portal-session/',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identity: 'session-identity',
            returnUrl: undefined,
          }),
        },
      );
      expect(window.location.assign).toHaveBeenCalledWith(billingPortalUrl);
    });

    test('passes return URL when data-members-return is specified', async () => {
      const siteUrl = 'https://portal.localhost';
      const billingPortalUrl = 'https://billing.stripe.com/session/test_session';

      vi.mocked(window.fetch).mockImplementation((url) => {
        if (String(url).includes('api/session')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              text: async () => 'session-identity',
            }),
          );
        }
        if (String(url).includes('create-stripe-billing-portal-session')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              json: async () => ({ url: billingPortalUrl }),
            }),
          );
        }
        return Promise.resolve(mockResponse({}));
      });

      document.body.innerHTML = `
                <button data-members-manage-billing data-members-return="/account/">Manage Billing</button>
            `;

      handleDataAttributes({ siteUrl });

      const button = document.querySelector('[data-members-manage-billing]');
      fireEvent.click(required(button));

      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(window.fetch).toHaveBeenCalledWith(
        'https://portal.localhost/members/api/create-stripe-billing-portal-session/',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identity: 'session-identity',
            returnUrl: 'https://portal.localhost/account/',
          }),
        },
      );
    });

    test('adds loading class while processing', async () => {
      const siteUrl = 'https://portal.localhost';

      // Create a promise we can control
      vi.mocked(window.fetch).mockImplementation((url) => {
        if (String(url).includes('api/session')) {
          return new Promise((resolve) => {
            resolve(
              mockResponse({
                ok: true,
                text: async () => 'session-identity',
              }),
            );
          });
        }
        return Promise.resolve(mockResponse({}));
      });

      document.body.innerHTML = `
                <button data-members-manage-billing>Manage Billing</button>
            `;

      handleDataAttributes({ siteUrl });

      const button = document.querySelector('[data-members-manage-billing]');
      fireEvent.click(required(button));

      expect(button?.classList.contains('loading')).toBe(true);
    });

    test('shows error and re-enables click handler on API failure', async () => {
      const siteUrl = 'https://portal.localhost';
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      vi.mocked(window.fetch).mockImplementation((url) => {
        if (String(url).includes('api/session')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              text: async () => 'session-identity',
            }),
          );
        }
        if (String(url).includes('create-stripe-billing-portal-session')) {
          return Promise.resolve(
            mockResponse({
              ok: false,
              json: async () => ({ errors: [{ message: 'Failed' }] }),
            }),
          );
        }
        return Promise.resolve(mockResponse({}));
      });

      document.body.innerHTML = `
                <button data-members-manage-billing>
                    Manage Billing
                    <span data-members-error></span>
                </button>
            `;

      handleDataAttributes({ siteUrl });

      const button = document.querySelector('[data-members-manage-billing]');
      fireEvent.click(required(button));

      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      expect(button?.classList.contains('error')).toBe(true);
      expect(button?.classList.contains('loading')).toBe(false);

      const errorEl = button?.querySelector<HTMLElement>('[data-members-error]');
      expect(errorEl?.innerText).toBe('Could not create Stripe billing portal session');

      consoleSpy.mockRestore();
    });

    test('handles session fetch failure', async () => {
      const siteUrl = 'https://portal.localhost';
      const billingPortalUrl = 'https://billing.stripe.com/session/test_session';

      vi.mocked(window.fetch).mockImplementation((url) => {
        if (String(url).includes('api/session')) {
          return Promise.resolve(
            mockResponse({
              ok: false,
            }),
          );
        }
        if (String(url).includes('create-stripe-billing-portal-session')) {
          return Promise.resolve(
            mockResponse({
              ok: true,
              json: async () => ({ url: billingPortalUrl }),
            }),
          );
        }
        return Promise.resolve(mockResponse({}));
      });

      document.body.innerHTML = `
                <button data-members-manage-billing>Manage Billing</button>
            `;

      handleDataAttributes({ siteUrl });

      const button = document.querySelector('[data-members-manage-billing]');
      fireEvent.click(required(button));

      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });

      // Should still call billing portal endpoint with null identity
      expect(window.fetch).toHaveBeenCalledWith(
        'https://portal.localhost/members/api/create-stripe-billing-portal-session/',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identity: null,
            returnUrl: undefined,
          }),
        },
      );
    });
  });

  describe('data-members-newsletter', () => {
    test('includes specified newsletters in request', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData({
        newsletterQuerySelectorResult: [
          {
            value: 'Some Newsletter',
          },
        ],
      });

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
      });

      expect(window.fetch).toHaveBeenCalledTimes(2);
      const expectedBody = JSON.stringify({
        email: 'jamie@example.com',
        emailType: 'signup',
        labels: ['Gold'],
        name: 'Jamie Larsen',
        autoRedirect: true,
        urlHistory: [
          {
            path: '/blog/',
            refMedium: null,
            refSource: 'ghost-explore',
            refUrl: 'https://example.com/blog/',
            time: 1611234567890,
          },
        ],
        newsletters: [{ name: 'Some Newsletter' }],
        integrityToken: 'testtoken',
      });
      expect(window.fetch).toHaveBeenLastCalledWith(
        'https://portal.localhost/members/api/send-magic-link/',
        { body: expectedBody, headers: { 'Content-Type': 'application/json' }, method: 'POST' },
      );
    });

    test('does not include newsletters in request if there are no newsletter inputs', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData({
        newsletterQuerySelectorResult: [],
      });

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
      });

      expect(window.fetch).toHaveBeenCalledTimes(2);
      const expectedBody = JSON.stringify({
        email: 'jamie@example.com',
        emailType: 'signup',
        labels: ['Gold'],
        name: 'Jamie Larsen',
        autoRedirect: true,
        urlHistory: [
          {
            path: '/blog/',
            refMedium: null,
            refSource: 'ghost-explore',
            refUrl: 'https://example.com/blog/',
            time: 1611234567890,
          },
        ],
        integrityToken: 'testtoken',
      });
      expect(window.fetch).toHaveBeenLastCalledWith(
        'https://portal.localhost/members/api/send-magic-link/',
        { body: expectedBody, headers: { 'Content-Type': 'application/json' }, method: 'POST' },
      );
    });
  });

  describe('data-members-cancel-subscription', () => {
    test('opens Portal when retention offers exist', () => {
      const siteUrl = 'https://portal.localhost';
      const doAction = vi.fn();
      const retentionOffer = getOfferData({ redemptionType: 'retention' });

      document.body.innerHTML = `
                <a data-members-cancel-subscription="sub_123">Cancel</a>
            `;

      handleDataAttributes({ siteUrl, offers: [retentionOffer], doAction });

      const button = document.querySelector('[data-members-cancel-subscription]');
      fireEvent.click(required(button));

      expect(doAction).toHaveBeenCalledWith('openPopup', {
        page: 'accountPlan',
        pageData: {
          subscriptionId: 'sub_123',
          action: 'cancel',
        },
      });
      expect(window.fetch).not.toHaveBeenCalled();
    });

    test('falls back to direct API call when no retention offers exist', async () => {
      const siteUrl = 'https://portal.localhost';
      const doAction = vi.fn();

      document.body.innerHTML = `
                <a data-members-cancel-subscription="sub_123">Cancel</a>
            `;

      handleDataAttributes({ siteUrl, offers: [], doAction });

      const button = document.querySelector('[data-members-cancel-subscription]');
      fireEvent.click(required(button));

      await waitFor(() => {
        expect(window.fetch).toHaveBeenCalled();
      });

      expect(doAction).not.toHaveBeenCalled();
      expect(window.fetch).toHaveBeenCalledWith('https://portal.localhost/members/api/session', {
        credentials: 'same-origin',
      });
    });

    test('ignores non-retention offers and uses direct API call', async () => {
      const siteUrl = 'https://portal.localhost';
      const doAction = vi.fn();
      const signupOffer = getOfferData({ redemptionType: 'signup' });

      document.body.innerHTML = `
                <a data-members-cancel-subscription="sub_123">Cancel</a>
            `;

      handleDataAttributes({ siteUrl, offers: [signupOffer], doAction });

      const button = document.querySelector('[data-members-cancel-subscription]');
      fireEvent.click(required(button));

      await waitFor(() => {
        expect(window.fetch).toHaveBeenCalled();
      });

      expect(doAction).not.toHaveBeenCalled();
      expect(window.fetch).toHaveBeenCalled();
    });
  });
});

const setup = async ({
  site,
  member = null,
  showPopup = true,
  waitForTrigger = true,
  offer = null,
  checkoutPlan = null,
}: {
  site: SiteFixture;
  member?: MemberFixture | null;
  offer?: OfferFixture | null;
  showPopup?: boolean;
  waitForTrigger?: boolean;
  checkoutPlan?: ReturnType<typeof setupGhostApi>['member']['checkoutPlan'] | null;
}) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
  ghostApi.init = vi.fn(() => {
    return Promise.resolve({
      site,
      member,
      offers: [],
    });
  });

  ghostApi.member.sendMagicLink = vi.fn(() => {
    return Promise.resolve({});
  });

  ghostApi.member.checkoutPlan = vi.fn(
    checkoutPlan ||
      (() => {
        return Promise.resolve();
      }),
  );

  ghostApi.site.offer = vi.fn(() => {
    return Promise.resolve({
      offers: [offer],
    });
  });

  const utils = appRender(<App api={ghostApi} showPopup={showPopup} />);

  const triggerButtonFrame = waitForTrigger
    ? await utils.findByTitle(/portal-trigger/i)
    : utils.queryByTitle(/portal-trigger/i);
  const popupFrame = utils.queryByTitle(/portal-popup/i);
  return {
    ghostApi,
    popupFrame,
    triggerButtonFrame,
    ...utils,
  };
};

describe('Portal Data attributes:', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    // Mock global fetch
    vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (String(url).includes('send-magic-link')) {
        return Promise.resolve(
          mockResponse({
            ok: true,
            json: async () => ({ success: true }),
          }),
        );
      }

      if (String(url).includes('api/session')) {
        return Promise.resolve(
          mockResponse({
            ok: true,
            text: async () => {
              return 'session-identity';
            },
          }),
        );
      }

      if (String(url).includes('create-stripe-checkout-session')) {
        return Promise.resolve(
          mockResponse({
            ok: true,
            json: async () => {
              return {
                publicKey: 'key-xyz',
              };
            },
          }),
        );
      }
      return Promise.resolve(mockResponse({}));
    });

    // Mock global Stripe
    vi.stubGlobal(
      'Stripe',
      vi.fn(() => {
        return {
          redirectToCheckout: () => {
            return Promise.resolve({});
          },
        };
      }),
    );

    // Mock window.location
    const locationMock = vi.fn();
    Object.defineProperty(window, 'location', { value: { assign: locationMock }, writable: true });
    window.location.href = new URL('https://portal.localhost').href;
    window.location.hash = '';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  describe('data-portal', () => {
    test('opens default portal page', async () => {
      document.body.innerHTML = `
                <div data-portal> </div>
            `;
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        showPopup: false,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      const portalElement = document.querySelector('[data-portal]');
      fireEvent.click(required(portalElement));
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
    });
  });

  describe('data-portal=signin', () => {
    test('opens Portal signin page', async () => {
      document.body.innerHTML = `
                <div data-portal="signin"> </div>
            `;
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        showPopup: false,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      const portalElement = document.querySelector('[data-portal]');
      fireEvent.click(required(portalElement));
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const loginTitle = within(iframeDocument(popupFrame)).queryByText(/sign in/i);
      expect(loginTitle).toBeInTheDocument();
    });
  });

  describe('data-portal=signup', () => {
    test('opens Portal signup page', async () => {
      document.body.innerHTML = `
                <div data-portal="signup"> </div>
            `;
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        showPopup: false,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      const portalElement = document.querySelector('[data-portal]');
      fireEvent.click(required(portalElement));
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const loginTitle = within(iframeDocument(popupFrame)).queryByText(/already a member/i);
      expect(loginTitle).toBeInTheDocument();
    });
  });

  describe('data-portal=signup/:tierid/monthly', () => {
    test('opens Portal signup page', async () => {
      const siteData = FixturesSite.singleTier.basic;
      const paidTier = siteData.products.find((p) => p.type === 'paid');

      document.body.innerHTML = `
                <div data-portal="signup/${required(paidTier).id}/monthly"> </div>
            `;
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        showPopup: false,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      const portalElement = document.querySelector('[data-portal]');
      fireEvent.click(required(portalElement));
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
    });
  });

  describe('data-portal=offers/:offerid', () => {
    test('opens Portal offer page when the Portal button is disabled', async () => {
      const siteData = {
        ...FixturesSite.singleTier.basic,
        portal_button: false,
      };

      document.body.innerHTML = `
                <div data-portal="offers/${FixtureOffer.id}"> </div>
            `;
      let { ghostApi, popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: siteData,
        showPopup: false,
        waitForTrigger: false,
        offer: FixtureOffer,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).not.toBeInTheDocument();

      const portalElement = document.querySelector('[data-portal]');
      await waitFor(() => {
        expect(portalElement).toHaveClass('gh-portal-close');
      });
      fireEvent.click(required(portalElement));

      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      // The offer page renders only after the async site.offer() request resolves.
      await waitFor(() => {
        expect(
          within(iframeDocument(popupFrame)).queryByText(FixtureOffer.display_title),
        ).toBeInTheDocument();
      });
      expect(ghostApi.member.checkoutPlan).not.toHaveBeenCalled();
    });

    test('does not open Portal when a paid member opens an offer link', async () => {
      document.body.innerHTML = `
                <button data-portal="offers/${FixtureOffer.id}">Offer</button>
            `;

      const { ghostApi, popupFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        member: FixtureMember.paid,
        showPopup: false,
        waitForTrigger: false,
        offer: FixtureOffer,
      });
      expect(popupFrame).not.toBeInTheDocument();

      const offerElement = document.querySelector('[data-portal^="offers"]');
      await waitFor(() => {
        expect(offerElement).toHaveClass('gh-portal-close');
      });

      fireEvent.click(required(offerElement));

      await waitFor(() => {
        expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument();
      });
      const notificationFrame = await utils.findByTitle(/portal-notification/i);
      expect(
        within(iframeDocument(notificationFrame)).queryByText(
          /You already have an active subscription\./i,
        ),
      ).toBeInTheDocument();
      expect(ghostApi.site.offer).not.toHaveBeenCalled();
      expect(ghostApi.member.checkoutPlan).not.toHaveBeenCalled();
    });

    test('closes a stale loading modal when a paid member opens an offer link', async () => {
      const paidTier = FixturesSite.singleTier.basic.products.find((p) => p.type === 'paid');
      const pendingCheckout = new Promise((resolve) => {
        void resolve;
      });

      document.body.innerHTML = `
                <button data-portal="signup/${required(paidTier).id}/monthly">Checkout</button>
                <button data-portal="offers/${FixtureOffer.id}">Offer</button>
            `;

      let { ghostApi, popupFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        member: FixtureMember.paid,
        showPopup: false,
        waitForTrigger: false,
        offer: FixtureOffer,
        checkoutPlan: () => pendingCheckout,
      });
      expect(popupFrame).not.toBeInTheDocument();

      const checkoutElement = document.querySelector('[data-portal^="signup"]');
      const offerElement = document.querySelector('[data-portal^="offers"]');
      await waitFor(() => {
        expect(checkoutElement).toHaveClass('gh-portal-close');
        expect(offerElement).toHaveClass('gh-portal-close');
      });

      fireEvent.click(required(checkoutElement));

      popupFrame = await utils.findByTitle(/portal-popup/i);
      await waitFor(() => {
        expect(within(iframeDocument(popupFrame)).queryByTestId('loaderIcon')).toBeInTheDocument();
      });

      fireEvent.click(required(offerElement));

      await waitFor(() => {
        expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument();
      });
      const notificationFrame = await utils.findByTitle(/portal-notification/i);
      expect(
        within(iframeDocument(notificationFrame)).queryByText(
          /You already have an active subscription\./i,
        ),
      ).toBeInTheDocument();
      expect(ghostApi.member.checkoutPlan).toHaveBeenCalledTimes(1);
      expect(ghostApi.site.offer).not.toHaveBeenCalled();
    });
  });

  describe('data-portal=share', () => {
    test('opens Portal share page', async () => {
      document.body.innerHTML = `
                <div data-portal="share"> </div>
            `;
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        showPopup: false,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      const portalElement = document.querySelector('[data-portal]');
      fireEvent.click(required(portalElement));
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const shareTitle = within(iframeDocument(popupFrame)).queryByText(/^Share$/i);
      expect(shareTitle).toBeInTheDocument();
    });
  });

  describe('data-portal=account', () => {
    test('opens Portal account home page', async () => {
      document.body.innerHTML = `
                <div data-portal="account"> </div>
            `;
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      const portalElement = document.querySelector('[data-portal]');
      fireEvent.click(required(portalElement));
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const accountHomeTitle = within(iframeDocument(popupFrame)).queryByText(/your account/i);
      expect(accountHomeTitle).toBeInTheDocument();
    });
  });

  describe('data-portal=account/plans', () => {
    test('opens Portal account plan page', async () => {
      document.body.innerHTML = `
                <div data-portal="account/plans"> </div>
            `;
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      const portalElement = document.querySelector('[data-portal]');
      fireEvent.click(required(portalElement));
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const accountPlanTitle = within(iframeDocument(popupFrame)).queryByText(/choose a plan/i);
      expect(accountPlanTitle).toBeInTheDocument();
    });
  });

  describe('data-portal=account/profile', () => {
    test('opens Portal account profile page', async () => {
      document.body.innerHTML = `
                <div data-portal="account/profile"> </div>
            `;
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixturesSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
      });
      expect(popupFrame).not.toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      const portalElement = document.querySelector('[data-portal]');
      fireEvent.click(required(portalElement));
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const accountProfileTitle = within(iframeDocument(popupFrame)).queryByText(
        /account settings/i,
      );
      expect(accountProfileTitle).toBeInTheDocument();
    });
  });

  describe('data-members-error', () => {
    test('displays error message when errorEl exists and network error occurs', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData();

      // Mock fetch to reject with a network error
      vi.mocked(window.fetch).mockImplementationOnce(() =>
        Promise.reject(new Error('Network error')),
      );

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
      });

      expect(errorEl.innerText).toBe('There was an error sending the email, please try again');
      expect(form.classList.add).toHaveBeenCalledWith('error');
      expect(window.fetch).toHaveBeenCalledTimes(1);
    });

    test('lets the form be submitted again after a network error', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData();

      vi.mocked(window.fetch).mockImplementationOnce(() =>
        Promise.reject(new Error('Network error')),
      );

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
      });

      expect(form.addEventListener).toHaveBeenCalledWith('submit', submitHandler);
      expect(form.classList.remove).toHaveBeenCalledWith('loading');
    });

    test('lets the form be submitted again after a bot challenge block', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData();

      vi.mocked(window.fetch).mockResolvedValueOnce(new Response('', { status: 449 }));

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
      });

      expect(errorEl.innerText).toBe('Unable to verify your request, please try again');
      expect(form.classList.add).toHaveBeenCalledWith('error');
      expect(form.addEventListener).toHaveBeenCalledWith('submit', submitHandler);
      expect(form.classList.remove).toHaveBeenCalledWith('loading');
    });

    test('handles error gracefully when errorEl is null', async () => {
      const { event, form, siteUrl, submitHandler } = getMockData();

      vi.mocked(window.fetch).mockImplementationOnce(() =>
        Promise.reject(new Error('Network error')),
      );

      await expect(
        formSubmitHandler({
          event,
          form,
          errorEl: null,
          siteUrl,
          submitHandler,
        }),
      ).resolves.not.toThrow();
      expect(form.classList.add).toHaveBeenCalledWith('error');
      expect(window.fetch).toHaveBeenCalledTimes(1);
    });

    test('handles error when email does not exist', async () => {
      const { event, form, errorEl, siteUrl, submitHandler } = getMockData();

      vi.mocked(window.fetch)
        .mockResolvedValueOnce(
          mockResponse({
            ok: true,
            text: async () => 'testtoken',
          }),
        )
        .mockResolvedValueOnce(
          mockResponse({
            ok: false,
            json: async () => ({ errors: [{ message: 'Failed to send magic link email' }] }),
            status: 400,
          }),
        );

      await formSubmitHandler({
        event,
        form,
        errorEl,
        siteUrl,
        submitHandler,
      });

      expect(window.fetch).toHaveBeenCalledTimes(2);
      expect(form.classList.add).toHaveBeenCalledWith('error');
      expect(errorEl.innerText).toBe('Failed to send magic link email');
    });
  });
});
