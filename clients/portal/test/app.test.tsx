import App from '../src/app';
import setupGhostApi from '../src/utils/api';
import { appRender, fireEvent } from './utils/test-utils';
import { withinFrame } from './utils/frame';
import { stubLocation } from './utils/location';
import { getPriceData, getProductData, getSiteData } from '../src/utils/fixtures-generator';
import { site as FixtureSite, member as FixtureMember } from './utils/test-fixtures';
import i18n from '../src/utils/i18n';
import { vi } from 'vitest';
import type { ListedCustomField } from '../src/utils/custom-fields';
import type { Member } from '../src/types/member';
import type { Site } from '../src/types/site';
import type { GiftRedemption } from '../src/utils/api';
import type { OpenGift } from '../src/components/pages/gift-manage-page';

vi.mock('../src/utils/i18n', () => ({
  default: {
    changeLanguage: vi.fn(),
    dir: vi.fn(),
    t: vi.fn((str) => str),
  },
  t: vi.fn((str) => str),
}));

type GiftLinkData = Awaited<ReturnType<App['fetchGiftRedemptionData']>>;

const createDeferred = <T = GiftLinkData,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return {
    promise,
    resolve,
    reject,
  };
};

const managedGift: OpenGift = {
  id: 'gift-id',
  state: 'scheduled',
  status: 'purchased',
  tier_name: 'Bronze',
  cadence: 'month',
  duration: 3,
  buyer_name: null,
  recipient_name: null,
  recipient_email: 'recipient@example.com',
  delivery_date: '2026-12-20',
  today: '2026-12-16',
  max_delivery_date: '2027-12-16',
  sent_at: null,
  link: null,
  expires_at: null,
};

const createPortalLink = (portal: string) => {
  const link = document.createElement('a');
  link.setAttribute('data-portal', portal);
  return link;
};

