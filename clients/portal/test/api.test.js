import setupGhostApi from '../src/utils/api';
import { HumanReadableError } from '../src/utils/errors';
import { vi } from 'vitest';

describe('Portal API gift redemption', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('returns the gifts api payload for redeemable gift tokens', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          gifts: [
            {
              token: 'gift-token-123',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
          },
        },
      ),
    );

    const response = await ghostApi.gift.fetchRedemptionData({ token: 'gift-token-123' });

    expect(response.gifts[0].token).toBe('gift-token-123');
    expect(window.fetch).toHaveBeenCalledWith(
      'https://example.com/members/api/gifts/gift-token-123/redeem/',
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
        body: undefined,
      },
    );
  });

  test('throws a human-readable error for 400 members api gift responses', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          errors: [
            {
              message: 'This gift has expired.',
            },
          ],
        }),
        {
          status: 400,
          headers: {
            'Content-Type': 'application/json',
          },
        },
      ),
    );

    await expect(ghostApi.gift.fetchRedemptionData({ token: 'gift-token-123' })).rejects.toEqual(
      new HumanReadableError('This gift has expired.'),
    );
  });

  test('preserves the gift error code from the members api', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          errors: [
            {
              message: 'This gift has expired.',
              code: 'GIFT_EXPIRED',
            },
          ],
        }),
        {
          status: 400,
          headers: {
            'Content-Type': 'application/json',
          },
        },
      ),
    );

    await expect(ghostApi.gift.fetchRedemptionData({ token: 'gift-token-123' })).rejects.toEqual(
      new HumanReadableError('This gift has expired.', {
        code: 'GIFT_EXPIRED',
      }),
    );
  });

  test('preserves the api error message for 404 members api gift responses', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          errors: [
            {
              message: 'Gift not found.',
            },
          ],
        }),
        {
          status: 404,
          headers: {
            'Content-Type': 'application/json',
          },
        },
      ),
    );

    await expect(ghostApi.gift.fetchRedemptionData({ token: 'gift-token-123' })).rejects.toEqual(
      new HumanReadableError('Gift not found.'),
    );
  });

  test('redeems a gift for a logged-in member via POST', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          gifts: [
            {
              token: 'gift-token-123',
              status: 'redeemed',
              consumes_at: '2030-01-01T00:00:00.000Z',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
          },
        },
      ),
    );

    const response = await ghostApi.gift.redeem({ token: 'gift-token-123' });

    expect(response.gifts[0].status).toBe('redeemed');
    expect(window.fetch).toHaveBeenCalledWith(
      'https://example.com/members/api/gifts/gift-token-123/redeem/',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'same-origin',
        body: '{}',
      },
    );
  });

  test('throws a human-readable error for 400 members api gift redeem responses', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          errors: [
            {
              message: 'This gift has already been redeemed.',
            },
          ],
        }),
        {
          status: 400,
          headers: {
            'Content-Type': 'application/json',
          },
        },
      ),
    );

    await expect(ghostApi.gift.redeem({ token: 'gift-token-123' })).rejects.toEqual(
      new HumanReadableError('This gift has already been redeemed.'),
    );
  });
});

