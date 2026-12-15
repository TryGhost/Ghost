import {
  getFreeProduct,
  getProductData,
  getPriceData,
  getSiteData,
} from '../../../../src/utils/fixtures-generator';
import { render, fireEvent, getByTestId, queryByTestId } from '../../../utils/test-utils';
import SignupPage from '../../../../src/components/pages/signup-page';
import type { ContextOverrides } from '../../../utils/test-utils';
import type { MembersSignupAccess } from '../../../../src/types/site';

const setup = (overrides?: ContextOverrides) => {
  const { mockDoActionFn, ...utils } = render(<SignupPage />, {
    overrideContext: {
      member: null,
      ...overrides,
    },
  });

  let emailInput: HTMLElement | undefined;
  let nameInput: HTMLElement | undefined;
  let submitButton: HTMLElement | null | undefined;
  let chooseButton: HTMLElement[] | undefined;
  let signinButton: HTMLElement | null | undefined;
  let freeTrialMessage: HTMLElement | null | undefined;

  try {
    emailInput = utils.getByLabelText(/email/i);
    nameInput = utils.getByLabelText(/name/i);
    submitButton = utils.queryByRole('button', { name: 'Continue' });
    chooseButton = utils.queryAllByRole('button', { name: 'Choose' });
    signinButton = utils.queryByRole('button', { name: 'Sign in' });
    freeTrialMessage = utils.queryByText(/After a free trial ends/i);
  } catch (err) {
    // ignore
  }

  return {
    nameInput,
    emailInput,
    submitButton,
    chooseButton,
    signinButton,
    freeTrialMessage,
    mockDoActionFn,
    ...utils,
  };
};

