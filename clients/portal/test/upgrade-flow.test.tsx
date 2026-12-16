import App from '../src/app';
import { fireEvent, appRender, within, waitFor } from './utils/test-utils';
import {
  offer as FixtureOffer,
  site as FixtureSite,
  member as FixtureMember,
} from './utils/test-fixtures';
import setupGhostApi from '../src/utils/api.js';
import { getMemberData, getSubscriptionData } from '../src/utils/fixtures-generator';
import { frameDocument } from './utils/frame';
import type { Member } from '../src/types/member';
import type { ApiOffer } from '../src/types/offer';
import type { Product, Site } from '../src/types/site';

type SetupOptions = { site: Site; member?: Member | null | undefined };
type OfferSetupOptions = SetupOptions & { offer: ApiOffer };

const offerSetup = async ({ site, member = null, offer }: OfferSetupOptions) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
  ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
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

  ghostApi.site.offer = vi.fn(() => {
    return Promise.resolve({
      offers: [offer],
    });
  });

  ghostApi.member.checkoutPlan = vi.fn(() => {
    return Promise.resolve();
  });

  const utils = appRender(<App api={ghostApi} />);

  const popupFrame = await utils.findByTitle(/portal-popup/i);
  const triggerButtonFrame = utils.queryByTitle(/portal-trigger/i);
  const popupIframeDocument = frameDocument(popupFrame).documentElement;

  // The offer page renders only after the async site.offer() request resolves, so wait for
  // its content before capturing queries to avoid snapshotting the loading/empty popup.
  await waitFor(() => {
    expect(within(popupIframeDocument).queryByText(offer.display_title)).toBeInTheDocument();
  });

  const emailInput = within(popupIframeDocument).queryByLabelText(/email/i);
  const nameInput = within(popupIframeDocument).queryByLabelText(/name/i);
  const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });
  const chooseBtns = within(popupIframeDocument).queryAllByRole('button', { name: 'Choose' });
  const signinButton = within(popupIframeDocument).queryByRole('button', { name: 'Sign in' });
  const siteTitle = within(popupIframeDocument).queryByText(site.title!);

  const offerName = within(popupIframeDocument).queryByText(offer.display_title);

  const offerDescription = within(popupIframeDocument).queryByText(offer.display_description);

  const freePlanTitle = within(popupIframeDocument).queryByText('Free');
  const monthlyPlanTitle = within(popupIframeDocument).queryByText('Monthly');
  const yearlyPlanTitle = within(popupIframeDocument).queryByText('Yearly');
  const fullAccessTitle = within(popupIframeDocument).queryByText('Full access');
  return {
    ghostApi,
    popupIframeDocument,
    popupFrame,
    triggerButtonFrame,
    siteTitle,
    emailInput,
    nameInput,
    signinButton,
    submitButton,
    chooseBtns,
    freePlanTitle,
    monthlyPlanTitle,
    yearlyPlanTitle,
    fullAccessTitle,
    offerName,
    offerDescription,
    ...utils,
  };
};

const setup = async ({ site, member = null }: SetupOptions) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
  ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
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

  ghostApi.member.checkoutPlan = vi.fn(() => {
    return Promise.resolve();
  });

  const utils = appRender(<App api={ghostApi} />);

  const triggerButtonFrame = await utils.findByTitle(/portal-trigger/i);
  const popupFrame = utils.queryByTitle(/portal-popup/i);
  const popupIframeDocument = frameDocument(popupFrame).documentElement;
  const emailInput = within(popupIframeDocument).queryByLabelText(/email/i);
  const nameInput = within(popupIframeDocument).queryByLabelText(/name/i);
  const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });
  const signinButton = within(popupIframeDocument).queryByRole('button', { name: 'Sign in' });
  const siteTitle = within(popupIframeDocument).queryByText(site.title!);
  const freePlanTitle = within(popupIframeDocument).queryByText('Free');
  const monthlyPlanTitle = within(popupIframeDocument).queryByText('Monthly');
  const yearlyPlanTitle = within(popupIframeDocument).queryByText('Yearly');
  const fullAccessTitle = within(popupIframeDocument).queryByText('Full access');
  const accountHomeTitle = within(popupIframeDocument).queryByText('Your account');
  const viewPlansButton = within(popupIframeDocument).queryByRole('button', { name: 'View plans' });
  return {
    ghostApi,
    popupIframeDocument,
    popupFrame,
    triggerButtonFrame,
    siteTitle,
    emailInput,
    nameInput,
    signinButton,
    submitButton,
    freePlanTitle,
    monthlyPlanTitle,
    yearlyPlanTitle,
    fullAccessTitle,
    accountHomeTitle,
    viewPlansButton,
    ...utils,
  };
};