describe('Portal API gift delivery details', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test.each([
    {
      name: 'the code of a gift that can no longer be changed',
      apiError: { message: 'This gift can no longer be changed.', code: 'GIFT_NOT_CHANGEABLE' },
      status: 400,
      expected: { code: 'GIFT_NOT_CHANGEABLE', property: null },
    },
    {
      name: 'the field a validation error belongs to',
      apiError: { message: 'Validation error', property: 'delivery_date', code: null },
      status: 422,
      expected: { code: null, property: 'delivery_date' },
    },
  ])('keeps $name on the error', async ({ apiError, status, expected }) => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ errors: [apiError] }), {
        status,
        headers: {
          'Content-Type': 'application/json',
        },
      }),
    );

    await expect(
      ghostApi.gift.updateDelivery({
        id: 'gift_1',
        key: 'signed-key',
        changes: { delivery_date: '2026-12-26' },
      }),
    ).rejects.toMatchObject({ message: apiError.message, ...expected });
  });

  const openGift = {
    id: 'gift_1',
    state: 'scheduled',
    status: 'purchased',
    tier_name: 'Bronze',
    cadence: 'year',
    duration: 1,
    buyer_name: 'Buyer',
    recipient_name: 'Recipient',
    recipient_email: 'recipient@example.com',
    delivery_date: '2026-12-24',
    today: '2026-12-07',
    max_delivery_date: '2027-12-01',
    sent_at: null,
    link: null,
    expires_at: '2027-12-24T23:59:59.000Z',
  };
  const requests = {
    load: (ghostApi) => ghostApi.gift.fetchManageData({ id: 'gift_1', key: 'signed-key' }),
    save: (ghostApi) =>
      ghostApi.gift.updateDelivery({
        id: 'gift_1',
        key: 'signed-key',
        changes: { delivery_date: '2026-12-26' },
      }),
  };
  const respondWith = (body) =>
    vi
      .spyOn(window, 'fetch')
      .mockResolvedValue(
        new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 }),
      );

  describe.each(Object.keys(requests))('%s', (request) => {
    test.each([
      { name: 'an empty body', body: '' },
      { name: 'no gift', body: {} },
      { name: 'an empty gift list', body: { gifts: [] } },
      { name: 'a gift without a state', body: { gifts: [{ ...openGift, state: undefined }] } },
      { name: 'an open gift without its dates', body: { gifts: [{ ...openGift, today: null }] } },
      {
        name: 'an open gift without its recipient email',
        body: { gifts: [{ ...openGift, recipient_email: undefined }] },
      },
      {
        name: 'an open gift whose recipient email is not text',
        body: { gifts: [{ ...openGift, recipient_email: 123 }] },
      },
      { name: 'a finished gift without a status', body: { gifts: [{ state: 'closed' }] } },
    ])('rejects a successful response with $name', async ({ body }) => {
      respondWith(body);

      await expect(
        requests[request](setupGhostApi({ siteUrl: 'https://example.com' })),
      ).rejects.toThrow();
    });

    test.each([
      { name: 'an open gift', gift: openGift },
      { name: 'a finished gift', gift: { state: 'closed', status: 'redeemed' } },
    ])('returns $name', async ({ gift }) => {
      respondWith({ gifts: [gift] });

      await expect(
        requests[request](setupGhostApi({ siteUrl: 'https://example.com' })),
      ).resolves.toEqual({ gifts: [gift] });
    });
  });
});

