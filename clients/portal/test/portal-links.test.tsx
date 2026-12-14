import App from '../src/app';
import {
  offer as FixtureOffer,
  site as FixtureSite,
  member as FixtureMember,
} from './utils/test-fixtures';
import { act } from '@testing-library/react';
import { appRender, fireEvent, waitFor, within } from './utils/test-utils';
import setupGhostApi from '../src/utils/api';
import { toDateValue } from '../src/utils/date-time';
import { GIFT_FORM_STATE_KEY, createGiftFormState } from '../src/components/pages/gift/form-state';
import { frameDocument, withinFrame } from './utils/frame';
import { jsonResponse, mockFetch, requestUrl } from './utils/fetch-mock';
import { stubLocation } from './utils/location';
import { getGiftRedemptionData } from './utils/gift-fixtures';
import type { Member } from '../src/types/member';
import type { ApiOffer } from '../src/types/offer';
import type { Site } from '../src/types/site';
import type { GhostApi } from '../src/utils/api';
import type { ListedCustomField } from '../src/utils/custom-fields';

const defaultGiftResponse = {
  gifts: [
    getGiftRedemptionData({
      token: 'gift-token-123',
      cadence: 'year',
      duration: 1,
      tier: {
        id: 'tier-gift',
        name: 'Bronze',
        description: null,
        benefits: [
          'Five great stories to read every day',
          'Videos and podcasts to charm and delight you',
        ],
      },
    }),
  ],
};

type SetupOptions = {
  site: Site;
  member?: Member | null;
  showPopup?: boolean;
  giftResponse?: typeof defaultGiftResponse;
  giftError?: Error | null;
  offer?: ApiOffer | null;
  customFields?: GhostApi['member']['customFields'];
};

const setup = async ({
  site,
  member = null,
  showPopup = true,
  giftResponse = defaultGiftResponse,
  giftError = null,
  offer = null,
  customFields = () => Promise.resolve([]),
}: SetupOptions) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
  ghostApi.member.customFields = vi.fn(customFields);

  ghostApi.init = vi.fn(() => {
    return Promise.resolve({
      site,
      member,
      offers: [],
    });
  });

  ghostApi.member.sendMagicLink = vi.fn(() => {
    return Promise.resolve({ success: true });
  });

  ghostApi.member.getIntegrityToken = vi.fn(() => {
    return Promise.resolve('testtoken');
  });

  ghostApi.member.checkoutPlan = vi.fn(() => {
    return Promise.resolve();
  });

  ghostApi.member.sessionData = vi.fn(() => {
    return Promise.resolve(member);
  });

  ghostApi.gift.fetchRedemptionData = vi.fn(() => {
    if (giftError) {
      return Promise.reject(giftError);
    }

    return Promise.resolve(giftResponse);
  });

  ghostApi.gift.redeem = vi.fn(() => {
    return Promise.resolve({
      gifts: giftResponse.gifts.slice(0, 1),
    });
  });

  ghostApi.site.offer = vi.fn(() => {
    return Promise.resolve({
      offers: offer ? [offer] : [],
    });
  });

  const utils = appRender(<App api={ghostApi} showPopup={showPopup} />);

  const triggerButtonFrame = await utils.findByTitle(/portal-trigger/i);
  const popupFrame = utils.queryByTitle(/portal-popup/i);
  return {
    ghostApi,
    popupFrame,
    triggerButtonFrame,
    ...utils,
  };
};