const multiTierSetup = async ({ site, member = null }: SetupOptions) => {
  const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
  ghostApi.member.customFields = vi.fn(() => Promise.resolve([]));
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

  ghostApi.member.checkoutPlan = vi.fn(() => {
    return Promise.resolve();
  });

  const utils = appRender(<App api={ghostApi} />);
  const freeTierDescription = site.products?.find((p) => p.type === 'free')?.description;
  const triggerButtonFrame = await utils.findByTitle(/portal-trigger/i);
  const popupFrame = utils.queryByTitle(/portal-popup/i);
  const popupIframeDocument = frameDocument(popupFrame).documentElement;
  const emailInput = within(popupIframeDocument).queryByLabelText(/email/i);
  const nameInput = within(popupIframeDocument).queryByLabelText(/name/i);
  const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });
  const signinButton = within(popupIframeDocument).queryByRole('button', { name: 'Sign in' });
  const siteTitle = within(popupIframeDocument).queryByText(site.title!);
  const freePlanTitle = within(popupIframeDocument).queryAllByText(/free$/i);
  const freePlanDescription = within(popupIframeDocument).queryAllByText(freeTierDescription!);
  const monthlyPlanTitle = within(popupIframeDocument).queryByText('Monthly');
  const yearlyPlanTitle = within(popupIframeDocument).queryByText('Yearly');
  const fullAccessTitle = within(popupIframeDocument).queryByText('Full access');
  const accountHomeTitle = within(popupIframeDocument).queryByText('Your account');
  const viewPlansButton = within(popupIframeDocument).queryByRole('button', { name: 'View plans' });
  return {
    ghostApi,
    popupIframeDocument,
    popupFrame,
    triggerButtonFrame,
    siteTitle,
    emailInput,
    nameInput,
    signinButton,
    submitButton,
    freePlanTitle,
    monthlyPlanTitle,
    yearlyPlanTitle,
    fullAccessTitle,
    freePlanDescription,
    accountHomeTitle,
    viewPlansButton,
    ...utils,
  };
};