describe('App', function () {
  beforeEach(function () {
    // Stub window.location with a URL object so we have an expected origin
    stubLocation(new URL('http://example.com'));
  });

  function setupApi({ site = {}, member = {} }: { site?: Site; member?: Partial<Member> } = {}) {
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
    ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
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
    const ghostApi = setupApi({ site: FixtureSite.singleTier.basic });
    ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));

    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);
    await utils.findByTitle(/portal-popup/i);

    expect(ghostApi.member.customFields).toHaveBeenCalledTimes(1);
  });

  // A site newer than this build can list a field of a type the build doesn't know.
  test('leaves out, and warns about, a custom field of a type it does not know', async () => {
    stubLocation(new URL('http://example.com/#/portal/account/profile'));
    const ghostApi = setupApi({ site: FixtureSite.singleTier.basic });
    ghostApi.member.customFields = vi.fn(() =>
      Promise.resolve([
        { key: 'nickname', name: 'Nickname', type: 'short_text', access: { member: 'write' } },
        { key: 'birthday', name: 'Birthday', type: 'date', access: { member: 'write' } },
      ] satisfies ListedCustomField[]),
    );
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);
      const popupFrame = await utils.findByTitle(/portal-popup/i);
      const popup = withinFrame(popupFrame);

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

  test('opens the requested page from an SVG custom trigger', async () => {
    const trigger = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    trigger.setAttribute('data-portal', 'share');
    document.body.appendChild(trigger);
    try {
      const utils = appRender(
        <App api={setupApi()} showPopup={false} siteUrl="http://example.com" />,
      );
      await utils.findByTitle(/portal-trigger/i);

      fireEvent.click(trigger);

      const popup = withinFrame(await utils.findByTitle(/portal-popup/i));
      expect(await popup.findByRole('heading', { name: 'Share', level: 1 })).toBeInTheDocument();
    } finally {
      trigger.remove();
    }
  });

  test('shows gift redemption success notification when popup is open on load', async () => {
    stubLocation(
      new URL(
        'http://example.com/?action=subscribe&success=true#/portal/account?giftRedemption=true',
      ),
    );

    const ghostApi = setupApi();
    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);

    const popupFrame = await utils.findByTitle(/portal-popup/i);
    const notificationFrame = await utils.findByTitle(/portal-notification/i);

    expect(popupFrame).toBeInTheDocument();
    expect(notificationFrame).toBeInTheDocument();
    expect(
      withinFrame(notificationFrame).getByText("Gift redeemed! You're all set."),
    ).toBeInTheDocument();
  });

  test('shows gift redemption error notification when popup is open on load', async () => {
    stubLocation(
      new URL(
        'http://example.com/?action=subscribe&success=false#/portal/account?giftRedemption=true',
      ),
    );

    const ghostApi = setupApi();
    const utils = appRender(<App api={ghostApi} siteUrl="http://example.com" />);

    const popupFrame = await utils.findByTitle(/portal-popup/i);
    const notificationFrame = await utils.findByTitle(/portal-notification/i);

    expect(popupFrame).toBeInTheDocument();
    expect(notificationFrame).toBeInTheDocument();
    expect(
      withinFrame(notificationFrame).getByText('Gift could not be redeemed'),
    ).toBeInTheDocument();
    expect(
      withinFrame(notificationFrame).getByText('Something went wrong, please try again later.'),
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

    vi.mocked(i18n.changeLanguage).mock.calls.forEach((call) => {
      expect(call[0]).toBe('en');
    });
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

    await app.clickHandler({
      preventDefault: vi.fn(),
      currentTarget: createPortalLink('gift/redeem/%E0%A4%A'),
    });

    expect(app.fetchGiftRedemptionData).not.toHaveBeenCalled();
    expect(app.dispatchAction).not.toHaveBeenCalled();
  });

  test('drops stale custom-trigger gift redemption responses', async () => {
    const app = new App({ siteUrl: 'http://example.com' });
    const firstRequest = createDeferred();
    const secondRequest = createDeferred();

    app.setState = vi.fn((updatedState) => {
      const update =
        typeof updatedState === 'function' ? updatedState(app.state, app.props) : updatedState;
      app.state = { ...app.state, ...update };
    });
    app.state = {
      ...app.state,
      initStatus: 'success',
      site: FixtureSite.singleTier.basic,
    };
    app.fetchGiftRedemptionData = vi.fn(({ token }: { token: string }) => {
      return token === 'first-token' ? firstRequest.promise : secondRequest.promise;
    });

    const firstClick = app.clickHandler({
      preventDefault: vi.fn(),
      currentTarget: createPortalLink('gift/redeem/first-token'),
    });
    const secondClick = app.clickHandler({
      preventDefault: vi.fn(),
      currentTarget: createPortalLink('gift/redeem/second-token'),
    });

    secondRequest.resolve!({
      page: 'giftRedemption',
      pageData: {
        token: 'second-token',
      },
    });
    await secondClick;

    firstRequest.resolve!({
      page: 'giftRedemption',
      pageData: {
        token: 'first-token',
      },
    });
    await firstClick;

    expect(app.setState).toHaveBeenCalledTimes(1);
    expect(app.state.pageData!.token).toBe('second-token');
  });

  test('drops stale hashchange gift redemption responses', async () => {
    const app = new App({ siteUrl: 'http://example.com' });
    const firstRequest = createDeferred();
    const secondRequest = createDeferred();

    app.setState = vi.fn((updatedState) => {
      const update =
        typeof updatedState === 'function' ? updatedState(app.state, app.props) : updatedState;
      app.state = { ...app.state, ...update };
    });
    app.state = {
      ...app.state,
      site: FixtureSite.singleTier.basic,
      member: FixtureMember.free,
    };
    app.fetchGiftRedemptionData = vi.fn(({ token }: { token: string }) => {
      return token === 'first-token' ? firstRequest.promise : secondRequest.promise;
    });

    window.location.hash = '#/portal/gift/redeem/first-token';
    const firstUpdate = app.updateStateForPreviewLinks();

    window.location.hash = '#/portal/gift/redeem/second-token';
    const secondUpdate = app.updateStateForPreviewLinks();

    secondRequest.resolve!({
      showPopup: true,
      page: 'giftRedemption',
      pageData: {
        token: 'second-token',
      },
    });
    await secondUpdate;

    firstRequest.resolve!({
      showPopup: true,
      page: 'giftRedemption',
      pageData: {
        token: 'first-token',
      },
    });
    await firstUpdate;

    expect(app.state.pageData!.token).toBe('second-token');
    expect(app.setState).toHaveBeenCalledTimes(1);
  });

  test('keeps a delivery details link opened while an earlier gift redemption lookup fails', async () => {
    const app = new App({ siteUrl: 'http://example.com' });
    const redemption = createDeferred<{ gifts: GiftRedemption[] }>();
    app.GhostApi = setupApi();
    app.GhostApi.gift.fetchRedemptionData = vi.fn(() => redemption.promise);
    app.GhostApi.gift.fetchManageData = vi.fn(() => Promise.resolve({ gifts: [managedGift] }));
    app.setState = vi.fn((updatedState) => {
      const update =
        typeof updatedState === 'function' ? updatedState(app.state, app.props) : updatedState;
      app.state = { ...app.state, ...update };
    });
    app.state = {
      ...app.state,
      initStatus: 'success',
      site: FixtureSite.singleTier.basic,
      member: null,
    };
    const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});

    try {
      window.location.hash = '#/portal/gift/redeem/gift-token';
      const redemptionUpdate = app.updateStateForPreviewLinks();
      window.location.hash = '#/portal/gift/manage/gift-id/key';
      await app.updateStateForPreviewLinks();
      redemption.reject(new Error('Failed to fetch'));
      await redemptionUpdate;

      expect(app.state).toMatchObject({ showPopup: true, page: 'giftManage' });
      expect(pushState).not.toHaveBeenCalled();
    } finally {
      pushState.mockRestore();
    }
  });

  test('opens a delivery details link opened while the gift redemption link is loading', async () => {
    const ghostApi = setupApi();
    const redemption = createDeferred<{ gifts: GiftRedemption[] }>();
    ghostApi.gift.fetchRedemptionData = vi.fn(() => redemption.promise);
    ghostApi.gift.fetchManageData = vi.fn(() => Promise.resolve({ gifts: [managedGift] }));
    const app = new App({ siteUrl: 'http://example.com', api: ghostApi });
    window.location.hash = '#/portal/gift/redeem/gift-token';

    const data = app.fetchData();
    await vi.waitFor(() => expect(ghostApi.gift.fetchRedemptionData).toHaveBeenCalled());
    window.location.hash = '#/portal/gift/manage/gift-id/key';
    redemption.resolve({ gifts: [] });

    expect(await data).toMatchObject({ showPopup: true, page: 'giftManage' });
  });

  test.each([
    [
      'succeeds',
      (request: ReturnType<typeof createDeferred<unknown>>) =>
        request.resolve({ gifts: [managedGift] }),
    ],
    [
      'fails',
      (request: ReturnType<typeof createDeferred<unknown>>) =>
        request.reject(new Error('Failed to fetch')),
    ],
  ])(
    'keeps a page opened by a custom trigger when an earlier gift management lookup %s',
    async (_, finishLookup) => {
      const app = new App({ siteUrl: 'http://example.com' });
      const lookup = createDeferred<unknown>();
      app.GhostApi = setupApi();
      app.GhostApi.gift.fetchManageData = vi.fn(() => lookup.promise);
      app.setState = vi.fn((updatedState) => {
        const update =
          typeof updatedState === 'function' ? updatedState(app.state, app.props) : updatedState;
        app.state = { ...app.state, ...update };
      });
      app.state = {
        ...app.state,
        initStatus: 'success',
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
      };
      const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
      window.location.hash = '#/portal/gift/manage/gift-id/key';

      try {
        const update = app.updateStateForPreviewLinks();
        await app.clickHandler({
          preventDefault: vi.fn(),
          currentTarget: createPortalLink('signin'),
        });
        finishLookup(lookup);
        await update;

        expect(app.state).toMatchObject({ showPopup: true, page: 'signin' });
        expect(pushState).not.toHaveBeenCalled();
      } finally {
        pushState.mockRestore();
      }
    },
  );

  test.each([
    [
      'succeeds',
      (request: ReturnType<typeof createDeferred<unknown>>) =>
        request.resolve({ gifts: [managedGift] }),
    ],
    [
      'fails',
      (request: ReturnType<typeof createDeferred<unknown>>) =>
        request.reject(new Error('Failed to fetch')),
    ],
  ])(
    'keeps a page opened by the Portal button when an earlier gift management lookup %s',
    async (_, finishLookup) => {
      const app = new App({ siteUrl: 'http://example.com' });
      const lookup = createDeferred<unknown>();
      app.GhostApi = setupApi();
      app.GhostApi.gift.fetchManageData = vi.fn(() => lookup.promise);
      app.setState = vi.fn((updatedState) => {
        const update =
          typeof updatedState === 'function' ? updatedState(app.state, app.props) : updatedState;
        app.state = { ...app.state, ...update };
      });
      app.state = {
        ...app.state,
        initStatus: 'success',
        site: FixtureSite.singleTier.basic,
        member: null,
      };
      const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
      window.location.hash = '#/portal/gift/manage/gift-id/key';

      try {
        const update = app.updateStateForPreviewLinks();
        await app.dispatchAction('openPopup', { page: 'signup' });
        finishLookup(lookup);
        await update;

        expect(app.state).toMatchObject({ showPopup: true, page: 'signup' });
        expect(pushState).not.toHaveBeenCalled();
      } finally {
        pushState.mockRestore();
      }
    },
  );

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
    expect(previewData.offers![0]).toMatchObject({
      display_title: 'Before you go',
      display_description: 'Please stay',
      redemption_type: 'retention',
      type: 'percent',
      amount: 100,
      duration: 'repeating',
      duration_in_months: 2,
      cadence: 'month',
    });
    expect(previewData.offers![0]!.tier).toMatchObject({ id: 'product_123' });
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
      offers: previewData.offers,
      pageData: previewData.pageData,
    };

    const context = app.getContextFromState();
    const subscription = context.member!.subscriptions[0];

    expect(subscription!.price!.amount).toBe(yearlyPrice.amount);
    expect(subscription!.price!.interval).toBe('year');
    expect(subscription!.price!.price_id).toBe(yearlyPrice.id);
    expect(subscription!.tier).toMatchObject({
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

    expect(data.showPopup).toBe(true);
    expect(data.site!.portal_button).toBe(true);
    expect(data.site!.portal_plans).toContain('free');
    expect(data.site!.portal_plans).toContain('monthly');
    expect(data.site!.portal_plans).not.toContain('yearly');
    expect(data.site!.portal_signup_checkbox_required).toBe(false);
    expect(data.site!.portal_signup_gift_promotion).toBe(true);
    expect(data.site!.portal_account_gift_promotion).toBe(false);
    expect(data.site!.preview_theme).toBe('dark');
  });

  test('ignores invalid gift promotion preview values without dropping other overrides', () => {
    window.location.hash =
      '#/portal/preview?button=true&signupGiftPromotion=%7BINVALID&accountGiftPromotion=%22yes%22&previewTheme=dark';

    const app = new App({ siteUrl: 'http://example.com' });
    const data = app.fetchPreviewData();

    expect(data.showPopup).toBe(true);
    expect(data.site!.portal_button).toBe(true);
    expect(data.site!.portal_signup_gift_promotion).toBeUndefined();
    expect(data.site!.portal_account_gift_promotion).toBeUndefined();
    expect(data.site!.preview_theme).toBe('dark');
  });
});