describe('Portal Data links:', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    // Mock global fetch
    mockFetch((url) => {
      if (url.includes('send-magic-link')) {
        return Promise.resolve(jsonResponse({ success: true }));
      }

      if (url.includes('api/session')) {
        return Promise.resolve(new Response('session-identity'));
      }

      if (url.includes('create-stripe-checkout-session')) {
        return Promise.resolve(
          jsonResponse({
            publicKey: 'key-xyz',
          }),
        );
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    });

    // Mock global Stripe
    window.Stripe = vi.fn(() => {
      return {
        redirectToCheckout: () => {
          return Promise.resolve({});
        },
        confirmCardPayment: vi.fn(),
        retrievePaymentIntent: vi.fn(),
      };
    });

    // Mock window.location
    const locationMock = vi.fn();
    stubLocation({ assign: locationMock });
    window.location.href = new URL('https://portal.localhost').href;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.location.hash = '';
  });
  describe('#/portal', () => {
    test('opens default portal page', async () => {
      window.location.hash = '#/portal';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const signupTitle = withinFrame(popupFrame).queryByText(/already a member/i);
      expect(signupTitle).toBeInTheDocument();
    });
  });

  describe('#/portal/signin', () => {
    test('opens portal signin page', async () => {
      window.location.hash = '#/portal/signin';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const loginTitle = withinFrame(popupFrame).queryByText(/sign in/i);
      expect(loginTitle).toBeInTheDocument();
    });
  });

  describe('#/portal/signup', () => {
    test('opens portal signup page', async () => {
      window.location.hash = '#/portal/signup';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const signupTitle = withinFrame(popupFrame).queryByText(/already a member/i);
      expect(signupTitle).toBeInTheDocument();
    });

    describe('on a paid-members only site', () => {
      describe('with only a free plan', () => {
        test('renders invite-only message and does not allow signups', async () => {
          window.location.hash = '#/portal/signup';
          const { popupFrame } = await setup({
            site: { ...FixtureSite.singleTier.onlyFreePlan, members_signup_access: 'paid' },
            member: null,
          });

          expect(popupFrame).toBeInTheDocument();

          const inviteOnlyMessage =
            withinFrame(popupFrame).queryByText(/This site is invite-only/i);
          expect(inviteOnlyMessage).toBeInTheDocument();
        });
      });

      describe('with paid plans', () => {
        test('allows paid signups', async () => {
          window.location.hash = '#/portal/signup';

          // Set up a paid-members only site with a free tier + 3 paid tiers
          const { popupFrame } = await setup({
            site: { ...FixtureSite.multipleTiers.basic, members_signup_access: 'paid' },
            member: null,
          });

          expect(popupFrame).toBeInTheDocument();

          const emailInput = withinFrame(popupFrame).getByLabelText(/email/i);
          const nameInput = withinFrame(popupFrame).getByLabelText(/name/i);
          const chooseBtns = withinFrame(popupFrame).queryAllByRole('button', {
            name: 'Choose',
          });

          expect(emailInput).toBeInTheDocument();
          expect(nameInput).toBeInTheDocument();

          // There should be 3 choose buttons, one for each paid tier
          expect(chooseBtns).toHaveLength(3);
        });
      });
    });
  });

  describe('#/share', () => {
    test('opens portal share page', async () => {
      window.location.hash = '#/share';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const shareTitle = withinFrame(popupFrame).queryByText(/^Share$/i);
      expect(shareTitle).toBeInTheDocument();
      const poweredBy = withinFrame(popupFrame).queryByText(/Powered by Ghost/i);
      expect(poweredBy).not.toBeInTheDocument();
    });
  });

  describe('#/portal/offers/:offerid', () => {
    test('does not open Portal when a paid member opens an offer link directly', async () => {
      window.location.hash = `#/portal/offers/${FixtureOffer.id}`;

      const { ghostApi, popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.paid,
        showPopup: false,
        offer: FixtureOffer,
      });

      expect(triggerButtonFrame).toBeInTheDocument();
      expect(popupFrame).not.toBeInTheDocument();
      expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument();
      const notificationFrame = await utils.findByTitle(/portal-notification/i);
      expect(
        withinFrame(notificationFrame).queryByText(/You already have an active subscription\./i),
      ).toBeInTheDocument();
      expect(ghostApi.site.offer).not.toHaveBeenCalled();
      expect(ghostApi.member.checkoutPlan).not.toHaveBeenCalled();
    });
  });

  describe('#/portal/signup/free', () => {
    test('opens free signup page and completes signup even if free plan is hidden', async () => {
      window.location.hash = '#/portal/signup/free';
      let { ghostApi, popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.multipleTiers.onlyPaidPlans,
        member: null,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      const popupIframeDocument = frameDocument(popupFrame);
      const emailInput = within(popupIframeDocument.documentElement).getByLabelText(/email/i);
      const nameInput = within(popupIframeDocument.documentElement).getByLabelText(/name/i);
      const submitButton = within(popupIframeDocument.documentElement).getByRole('button', {
        name: 'Sign up',
      });
      const signinButton = within(popupIframeDocument.documentElement).getByRole('button', {
        name: 'Sign in',
      });
      expect(popupFrame).toBeInTheDocument();
      expect(emailInput).toBeInTheDocument();
      expect(nameInput).toBeInTheDocument();
      expect(submitButton).toBeInTheDocument();
      expect(signinButton).toBeInTheDocument();
      const signupTitle = withinFrame(popupFrame).queryByText(/already a member/i);
      expect(signupTitle).toBeInTheDocument();

      // Fill out and submit the signup form
      fireEvent.change(nameInput, { target: { value: 'Jamie Larsen' } });
      fireEvent.change(emailInput, { target: { value: 'jamie@example.com' } });

      expect(emailInput).toHaveValue('jamie@example.com');
      expect(nameInput).toHaveValue('Jamie Larsen');

      fireEvent.click(submitButton);

      // Verify success message is shown
      const magicLink = await within(popupIframeDocument.documentElement).findByText(
        /now check your email/i,
      );
      expect(magicLink).toBeInTheDocument();

      // Verify the API was called with correct parameters
      expect(ghostApi.member.sendMagicLink).toHaveBeenCalledWith({
        email: 'jamie@example.com',
        emailType: 'signup',
        name: 'Jamie Larsen',
        plan: 'free',
        integrityToken: 'testtoken',
      });
    });

    describe('on a paid-members only site', () => {
      test('renders paid-members only message and does not allow signups', async () => {
        window.location.hash = '#/portal/signup/free';
        const { popupFrame } = await setup({
          site: { ...FixtureSite.multipleTiers.basic, members_signup_access: 'paid' },
          member: null,
        });

        expect(popupFrame).toBeInTheDocument();

        const paidMembersOnlyMessage = withinFrame(popupFrame).queryByText(
          /This site only accepts paid members/i,
        );
        expect(paidMembersOnlyMessage).toBeInTheDocument();
      });
    });
  });

  describe('#/portal/account', () => {
    test('opens portal account home page', async () => {
      window.location.hash = '#/portal/account';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const accountHomeTitle = withinFrame(popupFrame).queryByText(/your account/i);
      expect(accountHomeTitle).toBeInTheDocument();
    });
  });

  describe('#/portal/account/plans', () => {
    test('opens portal account plan page', async () => {
      window.location.hash = '#/portal/account/plans';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const accountPlanTitle = withinFrame(popupFrame).queryByText(/choose a plan/i);
      expect(accountPlanTitle).toBeInTheDocument();
    });
  });

  describe('#/portal/account/profile', () => {
    test('opens portal account profile page', async () => {
      window.location.hash = '#/portal/account/profile';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const accountProfileTitle = withinFrame(popupFrame).queryByText(/account settings/i);
      expect(accountProfileTitle).toBeInTheDocument();
    });
  });

  describe('#/portal/account/newsletter/help', () => {
    test('opens portal newsletter receiving help page', async () => {
      window.location.hash = '#/portal/account/newsletters/help';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const helpPageTitle = withinFrame(popupFrame).queryByText(/help! i'm not receiving emails/i);
      expect(helpPageTitle).toBeInTheDocument();
    });
  });

  describe('#/portal/account/newsletter/disabled', () => {
    test('opens portal newsletter receiving help page', async () => {
      window.location.hash = '#/portal/account/newsletters/disabled';
      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
      });
      expect(triggerButtonFrame).toBeInTheDocument();
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();
      const helpPageTitle = withinFrame(popupFrame).queryByText(/why has my email been disabled/i);
      expect(helpPageTitle).toBeInTheDocument();
    });
  });

  describe('#/portal/gift', () => {
    test('opens gift page', async () => {
      window.location.hash = '#/portal/gift';

      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        showPopup: false,
      });

      expect(triggerButtonFrame).toBeInTheDocument();

      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();

      const giftSubtitle = withinFrame(popupFrame).queryByText(
        /share a full membership.*with a friend or colleague/i,
      );
      expect(giftSubtitle).toBeInTheDocument();
    });

    test('opens the small invite-only popup without loading the gift card on invite-only sites', async () => {
      window.location.hash = '#/portal/gift';
      const loadedImages: string[] = [];
      vi.spyOn(window, 'Image').mockImplementation(function () {
        return {
          set src(url: string) {
            loadedImages.push(url);
          },
        };
      });

      const site = {
        ...FixtureSite.singleTier.basic,
        members_signup_access: 'invite',
      } satisfies Site;
      let { popupFrame, ...utils } = await setup({ site, showPopup: false });

      popupFrame = await utils.findByTitle(/portal-popup/i);
      const popup = withinFrame(popupFrame);
      expect(
        popup.getByText('This site is invite-only, contact the owner for access.'),
      ).toBeInTheDocument();
      expect(
        frameDocument(popupFrame).querySelector('.gh-portal-popup-container.full-size'),
      ).toBeNull();
      expect(loadedImages.filter((url) => url.includes('/gift/assets/'))).toEqual([]);
    });

    test('opens gift page when both promotion settings are disabled', async () => {
      window.location.hash = '#/portal/gift';

      const site = {
        ...FixtureSite.singleTier.basic,
        portal_signup_gift_promotion: false,
        portal_account_gift_promotion: false,
      };
      let { popupFrame, ...utils } = await setup({ site, showPopup: false });

      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(
        withinFrame(popupFrame).getByRole('heading', { name: 'Gift a membership' }),
      ).toBeInTheDocument();
    });

    test('opens a completed personalized gift at the delivery step', async () => {
      const site = {
        ...FixtureSite.singleTier.basic,
      };
      const productId = site.products.find((product) => product.type === 'paid')!.id;
      const draft = createGiftFormState({ buyerName: 'Jamie' });
      draft.plan.selectedDuration = 1;
      draft.plan.selectedProductId = productId;
      draft.plan.completed = true;
      draft.delivery.emailDraft.recipientEmail = 'recipient@example.com';
      draft.delivery.emailDraft.recipientName = 'Taylor';
      draft.delivery.emailDraft.message = 'Enjoy!';
      window.sessionStorage.setItem(GIFT_FORM_STATE_KEY, JSON.stringify(draft));
      window.location.hash = '#/portal/gift/delivery';

      let { popupFrame, ...utils } = await setup({ site, showPopup: false });
      popupFrame = await utils.findByTitle(/portal-popup/i);
      const popupDocument = frameDocument(popupFrame);

      expect(within(popupDocument.documentElement).getByLabelText("Recipient's email")).toHaveValue(
        'recipient@example.com',
      );
      expect(within(popupDocument.documentElement).getByLabelText("Recipient's name")).toHaveValue(
        'Taylor',
      );
      expect(within(popupDocument.documentElement).getByLabelText('Optional message')).toHaveValue(
        'Enjoy!',
      );
    });

    test('clears a personalized gift draft when Escape closes Portal', async () => {
      window.location.hash = '#/portal/gift';
      const site = {
        ...FixtureSite.singleTier.basic,
      };
      let { popupFrame, ...utils } = await setup({ site, showPopup: false });
      popupFrame = await utils.findByTitle(/portal-popup/i);
      const popupDocument = frameDocument(popupFrame);
      fireEvent.change(within(popupDocument.documentElement).getByLabelText('Your name'), {
        target: { value: 'Jamie' },
      });
      expect(window.sessionStorage.getItem(GIFT_FORM_STATE_KEY)).not.toBeNull();

      fireEvent.keyDown(popupDocument.body, { key: 'Escape' });

      await waitFor(() => expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument());
      expect(window.sessionStorage.getItem(GIFT_FORM_STATE_KEY)).toBeNull();
    });

    test('closes Portal when browser Back returns from Gift to a non-Portal fragment', async () => {
      window.location.hash = '#/portal/gift';
      const site = {
        ...FixtureSite.singleTier.basic,
      };
      let { popupFrame, ...utils } = await setup({ site, showPopup: false });
      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();

      window.location.hash = '#comments';
      window.dispatchEvent(new HashChangeEvent('hashchange'));

      await waitFor(() => expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument());
    });

    test('clears a personalized gift draft when browser Back returns to another Portal page', async () => {
      window.location.hash = '#/portal/gift';
      const site = {
        ...FixtureSite.singleTier.basic,
      };
      let { popupFrame, ...utils } = await setup({ site, showPopup: false });
      popupFrame = await utils.findByTitle(/portal-popup/i);
      const popup = withinFrame(popupFrame);

      fireEvent.change(popup.getByLabelText('Your name'), { target: { value: 'Jamie' } });
      expect(window.sessionStorage.getItem(GIFT_FORM_STATE_KEY)).not.toBeNull();

      window.location.hash = '#/portal/signup';
      window.dispatchEvent(new HashChangeEvent('hashchange'));

      await waitFor(() => expect(popup.getByLabelText('Name')).toBeInTheDocument());
      expect(window.sessionStorage.getItem(GIFT_FORM_STATE_KEY)).toBeNull();
    });

    test('does not open when Stripe is disconnected', async () => {
      window.location.hash = '#/portal/gift';

      const { popupFrame, triggerButtonFrame } = await setup({
        site: FixtureSite.singleTier.withoutStripe,
        showPopup: false,
      });

      expect(triggerButtonFrame).toBeInTheDocument();
      expect(popupFrame).not.toBeInTheDocument();
    });
  });

  describe('#/portal/gift/redeem/<token>', () => {
    const giftRedemptionHash = '#/portal/gift/redeem/gift-token-123';

    const setupGiftRedemption = async ({
      giftError = null,
      giftResponse = defaultGiftResponse,
    }: Pick<SetupOptions, 'giftError' | 'giftResponse'> = {}) => {
      window.location.hash = giftRedemptionHash;

      return setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
        giftError,
        giftResponse,
      });
    };

    const expectGiftRedemptionErrorToast = async ({
      utils,
      subtitle,
    }: {
      utils: Pick<Awaited<ReturnType<typeof setup>>, 'findByTitle' | 'queryByTitle'>;
      subtitle: RegExp;
    }) => {
      const notificationFrame = await utils.findByTitle(/portal-notification/i);
      expect(notificationFrame).toBeInTheDocument();
      expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument();

      const notificationIframeDocument = frameDocument(notificationFrame);
      expect(
        await within(notificationIframeDocument.documentElement).findByText(
          /Gift could not be redeemed/i,
        ),
      ).toBeInTheDocument();
      expect(
        within(notificationIframeDocument.documentElement).queryByText(subtitle),
      ).toBeInTheDocument();
    };

    test('renders a toast error when gift has expired', async () => {
      const { ghostApi, triggerButtonFrame, ...utils } = await setupGiftRedemption({
        giftError: Object.assign(new Error('This gift has expired.'), { code: 'GIFT_EXPIRED' }),
      });

      expect(triggerButtonFrame).toBeInTheDocument();
      expect(ghostApi.gift.fetchRedemptionData).toHaveBeenCalledWith({ token: 'gift-token-123' });

      await expectGiftRedemptionErrorToast({
        utils,
        subtitle: /This gift has expired\./i,
      });
    });

    test('renders a toast error when gift has already been redeemed', async () => {
      const { ghostApi, triggerButtonFrame, ...utils } = await setupGiftRedemption({
        giftError: Object.assign(new Error('This gift has already been redeemed.'), {
          code: 'GIFT_REDEEMED',
        }),
      });

      expect(triggerButtonFrame).toBeInTheDocument();
      expect(ghostApi.gift.fetchRedemptionData).toHaveBeenCalledWith({ token: 'gift-token-123' });

      await expectGiftRedemptionErrorToast({
        utils,
        subtitle: /This gift has already been redeemed\./i,
      });
    });

    test('renders a toast error when logged-in member already has an active subscription', async () => {
      const { ghostApi, triggerButtonFrame, ...utils } = await setupGiftRedemption({
        giftError: Object.assign(new Error('You already have an active subscription.'), {
          code: 'GIFT_PAID_MEMBER',
        }),
      });

      expect(triggerButtonFrame).toBeInTheDocument();
      expect(ghostApi.gift.fetchRedemptionData).toHaveBeenCalledWith({ token: 'gift-token-123' });

      await expectGiftRedemptionErrorToast({
        utils,
        subtitle: /You already have an active subscription\./i,
      });
    });

    test('renders a toast error when gift link is invalid', async () => {
      const { ghostApi, triggerButtonFrame, ...utils } = await setupGiftRedemption({
        giftError: Object.assign(new Error('Gift not found'), { code: 'GIFT_NOT_FOUND' }),
      });

      expect(triggerButtonFrame).toBeInTheDocument();
      expect(ghostApi.gift.fetchRedemptionData).toHaveBeenCalledWith({ token: 'gift-token-123' });

      await expectGiftRedemptionErrorToast({
        utils,
        subtitle: /This gift link is invalid\./i,
      });
    });

    test('renders gift redemption popup without name/email inputs for a logged-in free member', async () => {
      let { ghostApi, popupFrame, triggerButtonFrame, ...utils } = await setupGiftRedemption();

      expect(triggerButtonFrame).toBeInTheDocument();

      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();

      const popupIframeDocument = frameDocument(popupFrame);
      expect(
        await within(popupIframeDocument.documentElement).findByText(
          /You've been gifted a membership/i,
        ),
      ).toBeInTheDocument();
      expect(
        within(popupIframeDocument.documentElement).queryAllByText(/Bronze/i),
      ).not.toHaveLength(0);
      expect(
        within(popupIframeDocument.documentElement).queryAllByText(/1 year/i),
      ).not.toHaveLength(0);
      expect(
        within(popupIframeDocument.documentElement).queryByText(
          /Five great stories to read every day/i,
        ),
      ).toBeInTheDocument();
      expect(
        within(popupIframeDocument.documentElement).queryByLabelText(/your name/i),
      ).not.toBeInTheDocument();
      expect(
        within(popupIframeDocument.documentElement).queryByLabelText(/your email/i),
      ).not.toBeInTheDocument();
      expect(popupIframeDocument.querySelector('.gh-gift-redemption-form')).not.toBeInTheDocument();
      expect(ghostApi.gift.fetchRedemptionData).toHaveBeenCalledWith({ token: 'gift-token-123' });
    });

    test('renders name/email inputs for an anonymous visitor', async () => {
      window.location.hash = giftRedemptionHash;

      let { ghostApi, popupFrame, triggerButtonFrame, ...utils } = await setup({
        site: FixtureSite.singleTier.basic,
        member: null,
        showPopup: false,
      });

      expect(triggerButtonFrame).toBeInTheDocument();

      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();

      const popupIframeDocument = frameDocument(popupFrame);
      expect(
        within(popupIframeDocument.documentElement).getByLabelText(/your name/i),
      ).toBeInTheDocument();
      expect(
        within(popupIframeDocument.documentElement).getByLabelText(/your email/i),
      ).toBeInTheDocument();
      expect(ghostApi.gift.fetchRedemptionData).toHaveBeenCalledWith({ token: 'gift-token-123' });
    });
  });

  describe('#/portal/gift/manage/<id>/<key>', () => {
    const giftId = '6b167c116e2a8031d7e12d84';
    const key = 'a1b2c3d4'.repeat(8);
    const scheduledGift = {
      id: giftId,
      state: 'scheduled',
      tier_name: 'Bronze',
      cadence: 'year',
      duration: 1,
      buyer_name: 'Buyer',
      recipient_name: 'Recipient',
      recipient_email: 'recipient@example.com',
      delivery_date: '2026-12-24',
      today: '2026-12-07',
      max_delivery_date: '2027-12-01',
      status: 'purchased',
      sent_at: null,
      link: null,
      expires_at: '2027-12-24T23:59:59.000Z',
    };
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });

    // Answers at the network, so the real API helper reads the response.
    const openManageLink = async ({
      id = giftId,
      respond,
    }: {
      id?: string;
      respond: () => Promise<Response>;
    }) => {
      const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {});
      const otherRequests = vi.mocked(window.fetch).getMockImplementation()!;
      vi.mocked(window.fetch).mockImplementation((url, options) =>
        requestUrl(url).includes('/gifts/manage/') ? respond() : otherRequests(url, options),
      );
      window.location.pathname = '/';
      window.location.search = '';
      window.location.hash = `#/portal/gift/manage/${id}/${key}`;

      const utils = await setup({ site: FixtureSite.singleTier.basic, showPopup: false });
      expect(window.fetch).toHaveBeenCalledWith(
        `https://example.com/members/api/gifts/manage/${id}/${key}/`,
        expect.objectContaining({ method: 'GET' }),
      );

      return { ...utils, pushState };
    };

    const expectOnlyNotice = async ({
      utils,
      message,
    }: {
      utils: Awaited<ReturnType<typeof openManageLink>>;
      message: string;
    }) => {
      const notificationFrame = await utils.findByTitle(/portal-notification/i);
      const notice = withinFrame(notificationFrame);

      expect(await notice.findByText(message)).toBeInTheDocument();
      expect(utils.queryByTitle(/portal-popup/i)).not.toBeInTheDocument();
      expect(utils.pushState).toHaveBeenCalledWith('', document.title, '/');
    };

    test.each([
      {
        name: 'the connection drops',
        respond: () => Promise.reject(new TypeError('Failed to fetch')),
      },
      {
        name: 'the server fails',
        respond: () =>
          Promise.resolve(json(500, { errors: [{ message: 'An unexpected error occurred.' }] })),
      },
      {
        name: 'the server is unavailable',
        respond: () => Promise.resolve(new Response('Service Unavailable', { status: 503 })),
      },
      {
        name: 'there are too many requests',
        respond: () =>
          Promise.resolve(json(429, { errors: [{ message: 'Too many requests.', code: null }] })),
      },
    ])('asks to try again later when $name', async ({ respond }) => {
      const utils = await openManageLink({ respond });

      await expectOnlyNotice({ utils, message: 'Something went wrong, please try again later.' });
    });

    test.each([
      { name: 'a link that does not match a gift', id: giftId },
      { name: 'a link with a malformed id', id: 'not-an-id' },
    ])('says $name is no longer valid', async ({ id }) => {
      const utils = await openManageLink({
        id,
        respond: () =>
          Promise.resolve(
            json(404, { errors: [{ message: 'Gift not found.', code: 'GIFT_NOT_FOUND' }] }),
          ),
      });

      await expectOnlyNotice({ utils, message: 'This link is no longer valid.' });
    });

    test('says a redeemed gift has been redeemed, without opening the page', async () => {
      const utils = await openManageLink({
        respond: () =>
          Promise.resolve(json(200, { gifts: [{ state: 'closed', status: 'redeemed' }] })),
      });

      await expectOnlyNotice({ utils, message: 'This gift has already been redeemed.' });
    });

    test('loads the latest management link when the hash changes during setup', async () => {
      let completeInitial!: (response: Response) => void;
      const initial = new Promise<Response>((resolve) => {
        completeInitial = resolve;
      });
      const latestId = '6b167c116e2a8031d7e12d86';
      const otherRequests = vi.mocked(window.fetch).getMockImplementation()!;
      vi.mocked(window.fetch).mockImplementation((url, options) => {
        if (requestUrl(url).includes(`/gifts/manage/${giftId}/`)) {
          return initial;
        }
        if (requestUrl(url).includes(`/gifts/manage/${latestId}/`)) {
          return Promise.resolve(
            json(200, {
              gifts: [{ ...scheduledGift, id: latestId, recipient_email: 'latest@example.com' }],
            }),
          );
        }
        return otherRequests(url, options);
      });
      window.location.search = '';
      window.location.hash = `#/portal/gift/manage/${giftId}/${key}`;
      const ready = setup({ site: FixtureSite.singleTier.basic, showPopup: false });
      await waitFor(() =>
        expect(window.fetch).toHaveBeenCalledWith(
          expect.stringContaining(giftId),
          expect.anything(),
        ),
      );
      await act(async () => {
        window.location.hash = `#/portal/gift/manage/${latestId}/${key}`;
        window.dispatchEvent(new Event('hashchange'));
        completeInitial(json(200, { gifts: [scheduledGift] }));
      });
      const utils = await ready;
      const page = withinFrame(await utils.findByTitle(/portal-popup/i));
      expect(await page.findByLabelText("Recipient's email")).toHaveValue('latest@example.com');
    });

    test('opens a page chosen during setup after the link turns out to be redeemed', async () => {
      let completeCustomFields!: (fields: ListedCustomField[]) => void;
      const customFields = new Promise<ListedCustomField[]>((resolve) => {
        completeCustomFields = resolve;
      });
      // Clearing the link takes the hash with it, as in a browser.
      vi.spyOn(window.history, 'pushState').mockImplementation(() => {
        window.location.hash = '';
      });
      const otherRequests = vi.mocked(window.fetch).getMockImplementation()!;
      vi.mocked(window.fetch).mockImplementation((url, options) =>
        requestUrl(url).includes('/gifts/manage/')
          ? Promise.resolve(json(200, { gifts: [{ state: 'closed', status: 'redeemed' }] }))
          : otherRequests(url, options),
      );
      window.location.search = '';
      window.location.hash = `#/portal/gift/manage/${giftId}/${key}`;
      const ready = setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
        showPopup: false,
        customFields: () => customFields,
      });
      await waitFor(() => expect(window.history.pushState).toHaveBeenCalled());
      await act(async () => {
        window.location.hash = '#/portal/account';
        window.dispatchEvent(new Event('hashchange'));
        completeCustomFields([]);
      });
      const utils = await ready;
      const page = withinFrame(await utils.findByTitle(/portal-popup/i));
      expect(await page.findByText('Your account')).toBeInTheDocument();
    });

    test.each([200, 404])(
      'ignores a stale management response (%s) after a new link opens',
      async (status) => {
        let completeOldRequest!: (response: Response) => void;
        const oldResponse = new Promise<Response>((resolve) => {
          completeOldRequest = resolve;
        });
        const utils = await openManageLink({
          respond: () => Promise.resolve(json(200, { gifts: [scheduledGift] })),
        });
        const pendingId = '6b167c116e2a8031d7e12d85';
        const latestId = '6b167c116e2a8031d7e12d86';
        const otherRequests = vi.mocked(window.fetch).getMockImplementation()!;
        vi.mocked(window.fetch).mockImplementation((url, options) => {
          if (requestUrl(url).includes(`/gifts/manage/${pendingId}/`)) {
            return oldResponse;
          }
          if (requestUrl(url).includes(`/gifts/manage/${latestId}/`)) {
            return Promise.resolve(
              json(200, {
                gifts: [{ ...scheduledGift, id: latestId, recipient_email: 'latest@example.com' }],
              }),
            );
          }
          return otherRequests(url, options);
        });
        const navigate = (id: string) => {
          window.location.hash = `#/portal/gift/manage/${id}/${key}`;
          window.dispatchEvent(new Event('hashchange'));
        };
        const oldPage = withinFrame(await utils.findByTitle(/portal-popup/i));
        expect(oldPage.getByRole('button', { name: 'Save' })).toBeEnabled();
        await act(async () => navigate(pendingId));
        expect(oldPage.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
        expect(window.fetch).toHaveBeenCalledWith(
          expect.stringContaining(pendingId),
          expect.anything(),
        );
        await act(async () => navigate(latestId));
        const page = withinFrame(await utils.findByTitle(/portal-popup/i));
        await waitFor(() =>
          expect(page.getByLabelText("Recipient's email")).toHaveValue('latest@example.com'),
        );

        await act(async () =>
          completeOldRequest(
            json(
              status,
              status === 200
                ? {
                    gifts: [
                      { ...scheduledGift, id: pendingId, recipient_email: 'old@example.com' },
                    ],
                  }
                : { errors: [{ code: 'GIFT_NOT_FOUND' }] },
            ),
          ),
        );

        expect(page.getByLabelText("Recipient's email")).toHaveValue('latest@example.com');
        expect(utils.pushState).not.toHaveBeenCalled();
        expect(utils.queryByTitle(/portal-notification/i)).not.toBeInTheDocument();
      },
    );

    test('opens the page for a scheduled gift', async () => {
      const utils = await openManageLink({
        respond: () => Promise.resolve(json(200, { gifts: [scheduledGift] })),
      });

      const popupFrame = await utils.findByTitle(/portal-popup/i);
      const page = withinFrame(popupFrame);
      expect(await page.findByText('Gift delivery details')).toBeInTheDocument();
      expect(page.getByLabelText("Recipient's email")).toHaveValue('recipient@example.com');
      expect(utils.queryByTitle(/portal-notification/i)).not.toBeInTheDocument();
    });
  });

  describe('?stripe=gift-purchase-success', () => {
    test('opens gift success page for immediate email delivery', async () => {
      const site = {
        ...FixtureSite.singleTier.basic,
      };
      const tierId = site.products.find((product) => product.type === 'paid')!.id;
      window.location.href = `https://portal.localhost/?stripe=gift-purchase-success&gift_token=abc123&gift_tier=${tierId}&gift_cadence=year&gift_duration=12&gift_delivery=email`;
      window.location.search = `?stripe=gift-purchase-success&gift_token=abc123&gift_tier=${tierId}&gift_cadence=year&gift_duration=12&gift_delivery=email`;
      window.location.hash = '';
      window.location.pathname = '/';
      window.sessionStorage.setItem(GIFT_FORM_STATE_KEY, 'saved-draft');

      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site,
        showPopup: false,
      });

      expect(triggerButtonFrame).toBeInTheDocument();

      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();

      const giftTitle = withinFrame(popupFrame).queryByText(/your gift is on its way/i);
      expect(giftTitle).toBeInTheDocument();

      const redeemUrl = withinFrame(popupFrame).queryByText(/\/gift\/abc123$/);
      expect(redeemUrl).toBeInTheDocument();

      const duration = withinFrame(popupFrame).queryByText('1 year');
      expect(duration).toBeInTheDocument();
      expect(window.sessionStorage.getItem(GIFT_FORM_STATE_KEY)).toBeNull();
    });

    test('opens gift success page with scheduled delivery wording for a future date', async () => {
      const site = {
        ...FixtureSite.singleTier.basic,
      };
      const tierId = site.products.find((product) => product.type === 'paid')!.id;
      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + 60);
      const deliveryDateValue = toDateValue(futureDate);
      const scheduledAtValue = futureDate.getTime();
      const formattedDeliveryDate = futureDate.toLocaleDateString('en-GB', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
      window.location.href = `https://portal.localhost/?stripe=gift-purchase-success&gift_token=abc123&gift_tier=${tierId}&gift_cadence=year&gift_duration=12&gift_delivery=email&gift_delivery_date=${deliveryDateValue}&gift_scheduled_at=${scheduledAtValue}`;
      window.location.search = `?stripe=gift-purchase-success&gift_token=abc123&gift_tier=${tierId}&gift_cadence=year&gift_duration=12&gift_delivery=email&gift_delivery_date=${deliveryDateValue}&gift_scheduled_at=${scheduledAtValue}`;
      window.location.hash = '';
      window.location.pathname = '/';

      let { popupFrame, triggerButtonFrame, ...utils } = await setup({
        site,
        showPopup: false,
      });

      expect(triggerButtonFrame).toBeInTheDocument();

      popupFrame = await utils.findByTitle(/portal-popup/i);
      expect(popupFrame).toBeInTheDocument();

      const giftTitle = withinFrame(popupFrame).queryByText(/your gift is scheduled/i);
      expect(giftTitle).toBeInTheDocument();

      const deliveryDate = withinFrame(popupFrame).queryByText(
        new RegExp(formattedDeliveryDate, 'i'),
      );
      expect(deliveryDate).toBeInTheDocument();

      const redeemUrl = withinFrame(popupFrame).queryByText(/\/gift\/abc123$/);
      expect(redeemUrl).toBeInTheDocument();

      const duration = withinFrame(popupFrame).queryByText('1 year');
      expect(duration).toBeInTheDocument();
    });

    test('does not open gift success page when gift_token is missing', async () => {
      window.location.href = 'https://portal.localhost/?stripe=gift-purchase-success';
      window.location.search = '?stripe=gift-purchase-success';
      window.location.hash = '';
      window.location.pathname = '/';
      window.sessionStorage.setItem(GIFT_FORM_STATE_KEY, 'saved-draft');

      const { popupFrame, triggerButtonFrame } = await setup({
        site: FixtureSite.singleTier.basic,
        showPopup: false,
      });

      expect(triggerButtonFrame).toBeInTheDocument();
      expect(popupFrame).not.toBeInTheDocument();
      expect(window.sessionStorage.getItem(GIFT_FORM_STATE_KEY)).toBe('saved-draft');
    });
  });

  describe('unauthenticated account page access', () => {
    test.each([
      { path: 'account', label: 'account' },
      { path: 'account/plans', label: 'account/plans' },
      { path: 'account/profile', label: 'account/profile' },
      { path: 'account/newsletters', label: 'account/newsletters' },
    ])(
      '#/portal/$label redirects to signin with redirect URL when not logged in',
      async ({ path }) => {
        window.location.hash = `#/portal/${path}`;
        let { ghostApi, popupFrame, triggerButtonFrame, ...utils } = await setup({
          site: FixtureSite.singleTier.basic,
          member: null,
          showPopup: false,
        });
        expect(triggerButtonFrame).toBeInTheDocument();
        popupFrame = await utils.findByTitle(/portal-popup/i);
        expect(popupFrame).toBeInTheDocument();

        // Should show signin page instead of account page
        const popupIframeDocument = frameDocument(popupFrame);
        const signinTitle = within(popupIframeDocument.documentElement).queryByText(/sign in/i);
        expect(signinTitle).toBeInTheDocument();

        // Fill in email and submit to verify the redirect URL is passed through
        const emailInput = within(popupIframeDocument.documentElement).getByLabelText(/email/i);
        const submitButton = within(popupIframeDocument.documentElement).getByRole('button', {
          name: 'Continue',
        });
        fireEvent.change(emailInput, { target: { value: 'test@example.com' } });
        fireEvent.click(submitButton);

        await waitFor(() => {
          expect(ghostApi.member.sendMagicLink).toHaveBeenCalledWith(
            expect.objectContaining({
              email: 'test@example.com',
              emailType: 'signin',
              redirect: `https://portal.localhost#/portal/${path}/`,
            }),
          );
        });
      },
    );
  });

  describe('hashchange account page access', () => {
    test.each([
      { path: 'account', expectedText: /your account/i },
      { path: 'account/plans', expectedText: /choose a plan/i },
      { path: 'account/profile', expectedText: /account settings/i },
    ])(
      '#/portal/$path opens account page via hashchange when logged in',
      async ({ path, expectedText }) => {
        // Start with no hash — simulates an already-loaded page
        window.location.hash = '';
        let { popupFrame, triggerButtonFrame, ...utils } = await setup({
          site: FixtureSite.singleTier.basic,
          member: FixtureMember.free,
          showPopup: false,
        });
        expect(triggerButtonFrame).toBeInTheDocument();

        // Navigate via hash change (e.g. clicking <a href="#/portal/account/profile">)
        window.location.hash = `#/portal/${path}`;
        window.dispatchEvent(new HashChangeEvent('hashchange'));

        popupFrame = await utils.findByTitle(/portal-popup/i);
        expect(popupFrame).toBeInTheDocument();

        const pageTitle = withinFrame(popupFrame).queryByText(expectedText);
        expect(pageTitle).toBeInTheDocument();
      },
    );

    test.each([
      { path: 'account', label: 'account' },
      { path: 'account/plans', label: 'account/plans' },
      { path: 'account/profile', label: 'account/profile' },
      { path: 'account/newsletters', label: 'account/newsletters' },
    ])(
      '#/portal/$label redirects to signin via hashchange when not logged in',
      async ({ path }) => {
        // Start with no hash — simulates an already-loaded page
        window.location.hash = '';
        let { ghostApi, popupFrame, triggerButtonFrame, ...utils } = await setup({
          site: FixtureSite.singleTier.basic,
          member: null,
          showPopup: false,
        });
        expect(triggerButtonFrame).toBeInTheDocument();

        // Now navigate via hash change (e.g. clicking <a href="#/portal/account/profile">)
        window.location.hash = `#/portal/${path}`;
        window.dispatchEvent(new HashChangeEvent('hashchange'));

        popupFrame = await utils.findByTitle(/portal-popup/i);
        expect(popupFrame).toBeInTheDocument();

        // Should show signin page instead of account page
        const popupIframeDocument = frameDocument(popupFrame);
        const signinTitle = within(popupIframeDocument.documentElement).queryByText(/sign in/i);
        expect(signinTitle).toBeInTheDocument();

        // Fill in email and submit to verify the redirect URL is passed through
        const emailInput = within(popupIframeDocument.documentElement).getByLabelText(/email/i);
        const submitButton = within(popupIframeDocument.documentElement).getByRole('button', {
          name: 'Continue',
        });
        fireEvent.change(emailInput, { target: { value: 'test@example.com' } });
        fireEvent.click(submitButton);

        await waitFor(() => {
          expect(ghostApi.member.sendMagicLink).toHaveBeenCalledWith(
            expect.objectContaining({
              email: 'test@example.com',
              emailType: 'signin',
              redirect: `https://portal.localhost#/portal/${path}/`,
            }),
          );
        });
      },
    );
  });
});