describe('Logged-in free member', () => {
  describe('can upgrade on single tier site', () => {
    test('with default settings on monthly plan', async () => {
      const {
        ghostApi,
        popupFrame,
        triggerButtonFrame,
        popupIframeDocument,
        accountHomeTitle,
        viewPlansButton,
      } = await setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
      });

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(accountHomeTitle).toBeInTheDocument();
      expect(viewPlansButton).toBeInTheDocument();

      const singleTierProduct = FixtureSite.singleTier.basic.products.find(
        (p) => p.type === 'paid',
      );

      fireEvent.click(viewPlansButton!);
      const monthlyPlanContainer = await within(popupIframeDocument).findByText('Monthly');
      fireEvent.click(monthlyPlanContainer);
      // added fake timeout for react state delay in setting plan
      await new Promise((r) => {
        setTimeout(r, 10);
      });

      const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });

      fireEvent.click(submitButton!);
      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        metadata: {
          checkoutType: 'upgrade',
        },
        offerId: undefined,
        plan: singleTierProduct!.monthlyPrice!.id,
        tierId: singleTierProduct!.id,
        cadence: 'month',
      });
    });

    test('with default settings on yearly plan', async () => {
      const {
        ghostApi,
        popupFrame,
        triggerButtonFrame,
        popupIframeDocument,
        accountHomeTitle,
        viewPlansButton,
      } = await setup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.free,
      });

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(accountHomeTitle).toBeInTheDocument();
      expect(viewPlansButton).toBeInTheDocument();

      const singleTierProduct = FixtureSite.singleTier.basic.products.find(
        (p) => p.type === 'paid',
      );

      fireEvent.click(viewPlansButton!);
      await within(popupIframeDocument).findByText('Monthly');
      const yearlyPlanContainer = await within(popupIframeDocument).findByText('Yearly');
      fireEvent.click(yearlyPlanContainer);
      // added fake timeout for react state delay in setting plan
      await new Promise((r) => {
        setTimeout(r, 10);
      });

      const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });

      fireEvent.click(submitButton!);
      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        metadata: {
          checkoutType: 'upgrade',
        },
        offerId: undefined,
        plan: singleTierProduct!.yearlyPrice!.id,
        tierId: singleTierProduct!.id,
        cadence: 'year',
      });
    });

    test('to an offer via link', async () => {
      window.location.hash = `#/portal/offers/${FixtureOffer.id}`;
      const {
        ghostApi,
        popupFrame,
        triggerButtonFrame,
        emailInput,
        nameInput,
        signinButton,
        submitButton,
        offerDescription,
      } = await offerSetup({
        site: FixtureSite.singleTier.basic,
        member: FixtureMember.altFree,
        offer: FixtureOffer,
      });
      const tier = FixtureSite.singleTier.basic.products.find((p) => p.type === 'paid');

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(offerDescription).toBeInTheDocument();
      expect(signinButton).not.toBeInTheDocument();

      // member details are pre-filled for logged-in members
      expect(emailInput).toHaveValue('jimmie@example.com');
      expect(nameInput).toHaveValue('Jimmie Larson');
      fireEvent.click(submitButton!);

      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        email: 'jimmie@example.com',
        name: 'Jimmie Larson',
        offerId: FixtureOffer.id,
        plan: tier!.monthlyPrice!.id,
        tierId: tier!.id,
        cadence: 'month',
        metadata: { checkoutType: 'upgrade' },
      });

      window.location.hash = '';
    });

    test('to an offer via link with portal disabled', async () => {
      window.location.hash = `#/portal/offers/${FixtureOffer.id}`;
      const { ghostApi, popupFrame, triggerButtonFrame, submitButton, offerDescription } =
        await offerSetup({
          site: { ...FixtureSite.singleTier.basic, portal_button: false },
          member: FixtureMember.altFree,
          offer: FixtureOffer,
        });
      const tier = FixtureSite.singleTier.basic.products.find((p) => p.type === 'paid');

      // the offer page opens instead of redirecting straight to checkout
      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).not.toBeInTheDocument();
      expect(offerDescription).toBeInTheDocument();
      expect(ghostApi.member.checkoutPlan).not.toHaveBeenCalled();

      fireEvent.click(submitButton!);

      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        email: 'jimmie@example.com',
        name: 'Jimmie Larson',
        offerId: FixtureOffer.id,
        plan: tier!.monthlyPrice!.id,
        tierId: tier!.id,
        cadence: 'month',
        metadata: { checkoutType: 'upgrade' },
      });

      window.location.hash = '';
    });
  });

  describe('can upgrade on multi tier site', () => {
    test('with default settings', async () => {
      const {
        ghostApi,
        popupFrame,
        triggerButtonFrame,
        popupIframeDocument,
        accountHomeTitle,
        viewPlansButton,
      } = await multiTierSetup({
        site: FixtureSite.multipleTiers.basic,
        member: FixtureMember.free,
      });

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(accountHomeTitle).toBeInTheDocument();
      expect(viewPlansButton).toBeInTheDocument();

      const singleTierProduct = FixtureSite.multipleTiers.basic.products.find(
        (p) => p.type === 'paid',
      );

      fireEvent.click(viewPlansButton!);
      await within(popupIframeDocument).findByText('Monthly');

      // allow default checkbox switch to yearly
      await new Promise((r) => {
        setTimeout(r, 10);
      });

      const chooseBtns = within(popupIframeDocument).queryAllByRole('button', { name: 'Choose' });

      fireEvent.click(chooseBtns[0]!);
      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        metadata: {
          checkoutType: 'upgrade',
        },
        offerId: undefined,
        plan: singleTierProduct!.yearlyPrice!.id,
        tierId: singleTierProduct!.id,
        cadence: 'year',
      });
    });

    test('to an offer via link', async () => {
      window.location.hash = `#/portal/offers/${FixtureOffer.id}`;
      const { ghostApi, popupFrame, emailInput, nameInput, submitButton, offerDescription } =
        await offerSetup({
          site: FixtureSite.multipleTiers.basic,
          member: FixtureMember.altFree,
          offer: FixtureOffer,
        });
      const tier = FixtureSite.multipleTiers.basic.products.find((p) => p.type === 'paid');

      expect(popupFrame).toBeInTheDocument();
      expect(offerDescription).toBeInTheDocument();

      // member details are pre-filled for logged-in members
      expect(emailInput).toHaveValue('jimmie@example.com');
      expect(nameInput).toHaveValue('Jimmie Larson');
      fireEvent.click(submitButton!);

      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        email: 'jimmie@example.com',
        name: 'Jimmie Larson',
        offerId: FixtureOffer.id,
        plan: tier!.monthlyPrice!.id,
        tierId: tier!.id,
        cadence: 'month',
        metadata: { checkoutType: 'upgrade' },
      });

      window.location.hash = '';
    });
  });
});