describe('SignupPage', () => {
  test.each([
    { locale: 'de-CH', trialDays: null, amount: '6.90', alternate: 'CHF69.90/year' },
    { locale: 'de-DE', trialDays: null, amount: '6,90', alternate: 'CHF69,90/year' },
    { locale: 'de-CH', trialDays: 7, amount: '6.90', alternate: 'CHF69.90/year' },
    { locale: 'de-DE', trialDays: 7, amount: '6,90', alternate: 'CHF69,90/year' },
  ])(
    'formats plan prices using $locale with trialDays=$trialDays',
    ({ locale, trialDays, amount, alternate }) => {
      const product = getProductData({
        monthlyPrice: getPriceData({ amount: 690, currency: 'CHF', interval: 'month' }),
        yearlyPrice: getPriceData({ amount: 6990, currency: 'CHF', interval: 'year' }),
        trialDays,
      });
      const site = {
        ...getSiteData({
          products: [product],
          portalPlans: ['monthly', 'yearly'],
          portalDefaultPlan: 'monthly',
        }),
        locale,
      };
      const { container } = setup({ site });

      expect(getByTestId(container, 'product-amount')).toHaveTextContent(amount);
      expect(container.querySelector('.gh-portal-product-alternative-price')).toHaveTextContent(
        alternate,
      );
    },
  );

  test('renders', () => {
    const { nameInput, emailInput, queryAllByRole, signinButton } = setup();
    const chooseButton = queryAllByRole('button', { name: 'Continue' });

    expect(nameInput).toBeInTheDocument();
    expect(emailInput).toBeInTheDocument();
    expect(chooseButton).toHaveLength(1);
    expect(signinButton).toBeInTheDocument();
  });

  test('can call signup action with name, email and plan', () => {
    const { nameInput, emailInput, chooseButton, mockDoActionFn } = setup();
    const nameVal = 'J Smith';
    const emailVal = 'jsmith@example.com';
    const planVal = 'free';

    fireEvent.change(nameInput!, { target: { value: nameVal } });
    fireEvent.change(emailInput!, { target: { value: emailVal } });
    expect(nameInput).toHaveValue(nameVal);
    expect(emailInput).toHaveValue(emailVal);

    fireEvent.click(chooseButton![0]!);
    expect(mockDoActionFn).toHaveBeenCalledWith('signup', {
      email: emailVal,
      name: nameVal,
      plan: planVal,
    });
  });

  test('can call swithPage for signin', () => {
    const { signinButton, mockDoActionFn } = setup();

    fireEvent.click(signinButton!);
    expect(mockDoActionFn).toHaveBeenCalledWith('switchPage', { page: 'signin' });
  });

  test('shows the gift promotion and opens gift checkout when it is available', () => {
    const site = {
      ...getSiteData(),
      portal_signup_gift_promotion: true,
    };
    const { getByRole, mockDoActionFn } = setup({ site });

    fireEvent.click(getByRole('button', { name: 'Gift a membership' }));

    expect(getByRole('button', { name: 'Gift a membership' })).toBeInTheDocument();
    expect(mockDoActionFn).toHaveBeenCalledWith('switchPage', {
      page: 'gift',
      lastPage: 'signup',
    });
  });

  test.each<{ label: string; membersSignupAccess: MembersSignupAccess; pageQuery?: string }>([
    {
      label: 'the site is invite-only',
      membersSignupAccess: 'invite',
    },
    {
      label: 'the free route is unavailable on a paid-only site',
      membersSignupAccess: 'paid',
      pageQuery: 'free',
    },
  ])('hides the gift promotion when $label', ({ membersSignupAccess, pageQuery }) => {
    const site = {
      ...getSiteData({ membersSignupAccess }),
      portal_signup_gift_promotion: true,
    };
    const { queryByRole } = setup({ site, pageQuery });

    expect(queryByRole('button', { name: 'Gift a membership' })).not.toBeInTheDocument();
  });

  test.each([
    {
      label: 'the setting is missing',
      site: getSiteData(),
    },
    {
      label: 'the setting is disabled',
      site: {
        ...getSiteData(),
        portal_signup_gift_promotion: false,
      },
    },
    {
      label: 'there is no giftable offering',
      site: {
        ...getSiteData({ portalPlans: ['free'] }),
        portal_signup_gift_promotion: true,
      },
    },
  ])('hides the gift promotion when $label', ({ site }) => {
    const { queryByRole } = setup({ site });

    expect(queryByRole('button', { name: 'Gift a membership' })).not.toBeInTheDocument();
  });

  test('renders free trial message', () => {
    const { freeTrialMessage } = setup({
      site: getSiteData({
        products: [getProductData({ trialDays: 7 }), getFreeProduct({})],
      }),
    });

    expect(freeTrialMessage).toBeInTheDocument();
  });

  test('does not render free trial message on free signup', () => {
    const { freeTrialMessage } = setup({
      site: getSiteData({
        products: [getProductData({ trialDays: 7 }), getFreeProduct({})],
      }),
      pageQuery: 'free',
    });

    expect(freeTrialMessage).not.toBeInTheDocument();
  });

  test('sanitizes malicious XSS in signup terms HTML', () => {
    const siteData = getSiteData({ membersSignupAccess: 'all' });
    siteData.portal_signup_terms_html = "<img src=x onerror=alert('XSS')>";

    const { container } = setup({ site: siteData });

    const termsContent = container.querySelector('.gh-portal-signup-terms-content');
    expect(termsContent).toBeInTheDocument();
    expect(termsContent!.innerHTML).toBe('');
    expect(termsContent!.querySelector('img')).toBeNull();
  });

  describe('when members are disabled', () => {
    test('renders an informative message', () => {
      setup({
        site: getSiteData({
          membersSignupAccess: 'none',
        }),
      });

      const message = getByTestId(document.body, 'members-disabled-notification-text');
      expect(message).toBeInTheDocument();
    });
  });

  describe('when site is invite-only', () => {
    test('blocks signups but offers to sign in', () => {
      setup({
        site: getSiteData({
          membersSignupAccess: 'invite',
        }),
      });

      const message = getByTestId(document.body, 'invite-only-notification-text');
      expect(message).toBeInTheDocument();

      const signinLink = getByTestId(document.body, 'signin-switch');
      expect(signinLink).toBeInTheDocument();
    });
  });

  describe('when site is paid-members only', () => {
    test('blocks the #/portal/signup/free page, but offers to sign in', () => {
      setup({
        site: getSiteData({
          membersSignupAccess: 'paid',
        }),
        pageQuery: 'free',
      });

      const message = getByTestId(document.body, 'paid-members-only-notification-text');
      expect(message).toBeInTheDocument();

      const signinLink = getByTestId(document.body, 'signin-switch');
      expect(signinLink).toBeInTheDocument();
    });

    test('blocks signups when only the free plan is available, but offers to sign in', () => {
      setup({
        site: getSiteData({
          membersSignupAccess: 'paid',
          products: [getFreeProduct({})],
        }),
      });

      const message = getByTestId(document.body, 'invite-only-notification-text');
      expect(message).toBeInTheDocument();

      const signinLink = getByTestId(document.body, 'signin-switch');
      expect(signinLink).toBeInTheDocument();
    });

    test('blocks signups when no plans are available, but offers to sign in', () => {
      setup({
        site: getSiteData({
          membersSignupAccess: 'paid',
          products: [],
        }),
      });

      const message = getByTestId(document.body, 'invite-only-notification-text');
      expect(message).toBeInTheDocument();

      const signinLink = getByTestId(document.body, 'signin-switch');
      expect(signinLink).toBeInTheDocument();
    });
  });

  describe('when site has memberships disabled', () => {
    test('blocks signups and signins', () => {
      setup({
        site: getSiteData({
          membersSignupAccess: 'none',
        }),
      });

      const message = getByTestId(document.body, 'members-disabled-notification-text');
      expect(message).toBeInTheDocument();

      const signinLink = queryByTestId(document.body, 'signin-switch');
      expect(signinLink).toBeNull();
    });
  });

  describe('when site is anyone-can-signup, but has no available prices', () => {
    test('blocks signups, but allows signins', () => {
      setup({
        site: getSiteData({
          membersSignupAccess: 'all',
          products: [],
          portalPlans: [],
        }),
      });

      const message = getByTestId(document.body, 'invite-only-notification-text');
      expect(message).toBeInTheDocument();

      const signinLink = getByTestId(document.body, 'signin-switch');
      expect(signinLink).toBeInTheDocument();
    });
  });
});