describe('Portal API gift checkout', () => {
  let originalLocation;

  beforeEach(() => {
    vi.restoreAllMocks();
    originalLocation = window.location;
    delete window.location;
    window.location = {
      href: 'https://example.com/#/portal/gift',
      assign: vi.fn(),
    };
  });

  afterEach(() => {
    window.location = originalLocation;
  });

  test('passes customer email when creating a gift checkout session', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (url.includes('/members/api/session/')) {
        return Promise.resolve(new Response('identity-token', { status: 200 }));
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            url: 'https://checkout.stripe.com/gift-session',
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
            },
          },
        ),
      );
    });

    await ghostApi.member.checkoutGift({
      tierId: 'tier_123',
      cadence: 'month',
      email: 'jamie@example.com',
    });

    expect(window.fetch).toHaveBeenLastCalledWith(
      'https://example.com/members/api/create-stripe-checkout-session/',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          identity: 'identity-token',
          metadata: {
            requestSrc: 'portal',
          },
          type: 'gift',
          tierId: 'tier_123',
          cadence: 'month',
          cancelUrl: 'https://example.com/#/portal/gift',
          customerEmail: 'jamie@example.com',
        }),
      },
    );
    expect(window.location.assign).toHaveBeenCalledWith('https://checkout.stripe.com/gift-session');
  });

  test('sends duration without cadence for customized gift checkout', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    const requestSpy = vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (url.includes('/members/api/session/')) {
        return Promise.resolve(new Response('identity-token', { status: 200 }));
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            url: 'https://checkout.stripe.com/gift-session',
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
            },
          },
        ),
      );
    });

    await ghostApi.member.checkoutGift({
      tierId: 'tier_123',
      duration: 3,
    });

    const [, request] = requestSpy.mock.calls.at(-1);
    const body = JSON.parse(request.body);

    expect(body).toMatchObject({
      type: 'gift',
      tierId: 'tier_123',
      duration: 3,
      cancelUrl: 'https://example.com/#/portal/gift/delivery',
    });
    expect(body).not.toHaveProperty('cadence');
  });

  test('sends immediate gift delivery details', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    const requestSpy = vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (url.includes('/members/api/session/')) {
        return Promise.resolve(new Response('identity-token', { status: 200 }));
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            url: 'https://checkout.stripe.com/gift-session',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    await ghostApi.member.checkoutGift({
      tierId: 'tier_123',
      duration: 3,
      deliveryMethod: 'email',
      recipientEmail: 'recipient@example.com',
      recipientName: 'Taylor',
      buyerName: 'Jamie',
      personalMessage: 'Enjoy!',
    });

    const [, request] = requestSpy.mock.calls.at(-1);
    expect(JSON.parse(request.body)).toMatchObject({
      type: 'gift',
      tierId: 'tier_123',
      duration: 3,
      deliveryMethod: 'email',
      recipientEmail: 'recipient@example.com',
      recipientName: 'Taylor',
      buyerName: 'Jamie',
      personalMessage: 'Enjoy!',
    });
  });

  test('sends a scheduled gift delivery date', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    const requestSpy = vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (url.includes('/members/api/session/')) {
        return Promise.resolve(new Response('identity-token', { status: 200 }));
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            url: 'https://checkout.stripe.com/gift-session',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    });

    await ghostApi.member.checkoutGift({
      tierId: 'tier_123',
      duration: 3,
      deliveryMethod: 'email',
      recipientEmail: 'recipient@example.com',
      deliveryDate: '2026-12-25',
    });

    const [, request] = requestSpy.mock.calls.at(-1);
    expect(JSON.parse(request.body)).toMatchObject({ deliveryDate: '2026-12-25' });
  });
});

describe('Portal API member checkout', () => {
  let originalLocation;

  beforeEach(() => {
    vi.restoreAllMocks();
    originalLocation = window.location;
    delete window.location;
    window.location = {
      href: 'https://example.com/#/portal/offers/offer_123',
      assign: vi.fn(),
    };
  });

  afterEach(() => {
    window.location = originalLocation;
  });

  test('preserves checkout session error code', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });

    vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (url.includes('/members/api/session/')) {
        return Promise.resolve(new Response('identity-token', { status: 200 }));
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            errors: [
              {
                message: 'A subscription exists for this Member.',
                code: 'CANNOT_CHECKOUT_WITH_EXISTING_SUBSCRIPTION',
              },
            ],
          }),
          {
            status: 403,
            headers: {
              'Content-Type': 'application/json',
            },
          },
        ),
      );
    });

    await expect(
      ghostApi.member.checkoutPlan({
        plan: 'price_123',
        tierId: 'tier_123',
        cadence: 'month',
        email: 'jamie@example.com',
        offerId: 'offer_123',
      }),
    ).rejects.toMatchObject({
      message: 'A subscription exists for this Member.',
      code: 'CANNOT_CHECKOUT_WITH_EXISTING_SUBSCRIPTION',
    });
  });
});