describe('Logged-in complimentary member', () => {
  describe('can upgrade on single tier site', () => {
    test('with default settings on monthly plan', async () => {
      const { ghostApi, popupFrame, triggerButtonFrame, popupIframeDocument, accountHomeTitle } =
        await setup({
          site: FixtureSite.singleTier.basic,
          member: FixtureMember.complimentary,
        });

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(accountHomeTitle).toBeInTheDocument();

      // Complimentary members see "Change" button instead of "View plans"
      const changePlanButton = within(popupIframeDocument).queryByRole('button', {
        name: 'Change',
      });
      expect(changePlanButton).toBeInTheDocument();

      const singleTierProduct = FixtureSite.singleTier.basic.products.find(
        (p) => p.type === 'paid',
      );

      fireEvent.click(changePlanButton!);
      const monthlyPlanContainer = await within(popupIframeDocument).findByText('Monthly');
      fireEvent.click(monthlyPlanContainer);
      // added fake timeout for react state delay in setting plan
      await new Promise((r) => {
        setTimeout(r, 10);
      });

      const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });

      fireEvent.click(submitButton!);
      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        metadata: {
          checkoutType: 'upgrade',
        },
        offerId: undefined,
        plan: singleTierProduct!.monthlyPrice!.id,
        tierId: singleTierProduct!.id,
        cadence: 'month',
      });
    });

    test('with default settings on yearly plan', async () => {
      const { ghostApi, popupFrame, triggerButtonFrame, popupIframeDocument, accountHomeTitle } =
        await setup({
          site: FixtureSite.singleTier.basic,
          member: FixtureMember.complimentary,
        });

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(accountHomeTitle).toBeInTheDocument();

      // Complimentary members see "Change" button instead of "View plans"
      const changePlanButton = within(popupIframeDocument).queryByRole('button', {
        name: 'Change',
      });
      expect(changePlanButton).toBeInTheDocument();

      const singleTierProduct = FixtureSite.singleTier.basic.products.find(
        (p) => p.type === 'paid',
      );

      fireEvent.click(changePlanButton!);
      await within(popupIframeDocument).findByText('Monthly');
      const yearlyPlanContainer = await within(popupIframeDocument).findByText('Yearly');
      fireEvent.click(yearlyPlanContainer);
      // added fake timeout for react state delay in setting plan
      await new Promise((r) => {
        setTimeout(r, 10);
      });

      const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });

      fireEvent.click(submitButton!);
      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        metadata: {
          checkoutType: 'upgrade',
        },
        offerId: undefined,
        plan: singleTierProduct!.yearlyPrice!.id,
        tierId: singleTierProduct!.id,
        cadence: 'year',
      });
    });

    test('with cancelled subscription on monthly plan', async () => {
      const { ghostApi, popupFrame, triggerButtonFrame, popupIframeDocument, accountHomeTitle } =
        await setup({
          site: FixtureSite.singleTier.basic,
          member: FixtureMember.complimentaryWithCancelledSubscription,
        });

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(accountHomeTitle).toBeInTheDocument();

      // Complimentary members see "Change" button instead of "View plans"
      const changePlanButton = within(popupIframeDocument).queryByRole('button', {
        name: 'Change',
      });
      expect(changePlanButton).toBeInTheDocument();

      const singleTierProduct = FixtureSite.singleTier.basic.products.find(
        (p) => p.type === 'paid',
      );

      fireEvent.click(changePlanButton!);
      const monthlyPlanContainer = await within(popupIframeDocument).findByText('Monthly');
      fireEvent.click(monthlyPlanContainer);
      // added fake timeout for react state delay in setting plan
      await new Promise((r) => {
        setTimeout(r, 10);
      });

      const submitButton = within(popupIframeDocument).queryByRole('button', { name: 'Continue' });

      fireEvent.click(submitButton!);
      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        metadata: {
          checkoutType: 'upgrade',
        },
        offerId: undefined,
        plan: singleTierProduct!.monthlyPrice!.id,
        tierId: singleTierProduct!.id,
        cadence: 'month',
      });
    });

    test('to an offer via link', async () => {
      window.location.hash = `#/portal/offers/${FixtureOffer.id}`;
      const { ghostApi, popupFrame, emailInput, nameInput, submitButton, offerDescription } =
        await offerSetup({
          site: FixtureSite.singleTier.basic,
          member: FixtureMember.altComplimentary,
          offer: FixtureOffer,
        });
      const tier = FixtureSite.singleTier.basic.products.find((p) => p.type === 'paid');

      expect(popupFrame).toBeInTheDocument();
      expect(offerDescription).toBeInTheDocument();

      // member details are pre-filled for logged-in members
      expect(emailInput).toHaveValue('jimmie@example.com');
      expect(nameInput).toHaveValue('Jimmie Larson');
      fireEvent.click(submitButton!);

      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        email: 'jimmie@example.com',
        name: 'Jimmie Larson',
        offerId: FixtureOffer.id,
        plan: tier!.monthlyPrice!.id,
        tierId: tier!.id,
        cadence: 'month',
        metadata: { checkoutType: 'upgrade' },
      });

      window.location.hash = '';
    });
  });

  describe('can upgrade on multi tier site', () => {
    test('with default settings', async () => {
      const { ghostApi, popupFrame, triggerButtonFrame, popupIframeDocument, accountHomeTitle } =
        await multiTierSetup({
          site: FixtureSite.multipleTiers.basic,
          member: FixtureMember.complimentary,
        });

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(accountHomeTitle).toBeInTheDocument();

      // Complimentary members see "Change" button instead of "View plans"
      const changePlanButton = within(popupIframeDocument).queryByRole('button', {
        name: 'Change',
      });
      expect(changePlanButton).toBeInTheDocument();

      const singleTierProduct = FixtureSite.multipleTiers.basic.products.find(
        (p) => p.type === 'paid',
      );

      fireEvent.click(changePlanButton!);
      await within(popupIframeDocument).findByText('Monthly');

      // allow default checkbox switch to yearly
      await new Promise((r) => {
        setTimeout(r, 10);
      });

      const chooseBtns = within(popupIframeDocument).queryAllByRole('button', { name: 'Choose' });

      fireEvent.click(chooseBtns[0]!);
      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        metadata: {
          checkoutType: 'upgrade',
        },
        offerId: undefined,
        plan: singleTierProduct!.yearlyPrice!.id,
        tierId: singleTierProduct!.id,
        cadence: 'year',
      });
    });

    test('with cancelled subscription', async () => {
      const { ghostApi, popupFrame, triggerButtonFrame, popupIframeDocument, accountHomeTitle } =
        await multiTierSetup({
          site: FixtureSite.multipleTiers.basic,
          member: FixtureMember.complimentaryWithCancelledSubscription,
        });

      expect(popupFrame).toBeInTheDocument();
      expect(triggerButtonFrame).toBeInTheDocument();
      expect(accountHomeTitle).toBeInTheDocument();

      // Complimentary members see "Change" button instead of "View plans"
      const changePlanButton = within(popupIframeDocument).queryByRole('button', {
        name: 'Change',
      });
      expect(changePlanButton).toBeInTheDocument();

      const singleTierProduct = FixtureSite.multipleTiers.basic.products.find(
        (p) => p.type === 'paid',
      );

      fireEvent.click(changePlanButton!);
      await within(popupIframeDocument).findByText('Monthly');

      // allow default checkbox switch to yearly
      await new Promise((r) => {
        setTimeout(r, 10);
      });

      const chooseBtns = within(popupIframeDocument).queryAllByRole('button', { name: 'Choose' });

      fireEvent.click(chooseBtns[0]!);
      expect(ghostApi.member.checkoutPlan).toHaveBeenLastCalledWith({
        metadata: {
          checkoutType: 'upgrade',
        },
        offerId: undefined,
        plan: singleTierProduct!.yearlyPrice!.id,
        tierId: singleTierProduct!.id,
        cadence: 'year',
      });
    });
  });
});

