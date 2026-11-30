import { iframeDocument, required } from './utils/assertions';
import App from '../src/app';
import setupGhostApi from '../src/utils/api';
import { appRender, within } from './utils/test-utils';
import { getPriceData, getProductData, getSiteData } from '../src/utils/fixtures-generator';
import { site as FixtureSite, member as FixtureMember } from './utils/test-fixtures';
import { vi } from 'vitest';

const { changeLanguage } = vi.hoisted(() => ({
  changeLanguage: vi.fn<(locale: string) => void>(),
}));

vi.mock('../src/utils/i18n', () => ({
  default: {
    changeLanguage,
    dir: vi.fn(),
    t: vi.fn((str) => str),
  },
  t: vi.fn((str) => str),
}));

const createDeferred = <T,>() => {
  let resolve: ((value: T) => void) | undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });

  return {
    promise,
    resolve: required(resolve),
  };
};

describe('App', function () {
  beforeEach(function () {
    // Stub window.location with a URL object so we have an expected origin
    const location = new URL('http://example.com');
    Object.defineProperty(window, 'location', { value: location, writable: true });
  });

  function setupApi({ site = {}, member = {} } = {}) {
    const defaultSite = FixtureSite.singleTier.basic;
    const defaultMember = FixtureMember.free;

    const siteFixtures = {
      ...defaultSite,
      ...site,
    };

    const memberFixtures = {
      ...defaultMember,
      ...member,
    };

    const ghostApi = setupGhostApi({ siteUrl: 'http://example.com' });
    ghostApi.init = vi.fn(() => {
      return Promise.resolve({
        site: siteFixtures,
        member: memberFixtures,
        offers: [],
      });
    });

    return ghostApi;
  }

  // The fields are wanted by one page, but asking for them there means asking again on
  // every visit to it. Asked for here instead, beside the member, they cost the account
  // page no wait of its own and are asked for once.
  test('asks for the custom fields open to members while the rest of the app loads', async () => {
    const basic = FixtureSite.singleTier.basic;
    const ghostApi = setupApi({
      site: { ...basic, labs: { ...basic.labs, membersCustomFields: true } },
    });
    ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));

    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);
    await utils.findByTitle(/portal-popup/i);

    expect(ghostApi.member.customFields).toHaveBeenCalledTimes(1);
  });

  // A site newer than this build can list a field of a type the build doesn't know.
  test('leaves out, and warns about, a custom field of a type it does not know', async () => {
    Object.defineProperty(window, 'location', {
      value: new URL('http://example.com/#/portal/account/profile'),
      writable: true,
    });
    const basic = FixtureSite.singleTier.basic;
    const ghostApi = setupApi({
      site: { ...basic, labs: { ...basic.labs, membersCustomFields: true } },
    });
    ghostApi.member.customFields = vi.fn(() =>
      Promise.resolve([
        { key: 'nickname', name: 'Nickname', type: 'short_text', access: { member: 'write' } },
        { key: 'birthday', name: 'Birthday', type: 'date', access: { member: 'write' } },
      ]),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);
      const popupFrame = await utils.findByTitle(/portal-popup/i);
      const popup = within(iframeDocument(popupFrame));

      expect(await popup.findByLabelText('Nickname')).toBeInTheDocument();
      expect(popup.queryByText('Birthday')).not.toBeInTheDocument();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('custom field'), {
        key: 'birthday',
        type: 'date',
      });
    } finally {
      warn.mockRestore();
    }
  });

  test('does not ask for custom fields when the site does not have them', async () => {
    const ghostApi = setupApi();
    ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));

    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);
    await utils.findByTitle(/portal-popup/i);

    expect(ghostApi.member.customFields).not.toHaveBeenCalled();
  });

  test('transforms portal links on render', async () => {
    const link = document.createElement('a');
    link.setAttribute('href', 'http://example.com/#/portal/signup');
    document.body.appendChild(link);

    const ghostApi = setupApi();
    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);

    await utils.findByTitle(/portal-popup/i);

    expect(link.getAttribute('href')).toBe('#/portal/signup');
  });

  test('transforms share links on render', async () => {
    const link = document.createElement('a');
    link.setAttribute('href', 'http://example.com/#/share');
    document.body.appendChild(link);

    const ghostApi = setupApi();
    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);

    await utils.findByTitle(/portal-popup/i);

    expect(link.getAttribute('href')).toBe('#/share');
  });

  test('shows gift redemption success notification when popup is open on load', async () => {
    Object.defineProperty(window, 'location', {
      value: new URL(
        'http://example.com/?action=subscribe&success=true#/portal/account?giftRedemption=true',
      ),
      writable: true,
    });

    const ghostApi = setupApi();
    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);

    const popupFrame = await utils.findByTitle(/portal-popup/i);
    const notificationFrame = await utils.findByTitle(/portal-notification/i);

    expect(popupFrame).toBeInTheDocument();
    expect(notificationFrame).toBeInTheDocument();
    expect(
      within(iframeDocument(notificationFrame)).getByText("Gift redeemed! You're all set."),
    ).toBeInTheDocument();
  });

  test('shows gift redemption error notification when popup is open on load', async () => {
    Object.defineProperty(window, 'location', {
      value: new URL(
        'http://example.com/?action=subscribe&success=false#/portal/account?giftRedemption=true',
      ),
      writable: true,
    });

    const ghostApi = setupApi();
    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);

    const popupFrame = await utils.findByTitle(/portal-popup/i);
    const notificationFrame = await utils.findByTitle(/portal-notification/i);

    expect(popupFrame).toBeInTheDocument();
    expect(notificationFrame).toBeInTheDocument();
    expect(
      within(iframeDocument(notificationFrame)).getByText('Gift could not be redeemed'),
    ).toBeInTheDocument();
    expect(
      within(iframeDocument(notificationFrame)).getByText(
        'Something went wrong, please try again later.',
      ),
    ).toBeInTheDocument();
  });

  test('prefers locale prop over site locale for i18n language', async () => {
    const ghostApi = setupApi({
      site: {
        locale: 'de',
      },
    });

    const utils = appRender(<App api={ghostApi} locale="en" siteUrl="http://example.com" />);

    await utils.findByTitle(/portal-popup/i);

    expect(changeLanguage).toHaveBeenCalled();
    for (const [locale] of changeLanguage.mock.calls) {
      expect(locale).toBe('en');
    }
  });

  test('reloads page when popup closes with reloadOnPopupClose flag', () => {
    const app = new App({ siteUrl: 'http://example.com' });

    window.location.reload = vi.fn();

    app.state = { ...app.state, showPopup: false, reloadOnPopupClose: true };
    app.componentDidUpdate({}, { showPopup: true });

    expect(window.location.reload).toHaveBeenCalledTimes(1);
  });

  test('does not reload when popup closes without reloadOnPopupClose flag', () => {
    const app = new App({ siteUrl: 'http://example.com' });

    window.location.reload = vi.fn();

    app.state = { ...app.state, showPopup: false };
    app.componentDidUpdate({}, { showPopup: true });

    expect(window.location.reload).not.toHaveBeenCalled();
  });

  test('does not reload when reloadOnPopupClose is false', () => {
    const app = new App({ siteUrl: 'http://example.com' });

    window.location.reload = vi.fn();

    // Set reloadOnPopupClose to false explicitly and close the popup
    app.state = { ...app.state, showPopup: false, reloadOnPopupClose: false };
    app.componentDidUpdate({}, { showPopup: true });

    expect(window.location.reload).not.toHaveBeenCalled();
  });

  test('ignores malformed gift redemption tokens in hash links', async () => {
    window.location.hash = '#/portal/gift/redeem/%E0%A4%A';

    const app = new App({ siteUrl: 'http://example.com' });
    app.fetchGiftRedemptionData = vi.fn();

    const result = await app.fetchLinkData(FixtureSite.singleTier.basic, FixtureMember.free);

    expect(result).toEqual({});
    expect(app.fetchGiftRedemptionData).not.toHaveBeenCalled();
  });

  test('maps customized gift routes to explicit form steps', () => {
    const app = new App({ siteUrl: 'http://example.com' });

    expect(app.getPageFromLinkPath('gift')).toEqual({
      page: 'gift',
      pageData: { giftStep: 'plan' },
    });
    expect(app.getPageFromLinkPath('gift/delivery')).toEqual({
      page: 'gift',
      pageData: { giftStep: 'delivery' },
    });
  });

  test('ignores malformed gift redemption tokens in trigger links', async () => {
    const app = new App({ siteUrl: 'http://example.com' });
    app.dispatchAction = vi.fn();
    app.fetchGiftRedemptionData = vi.fn();
    app.state = {
      ...app.state,
      initStatus: 'success',
      site: FixtureSite.singleTier.basic,
    };

    await required(app.clickHandler)({
      preventDefault: vi.fn(),
      currentTarget: {
        dataset: {
          portal: 'gift/redeem/%E0%A4%A',
        },
      },
    });

    expect(app.fetchGiftRedemptionData).not.toHaveBeenCalled();
    expect(app.dispatchAction).not.toHaveBeenCalled();
  });

  test('drops stale custom-trigger gift redemption responses', async () => {
    const app = new App({ siteUrl: 'http://example.com' });
    const firstRequest = createDeferred<Awaited<ReturnType<App['fetchGiftRedemptionData']>>>();
    const secondRequest = createDeferred<Awaited<ReturnType<App['fetchGiftRedemptionData']>>>();

    app.setState = vi.fn((updatedState) => {
      app.state = { ...app.state, ...updatedState };
    });
    app.state = {
      ...app.state,
      initStatus: 'success',
      site: FixtureSite.singleTier.basic,
    };
    app.fetchGiftRedemptionData = vi.fn(({ token }) => {
      return token === 'first-token' ? firstRequest.promise : secondRequest.promise;
    });

    const firstClick = required(app.clickHandler)({
      preventDefault: vi.fn(),
      currentTarget: {
        dataset: {
          portal: 'gift/redeem/first-token',
        },
      },
    });
    const secondClick = required(app.clickHandler)({
      preventDefault: vi.fn(),
      currentTarget: {
        dataset: {
          portal: 'gift/redeem/second-token',
        },
      },
    });

    required(secondRequest.resolve)({
      showPopup: true,
      notification: null,
      page: 'giftRedemption',
      pageData: {
        token: 'second-token',
        gift: undefined,
      },
    });
    await secondClick;

    required(firstRequest.resolve)({
      showPopup: true,
      notification: null,
      page: 'giftRedemption',
      pageData: {
        token: 'first-token',
        gift: undefined,
      },
    });
    await firstClick;

    expect(app.setState).toHaveBeenCalledTimes(1);
    expect(app.state.pageData).toHaveProperty('token', 'second-token');
  });

  test('drops stale hashchange gift redemption responses', async () => {
    const app = new App({ siteUrl: 'http://example.com' });
    const firstRequest = createDeferred<Awaited<ReturnType<App['fetchGiftRedemptionData']>>>();
    const secondRequest = createDeferred<Awaited<ReturnType<App['fetchGiftRedemptionData']>>>();

    app.setState = vi.fn((updatedState) => {
      app.state = { ...app.state, ...updatedState };
    });
    app.state = {
      ...app.state,
      site: FixtureSite.singleTier.basic,
      member: FixtureMember.free,
    };
    app.fetchGiftRedemptionData = vi.fn(({ token }) => {
      return token === 'first-token' ? firstRequest.promise : secondRequest.promise;
    });

    window.location.hash = '#/portal/gift/redeem/first-token';
    const firstUpdate = app.updateStateForPreviewLinks();

    window.location.hash = '#/portal/gift/redeem/second-token';
    const secondUpdate = app.updateStateForPreviewLinks();

    required(secondRequest.resolve)({
      showPopup: true,
      notification: null,
      page: 'giftRedemption',
      pageData: {
        token: 'second-token',
        gift: undefined,
      },
    });
    await secondUpdate;

    required(firstRequest.resolve)({
      showPopup: true,
      notification: null,
      page: 'giftRedemption',
      pageData: {
        token: 'first-token',
        gift: undefined,
      },
    });
    await firstUpdate;

    expect(app.state.pageData).toHaveProperty('token', 'second-token');
    expect(app.setState).toHaveBeenCalledTimes(1);
  });

  test('parses retention offer preview query data into account cancellation flow', () => {
    const app = new App({ siteUrl: 'http://example.com' });
    const previewData = app.fetchOfferQueryStrData(
      'redemption_type=retention&display_title=Before%2520you%2520go&display_description=Please%2520stay&type=percent&amount=100&duration=repeating&duration_in_months=2&cadence=month&tier_id=product_123&enabled=false',
    );

    expect(previewData.page).toBe('accountPlan');
    expect(previewData.pageData).toMatchObject({
      action: 'cancel',
    });
    expect(previewData.offers).toHaveLength(1);
    expect(previewData.offers?.[0]).toMatchObject({
      display_title: 'Before you go',
      display_description: 'Please stay',
      redemption_type: 'retention',
      type: 'percent',
      amount: 100,
      duration: 'repeating',
      duration_in_months: 2,
      cadence: 'month',
    });
    expect(previewData.offers?.[0]?.tier).toMatchObject({ id: 'product_123' });
  });

  test('uses the selected tier price for retention offer preview members', () => {
    window.location.hash = '#/portal/preview/offer';

    const yearlyPrice = getPriceData({ interval: 'year', amount: 25000, currency: 'usd' });
    const paidProduct = getProductData({
      name: 'Pro',
      monthlyPrice: getPriceData({ interval: 'month', amount: 2500, currency: 'usd' }),
      yearlyPrice,
    });
    const site = getSiteData({
      products: [paidProduct],
      portalProducts: [paidProduct.id],
    });
    const app = new App({ siteUrl: 'http://example.com' });
    const previewData = app.fetchOfferQueryStrData(
      `redemption_type=retention&display_title=Stay&display_description=Please%2520stay&type=percent&amount=25&duration=forever&duration_in_months=0&cadence=year&tier_id=${paidProduct.id}`,
    );

    app.state = {
      ...app.state,
      site,
      page: previewData.page,
      offers: required(previewData.offers),
      pageData: previewData.pageData,
    };

    const context = app.getContextFromState();
    const subscription = context.member.subscriptions[0];

    expect(subscription.price.amount).toBe(yearlyPrice.amount);
    expect(subscription.price.interval).toBe('year');
    expect(subscription.price.price_id).toBe(yearlyPrice.id);
    expect(subscription.tier).toMatchObject({
      id: paidProduct.id,
      name: paidProduct.name,
    });
  });

  test('ignores a malformed preview hash instead of interrupting the product', () => {
    window.location.hash = '#/portal/preview?button={INVALID';

    const app = new App({ siteUrl: 'http://example.com' });

    let data;
    expect(() => {
      data = app.fetchPreviewData();
    }).not.toThrow();

    expect(data).toEqual({});
  });

  test('parses a valid preview hash', () => {
    window.location.hash =
      '#/portal/preview?button=true&isFree=true&isMonthly=true&isYearly=false&signupCheckboxRequired=false&signupGiftPromotion=true&accountGiftPromotion=false&previewTheme=dark';

    const app = new App({ siteUrl: 'http://example.com' });
    const data = app.fetchPreviewData();

    expect(data).toHaveProperty('showPopup', true);
    expect(data).toHaveProperty('site.portal_button', true);
    expect(data).toHaveProperty('site.portal_plans', expect.arrayContaining(['free']));
    expect(data).toHaveProperty('site.portal_plans', expect.arrayContaining(['monthly']));
    expect(data).not.toHaveProperty('site.portal_plans', expect.arrayContaining(['yearly']));
    expect(data).toHaveProperty('site.portal_signup_checkbox_required', false);
    expect(data).toHaveProperty('site.portal_signup_gift_promotion', true);
    expect(data).toHaveProperty('site.portal_account_gift_promotion', false);
    expect(data).toHaveProperty('site.preview_theme', 'dark');
  });

  test('ignores invalid gift promotion preview values without dropping other overrides', () => {
    window.location.hash =
      '#/portal/preview?button=true&signupGiftPromotion=%7BINVALID&accountGiftPromotion=%22yes%22&previewTheme=dark';

    const app = new App({ siteUrl: 'http://example.com' });
    const data = app.fetchPreviewData();

    expect(data).toHaveProperty('showPopup', true);
    expect(data).toHaveProperty('site.portal_button', true);
    expect(data).not.toHaveProperty('site.portal_signup_gift_promotion');
    expect(data).not.toHaveProperty('site.portal_account_gift_promotion');
    expect(data).toHaveProperty('site.preview_theme', 'dark');
  });
});