describe('Portal API plan checkout', () => {
  let originalLocation;

  const mockCheckoutFetch = () => {
    vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (url.includes('/members/api/session/')) {
        return Promise.resolve(new Response('identity-token', { status: 200 }));
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            url: 'https://checkout.stripe.com/plan-session',
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
            },
          },
        ),
      );
    });
  };

  const lastCheckoutBody = () => {
    const call = window.fetch.mock.calls.find(([url]) =>
      url.includes('/members/api/create-stripe-checkout-session/'),
    );
    return JSON.parse(call[1].body);
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    originalLocation = window.location;
    delete window.location;
    window.location = {
      href: 'https://example.com/paid-article/',
      assign: vi.fn(),
    };
  });

  afterEach(() => {
    window.location = originalLocation;
  });

  test('derives a contextual successUrl from the current page when none is supplied', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    mockCheckoutFetch();

    await ghostApi.member.checkoutPlan({
      plan: 'price_123',
      tierId: 'tier_123',
      cadence: 'month',
    });

    const body = lastCheckoutBody();
    expect(body.successUrl).toBe('https://example.com/paid-article/?stripe=success');
    expect(body.cancelUrl).toBe('https://example.com/paid-article/?stripe=cancel');
  });

  test('falls back to the site root when the current page is off-site', async () => {
    window.location.href = 'https://evil.example.org/phishing/';
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    mockCheckoutFetch();

    await ghostApi.member.checkoutPlan({
      plan: 'price_123',
      tierId: 'tier_123',
      cadence: 'month',
    });

    const body = lastCheckoutBody();
    expect(body.successUrl).toBe('https://example.com/?stripe=success');
    expect(body.cancelUrl).toBe('https://example.com/?stripe=cancel');
  });

  test('preserves an explicitly supplied successUrl', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    mockCheckoutFetch();

    await ghostApi.member.checkoutPlan({
      plan: 'price_123',
      tierId: 'tier_123',
      cadence: 'month',
      successUrl: 'https://example.com/custom-welcome/',
      cancelUrl: 'https://example.com/custom-cancel/',
    });

    const body = lastCheckoutBody();
    expect(body.successUrl).toBe('https://example.com/custom-welcome/');
    expect(body.cancelUrl).toBe('https://example.com/custom-cancel/');
  });
});

// `fetch` treats a refusal as a response rather than a failure, so an endpoint whose
// caller only awaits it reads every refusal as success. This one matters more than most:
// a member is told their plan changed and sent back to their account.
describe('Portal API subscription update', () => {
  const mockSubscriptionFetch = (response) => {
    vi.spyOn(window, 'fetch').mockImplementation((url) => {
      if (url.includes('/members/api/session/')) {
        return Promise.resolve(new Response('identity-token', { status: 200 }));
      }

      return Promise.resolve(response);
    });
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('rejects when the server refuses the change', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    mockSubscriptionFetch(new Response('Tier is archived.', { status: 403 }));

    await expect(
      ghostApi.member.updateSubscription({
        subscriptionId: 'sub_123',
        tierId: 'tier_123',
        cadence: 'month',
      }),
    ).rejects.toThrow();
  });

  test('resolves with no payment when the change is accepted with nothing to authenticate', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    mockSubscriptionFetch(new Response(null, { status: 204 }));

    await expect(
      ghostApi.member.updateSubscription({
        subscriptionId: 'sub_123',
        tierId: 'tier_123',
        cadence: 'month',
      }),
    ).resolves.toBeNull();
  });

  test('resolves with the payment the member has to authenticate', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    const payment = { clientSecret: 'pi_123_secret_456', publicKey: 'pk_test_123' };
    mockSubscriptionFetch(Response.json(payment));

    await expect(
      ghostApi.member.updateSubscription({
        subscriptionId: 'sub_123',
        tierId: 'tier_123',
        cadence: 'month',
      }),
    ).resolves.toEqual(payment);
  });
});

describe('Portal API payment authentication', () => {
  const payment = { clientSecret: 'pi_123_secret_456', publicKey: 'pk_test_123' };

  /** Stripe.js, whose confirmation of a card payment ends with `outcome`. */
  const stubStripe = (outcome) => {
    const confirmCardPayment = vi.fn(() => Promise.resolve(outcome));
    vi.stubGlobal(
      'Stripe',
      vi.fn(() => ({ confirmCardPayment })),
    );
    return confirmCardPayment;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('confirms the payment with Stripe.js, using the site’s publishable key', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    const confirmCardPayment = stubStripe({ paymentIntent: { status: 'succeeded' } });

    await ghostApi.member.authenticatePayment(payment);

    expect(window.Stripe).toHaveBeenCalledWith('pk_test_123');
    expect(confirmCardPayment).toHaveBeenCalledWith('pi_123_secret_456');
  });

  test('rejects with Stripe’s sentence when the member does not authenticate', async () => {
    const ghostApi = setupGhostApi({ siteUrl: 'https://example.com' });
    stubStripe({ error: { message: 'We are unable to authenticate your payment method.' } });

    await expect(ghostApi.member.authenticatePayment(payment)).rejects.toThrow(
      'We are unable to authenticate your payment method.',
    );
  });
});