describe('Logged-in paid member', () => {
  afterEach(() => {
    window.location.hash = '';
    delete window.Stripe;
  });

  // When a member changes plan, Stripe charges the difference straight away. If the member's bank
  // requires Strong Customer Authentication (3D Secure), Ghost makes the change wait on that
  // payment and answers with it, rather than making the change unpaid, which left the subscription
  // past due until Stripe canceled it. Portal has the member authenticate the payment with Stripe.js,
  // and the plan changes once Stripe tells the site it's paid.
  const site = FixtureSite.multipleTiers.onlyPaidPlans;
  const [bronze, silver] = site.products.filter((p) => p.type === 'paid');
  const pendingPayment = {
    status: 'requires_action',
    clientSecret: 'pi_123_secret_456',
    publicKey: 'pk_test_123',
  };
  const memberOn = (tier: Product) => {
    if (!tier.monthlyPrice) {
      throw new Error('Expected a monthly fixture price');
    }
    return getMemberData({
      paid: true,
      status: 'paid',
      subscriptions: [
        getSubscriptionData({
          id: 'sub_sca',
          status: 'active',
          interval: 'month',
          amount: tier.monthlyPrice.amount,
          currency: tier.monthlyPrice.currency,
          priceId: tier.monthlyPrice.id,
          tier,
          offer: null,
        }),
      ],
    });
  };

  /**
   * A member on Bronze who changes to Silver monthly, whose bank asks them to authenticate the
   * payment, with Stripe.js reporting the payment intent `settledAs` once they've done so.
   */
  async function changingToSilver({ settledAs }: { settledAs: string }) {
    if (!bronze || !silver) {
      throw new Error('Expected Bronze and Silver fixture tiers');
    }
    const stripe = {
      redirectToCheckout: vi.fn(() => Promise.resolve({})),
      confirmCardPayment: vi.fn(() => Promise.resolve({ paymentIntent: { status: settledAs } })),
      retrievePaymentIntent: vi.fn(() => Promise.resolve({ paymentIntent: { status: settledAs } })),
    };
    window.Stripe = vi.fn(() => stripe);

    window.location.hash = '#/portal/account/plans';
    const { ghostApi, findByTitle } = await multiTierSetup({ site, member: memberOn(bronze) });
    ghostApi.member.updateSubscription = vi.fn(() => Promise.resolve(pendingPayment));
    // Once paid, Stripe tells the site and the member is on Silver.
    ghostApi.member.sessionData = vi.fn(() => Promise.resolve(memberOn(silver)));

    const popupFrame = await findByTitle(/portal-popup/i);
    const popup = within(frameDocument(popupFrame).documentElement);
    await popup.findByText('Change plan');
    fireEvent.click(await popup.findByText('Monthly'));
    // The tiers the member can change to, Bronze being the plan they're on.
    const silverCard = popup.getByText(silver.name).closest<HTMLElement>('.gh-portal-product-card');
    if (!silverCard) {
      throw new Error('Expected a Silver plan card');
    }
    fireEvent.click(within(silverCard).getByRole('button', { name: 'Choose' }));
    fireEvent.click(await popup.findByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(ghostApi.member.updateSubscription).toHaveBeenCalledWith(
        expect.objectContaining({ subscriptionId: 'sub_sca', tierId: silver.id, cadence: 'month' }),
      );
    });
    return { ghostApi, popup, stripe };
  }

  test('authenticates the payment the change waits on, and is told once the plan has changed', async () => {
    const { ghostApi, popup, stripe } = await changingToSilver({ settledAs: 'succeeded' });

    expect(await popup.findByText('Subscription plan updated successfully')).toBeInTheDocument();
    expect(window.Stripe).toHaveBeenCalledWith(pendingPayment.publicKey);
    expect(stripe.confirmCardPayment).toHaveBeenCalledWith(pendingPayment.clientSecret);
    expect(ghostApi.member.sessionData).toHaveBeenCalled();
  });

  test('is told their plan has not changed when they do not complete the payment', async () => {
    const { ghostApi, popup, stripe } = await changingToSilver({
      settledAs: 'requires_payment_method',
    });

    expect(
      await popup.findByText(
        "We couldn't take the payment for your new plan, so your plan hasn't changed. Please try again, or update your billing info.",
      ),
    ).toBeInTheDocument();
    expect(stripe.confirmCardPayment).toHaveBeenCalledWith(pendingPayment.clientSecret);
    expect(popup.queryByText('Subscription plan updated successfully')).not.toBeInTheDocument();
    expect(ghostApi.member.sessionData).not.toHaveBeenCalled();
  });
});
