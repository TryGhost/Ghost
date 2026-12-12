const { InternalServerError, ValidationError, VersionMismatchError } = require('@tryghost/errors');
const debug = require('@tryghost/debug')('stripe');
const ghostConfig = require('../../../shared/config');
const stripe = require('stripe');
const i18n = require('../../../shared/i18n');
const logging = require('@tryghost/logging');
const {
  checkoutSessionParts,
  isStripeRefusal,
  partName,
  previewRefusal,
  refusalOf,
  refusedParts,
  sessionCreateParams,
  taxSessionParams,
  withoutParts,
} = require('./checkout-session-params');
const { checkoutTraceMetadata } = require('./checkout-trace');
const {
  PLAN_CHANGE_DISCOUNT_MARKER,
  StripeCustomer,
  StripePaymentMethod,
  StripeProduct,
  StripeSetupIntent,
  StripeSubscription,
  SubscriptionReference,
  ChangedSubscription,
  readResponse,
  removeEmailAddresses,
} = require('./stripe-api-responses');
const { loadSubscriptionDescription } = require('./subscription-description');

/** @import { CheckoutDefinition } from '../stripe-checkout-config' */
/** @import { CheckoutSessionParts, Refusal } from './checkout-session-params' */
/** @import { StripeTracking } from './tracking' */

/* Stripe has the following rate limits:
 *  - For most APIs, 100 read requests per second in live mode, 25 read requests per second in test mode
 *  - For search, 20 requests per second in both live and test modes
 *
 * For the testing environment, we increase these limits to 10,000 req/s to keep tests fast
 */
const EXPECTED_API_EFFICIENCY = 0.95;
const EXPECTED_SEARCH_API_EFFICIENCY = 0.15;

// If we're running in a testing environment, we don't want to rate limit the Stripe API like we do in production
const isTesting = process.env.NODE_ENV?.includes('testing');
const TEST_MODE_RATE_LIMIT = isTesting ? 10_000 : 25;
const LIVE_MODE_RATE_LIMIT = isTesting ? 10_000 : 100;
const SEARCH_MODE_RATE_LIMIT = isTesting ? 10_000 : 100;

const STRIPE_API_VERSION = '2020-08-27';

// Stripe's Managed Payments does not support Connect, and some Stripe
// accounts have it enabled by default for all Checkout Sessions.
// On those accounts, session creation fails with "Managed Payments cannot be
// used with Connect" unless it is explicitly disabled per session.
const MANAGED_PAYMENTS_DISABLED = { enabled: false };

/**
 * @typedef {import('stripe').Stripe.Customer} ICustomer
 * @typedef {import('stripe').Stripe.DeletedCustomer} IDeletedCustomer
 * @typedef {import('stripe').Stripe.Product} IProduct
 * @typedef {import('stripe').Stripe.Plan} IPlan
 * @typedef {import('stripe').Stripe.Price} IPrice
 * @typedef {import('stripe').Stripe.WebhookEndpoint} IWebhookEndpoint
 * @typedef {import('stripe').Stripe.Coupon} ICoupon
 * @typedef {import('stripe').Stripe.CouponCreateParams} ICouponCreateParams
 * @typedef {import('stripe').Stripe.ProductCreateParams} IProductCreateParams
 * @typedef {import('stripe').Stripe.CustomerRetrieveParams} ICustomerRetrieveParams
 * @typedef {import('stripe').Stripe.Checkout.Session} ICheckoutSession
 * @typedef {import('stripe').Stripe.Checkout.SessionCreateParams} ICheckoutSessionCreateParams
 * @typedef {import('stripe').Stripe.SubscriptionRetrieveParams} ISubscriptionRetrieveParams
 * @typedef {import('stripe').Stripe.Subscription} ISubscription
 * @typedef {import('stripe').Stripe.Checkout.SessionCreateParams.PaymentMethodType} IPaymentMethodType
 * @typedef {import('stripe').Stripe.BillingPortal.Session} IBillingSession
 */

/**
 * @typedef {object} IStripeAPIConfig
 * @prop {string} secretKey
 * @prop {string} publicKey
 * @prop {boolean} enablePromoCodes
 * @prop {boolean} enableAutomaticTax
 * @prop {string} checkoutSessionSuccessUrl
 * @prop {string} checkoutSessionCancelUrl
 * @prop {string} checkoutSetupSessionSuccessUrl
 * @prop {string} checkoutSetupSessionCancelUrl
 * @prop {string} billingPortalReturnUrl
 * @prop {boolean} testEnv  - indicates if the module is run in test environment (note, NOT the test mode)
 */

/**
 * Fails a preview of checkout settings that Stripe refused, with a ValidationError the Admin
 * shows, whether or not the refusal was about a part of the settings. A buyer's checkout goes
 * ahead without what Stripe refuses, but a preview must show exactly the settings it was asked
 * to show, so it never goes ahead without them.
 *
 * @param {Refusal | null} refusal Null when Stripe's refusal wasn't about a part of the checkout.
 * @param {unknown} err
 */
const reportRefusal = (refusal, err) => {
  throw new ValidationError({
    ...previewRefusal(refusal),
    context: err instanceof Error ? err.message : undefined,
  });
};

/**
 * Logs Stripe refusing part of a buyer's checkout, with Stripe's reason. The buyer's checkout goes
 * ahead without the refused parts and the buyer sees no error, so this line, beside the
 * `stripe_checkout.session` span that counts the refusal, is the record of why. Each of the three
 * events lists the parts left out under `parts`, by their Admin API names, so one query on
 * `parts` finds every refusal of a given part.
 *
 * @param {Refusal} refusal
 * @param {unknown} err
 */
const logRefusal = (refusal, err) => {
  if (!refusal.named) {
    logging.error(
      {
        event: { name: 'stripe_checkout.settings.refused' },
        err,
        parts: refusal.parts.map(partName),
      },
      'Stripe refused a Stripe Checkout without naming a parameter, so it is tried again without the checkout settings',
    );
  } else if (refusal.part === 'design') {
    logging.error(
      {
        event: { name: 'stripe_checkout.design.refused' },
        err,
        param: refusal.param,
        parts: ['design'],
      },
      'Stripe refused the Stripe Checkout design',
    );
  } else {
    logging.error(
      {
        event: { name: 'stripe_checkout.collection.refused' },
        err,
        param: refusal.param,
        parts: [partName(refusal.part)],
      },
      'Stripe refused something the Stripe Checkout asks the buyer for',
    );
  }
};

/**
 * The request options for sending a session's request again after a refusal. Stripe ties an
 * idempotency key to the parameters of the first request sent with it, and answers a later
 * request with the same key with the stored response, or with an error when the parameters
 * differ. A retry leaves parts out, so its parameters differ and it needs a key of its own. The
 * retry's key is the original key plus the parts left out, so when the whole request is sent
 * again with the original key, its retries reuse their keys too.
 *
 * @param {{idempotencyKey?: string} | undefined} requestOptions
 * @param {Refusal} refusal
 */
const retryOptions = (requestOptions, refusal) =>
  requestOptions?.idempotencyKey
    ? {
        ...requestOptions,
        idempotencyKey: `${requestOptions.idempotencyKey}-without-${refusedParts(refusal).join('-')}`,
      }
    : requestOptions;

module.exports = class StripeAPI {
  static API_VERSION = STRIPE_API_VERSION;

  /**
   * StripeAPI
   * @param {object} deps
   * @param {object} deps.labs
   * @param {(key: string) => boolean} deps.labs.isSet
   * @param {StripeTracking} deps.tracking
   * @param {() => string} deps.siteUuid This site's uuid, which every Checkout session it creates
   *   records (see `CheckoutSession` in `webhook/webhook-event.ts`).
   */
  constructor(deps) {
    /** @type {Stripe} */
    this._stripe = null;
    this._configured = false;
    this.labs = deps.labs;
    this.tracking = deps.tracking;
    this.siteUuid = deps.siteUuid;
  }

  /**
   * Creates a Checkout session for a buyer, in the checkout's design and asking the buyer for
   * what the checkout asks for. Every session Ghost creates for a buyer must go through here, and
   * no other session may, because each call records a `stripe_checkout.session` span, and those
   * spans must count buyers' sessions and nothing else. Previews and the branding read create
   * their sessions elsewhere.
   *
   * If Stripe refuses the design or something the checkout asks for, Ghost creates the session
   * again without that part, or without every part when Stripe doesn't name what it refused. A
   * checkout that looks plainer or asks for less still takes the buyer's payment.
   *
   * @private
   * @param {object} params
   * @param {object} [requestOptions]
   * @param {CheckoutDefinition | null} checkout How the checkout looks and what it asks the
   *   buyer for. Null adds nothing from Ghost's checkout settings, so Stripe uses the branding set
   *   in the publisher's Stripe dashboard.
   */
  async _createCheckoutSession(params, requestOptions, checkout) {
    const parts = checkoutSessionParts(checkout);
    return this.tracking.checkoutSession(parts, (attempt) =>
      this._createWithFallback(params, requestOptions, parts, (refusal, err) => {
        logRefusal(refusal, err);
        attempt.refused(refusal);
      }),
    );
  }

  /**
   * Asks Stripe to create the session, recording that this site created it, and the trace it was
   * created in when there is one (see `checkout-trace.ts`). When Stripe refuses the request
   * because of parts of the checkout (see `refusalOf`), sends the request again without those
   * parts, until Stripe accepts it. The session fails instead when Stripe refuses a parameter
   * Ghost sets itself, or keeps refusing once no parts are left, because then the checkout
   * settings weren't the reason.
   *
   * @private
   * @param {object} params
   * @param {object} [requestOptions]
   * @param {CheckoutSessionParts} parts The parameters each part of the checkout adds, keyed by
   *   part. The session works without any of them.
   * @param {(refusal: Refusal, err: unknown) => void} onRefused Called with each refusal of parts,
   *   before the request is sent again without them. Throwing from it stops the retries and fails
   *   the session with what was thrown.
   */
  async _createWithFallback(params, requestOptions, parts, onRefused) {
    try {
      return await this._stripe.checkout.sessions.create(
        sessionCreateParams(
          {
            ...params,
            metadata: {
              ...params.metadata,
              ghost_site_uuid: this.siteUuid(),
              ...checkoutTraceMetadata(),
            },
          },
          parts,
        ),
        requestOptions,
      );
    } catch (err) {
      removeEmailAddresses(err);
      const refusal = refusalOf(err, parts);
      if (!refusal) {
        throw err;
      }
      onRefused(refusal, err);
      await this._rateLimitBucket.throttle();
      return this._createWithFallback(
        params,
        retryOptions(requestOptions, refusal),
        withoutParts(parts, refusal),
        onRefused,
      );
    }
  }

  /**
   * @returns {IPaymentMethodType[]|undefined}
   */
  get PAYMENT_METHOD_TYPES() {
    if (this.labs.isSet('additionalPaymentMethods')) {
      return undefined;
    } else {
      return ['card'];
    }
  }

  /**
   * Returns true if the Stripe API is configured.
   * @returns {boolean}
   */
  get configured() {
    return this._configured;
  }

  /**
   * Returns true if this package is running in a test environment (i.e. browser tests).
   *
   * Note: This is not the same as the Stripe API's test mode.
   * @returns {boolean}
   */
  get testEnv() {
    return this._config.testEnv;
  }

  /**
   * Returns the Stripe API mode (test or live).
   *
   * @returns {string}
   */
  get mode() {
    return this._testMode ? 'test' : 'live';
  }

  /**
   * Configure the Stripe API.
   * - Instantiates the Stripe API client
   * - Sets the Stripe API mode
   * - Configures rate limiting buckets
   *
   * @param {IStripeAPIConfig} config
   *
   * @returns {void}
   */
  configure(config) {
    if (!config) {
      this._stripe = null;
      this._configured = false;
      return;
    }

    // Lazyloaded to protect sites without Stripe configured
    const LeakyBucket = require('leaky-bucket').default;
    // Allows `capacity` requests per second and queues bursts for up to 300 seconds
    // before rejecting, instead of rejecting as soon as the bucket is full
    const createBucket = (capacity) => new LeakyBucket({ capacity, interval: 1, timeout: 300 });

    const stripeConfig = {
      apiVersion: STRIPE_API_VERSION,
    };
    const stripeApiHost = ghostConfig.get('STRIPE_API_HOST');
    if (stripeApiHost) {
      stripeConfig.host = stripeApiHost;
    }
    const stripeApiPort = ghostConfig.get('STRIPE_API_PORT');
    if (stripeApiPort !== undefined && stripeApiPort !== null && stripeApiPort !== '') {
      stripeConfig.port = parseInt(stripeApiPort, 10);
    }
    const stripeApiProtocol = ghostConfig.get('STRIPE_API_PROTOCOL');
    if (stripeApiProtocol) {
      stripeConfig.protocol = stripeApiProtocol;
    }
    this._stripe = new stripe.Stripe(config.secretKey, stripeConfig);
    this._config = config;
    this._testMode = config.secretKey && config.secretKey.startsWith('sk_test_');
    if (this._testMode) {
      this._rateLimitBucket = createBucket(EXPECTED_API_EFFICIENCY * TEST_MODE_RATE_LIMIT);
    } else {
      this._rateLimitBucket = createBucket(EXPECTED_API_EFFICIENCY * LIVE_MODE_RATE_LIMIT);
    }
    this._searchRateLimitBucket = createBucket(
      EXPECTED_SEARCH_API_EFFICIENCY * SEARCH_MODE_RATE_LIMIT,
    );
    this._configured = true;
  }

  /**
   * Create a new Stripe Coupon.
   *
   * @param {ICouponCreateParams} options
   *
   * @returns {Promise<ICoupon>}
   */
  async createCoupon(options) {
    await this._rateLimitBucket.throttle();
    const coupon = await this._stripe.coupons.create(options);

    return coupon;
  }

  /**
   * Retrieve the Stripe Product object by ID.
   * @param {string} id
   *
   * @returns {Promise<IProduct>}
   */
  async getProduct(id) {
    await this._rateLimitBucket.throttle();
    const product = await this._stripe.products.retrieve(id);

    return product;
  }

  /**
   * Create a new Stripe Product.
   * @param {IProductCreateParams} options
   *
   * @returns {Promise<import('./stripe-api-responses').StripeProduct>}
   */
  async createProduct(options) {
    await this._rateLimitBucket.throttle();
    const product = await this._stripe.products.create(options);

    return readResponse(StripeProduct, product, 'new product');
  }

  /**
   * Create a new Stripe Price.
   *
   * @param {object} options
   * @param {string} options.product
   * @param {boolean} options.active
   * @param {string} options.nickname
   * @param {string} options.currency
   * @param {number} [options.amount]
   * @param {{enabled: boolean;maximum?: number;minimum?: number;preset?: number;}} [options.custom_unit_amount]
   * @param {'recurring'|'one-time'} options.type
   * @param {Stripe.Price.Recurring.Interval|null} [options.interval]
   *
   * @returns {Promise<IPrice>}
   */
  async createPrice(options) {
    await this._rateLimitBucket.throttle();
    const price = await this._stripe.prices.create({
      currency: options.currency,
      product: options.product,
      unit_amount: options.amount,
      active: options.active,
      nickname: options.nickname,
      custom_unit_amount: options.custom_unit_amount,
      recurring:
        options.type === 'recurring' && options.interval
          ? {
              interval: options.interval,
            }
          : undefined,
    });

    return price;
  }

  /**
   * Update the Stripe Price object by ID.
   *
   * @param {string} id
   * @param {object} options
   * @param {boolean} [options.active]
   * @param {string} [options.nickname]
   *
   * @returns {Promise<void>}
   */
  async updatePrice(id, options) {
    await this._rateLimitBucket.throttle();
    await this._stripe.prices.update(id, {
      active: options.active,
      nickname: options.nickname,
    });
  }

  /**
   * Update the Stripe Product object by ID.
   *
   * @param {string} id
   * @param {object} options
   * @param {string} options.name
   *
   * @returns {Promise<void>}
   */
  async updateProduct(id, options) {
    await this._rateLimitBucket.throttle();
    await this._stripe.products.update(id, {
      name: options.name,
    });
  }

  /**
   * Retrieve the Stripe Customer object by ID.
   *
   * @param {string} id
   * @param {ICustomerRetrieveParams} options
   *
   * @returns {Promise<import('./stripe-api-responses').StripeCustomer>} The customer, with its names
   *   shortened to fit what Ghost stores.
   * @throws {Error}
   */
  async getCustomer(id, options = {}) {
    debug(`getCustomer(${id}, ${JSON.stringify(options)})`);
    try {
      await this._rateLimitBucket.throttle();
      if (options.expand) {
        options.expand.push('subscriptions');
      } else {
        options.expand = ['subscriptions'];
      }
      const customer = await this._stripe.customers.retrieve(id, options);
      debug(`getCustomer(${id}, ${JSON.stringify(options)}) -> Success`);
      // Ghost saves a customer's names, which Stripe allows to be longer than Ghost stores.
      return readResponse(StripeCustomer, customer, `customer ${id}`);
    } catch (err) {
      debug(`getCustomer(${id}, ${JSON.stringify(options)}) -> ${err.type ?? err.name}`);
      throw err;
    }
  }

  /**
   * Finds or creates a Stripe Customer for a Member.
   *
   * @deprecated
   * @param {any} member
   *
   * @returns {Promise<ICustomer>}
   */
  async getCustomerForMemberCheckoutSession(member) {
    await member.related('stripeCustomers').fetch();
    const customers = member.related('stripeCustomers');
    for (const data of customers.models) {
      try {
        const customer = await this.getCustomer(data.get('customer_id'));
        if (!customer.deleted) {
          return /** @type {ICustomer} */ (customer);
        }
      } catch (err) {
        debug(`Ignoring Error getting customer for member ${err.message}`);
      }
    }

    debug(`Creating customer for member ${member.get('email')}`);
    const customer = await this.createCustomer({
      email: member.get('email'),
    });

    return customer;
  }

  /**
   * Finds a Stripe Customer ID based on the provided email address. Returns null if no customer is found.
   * @param {string} email
   * @see https://stripe.com/docs/api/customers/search
   *
   * @returns {Promise<string|null>} Stripe Customer ID, if found
   */
  async getCustomerIdByEmail(email) {
    await this._searchRateLimitBucket.throttle();
    try {
      const result = await this._stripe.customers.search({
        query: `email:"${email}"`,
        limit: 10,
        expand: ['data.subscriptions'],
      });
      const customers = result.data;

      // No customer found, return null
      if (customers.length === 0) {
        return;
      }

      // Return the only customer found
      if (customers.length === 1) {
        return customers[0].id;
      }

      // Multiple customers found, return the one with the most recent subscription
      if (customers.length > 1) {
        let latestCustomer = customers[0];
        let latestSubscriptionTime = 0;

        for (const customer of customers) {
          // skip customers with no subscriptions
          if (
            !customer.subscriptions ||
            !customer.subscriptions.data ||
            customer.subscriptions.data.length === 0
          ) {
            continue;
          }

          // find the customer with the most recent subscription
          for (const subscription of customer.subscriptions.data) {
            if (
              subscription.current_period_end &&
              subscription.current_period_end > latestSubscriptionTime
            ) {
              latestSubscriptionTime = subscription.current_period_end;
              latestCustomer = customer;
            }
          }
        }

        return latestCustomer.id;
      }
    } catch (err) {
      debug(`getCustomerByEmail(${email}) -> ${err.type}:${err.message}`);
    }
  }

  /**
   * Create a new Stripe Customer.
   *
   * @param {import('stripe').Stripe.CustomerCreateParams} options
   *
   * @returns {Promise<ICustomer>}
   */
  async createCustomer(options = {}) {
    debug(`createCustomer(${JSON.stringify(options)})`);
    try {
      await this._rateLimitBucket.throttle();
      const customer = await this._stripe.customers.create(options);
      debug(`createCustomer(${JSON.stringify(options)}) -> Success`);
      return customer;
    } catch (err) {
      debug(`createCustomer(${JSON.stringify(options)}) -> ${err.type}`);
      throw err;
    }
  }

  /**
   * Update the email address for a Stripe Customer.
   *
   * @param {string} id
   * @param {string} email
   *
   * @returns {Promise<ICustomer>}
   */
  async updateCustomerEmail(id, email) {
    debug(`updateCustomerEmail(${id}, ${email})`);
    try {
      await this._rateLimitBucket.throttle();
      const customer = await this._stripe.customers.update(id, { email });
      debug(`updateCustomerEmail(${id}, ${email}) -> Success`);
      return customer;
    } catch (err) {
      debug(`updateCustomerEmail(${id}, ${email}) -> ${err.type}`);
      throw err;
    }
  }

  /**
   * Create a new Stripe Webhook Endpoint.
   *
   * @param {string} url
   * @param {import('stripe').Stripe.WebhookEndpointUpdateParams.EnabledEvent[]} events
   *
   * @returns {Promise<IWebhookEndpoint>}
   */
  async createWebhookEndpoint(url, events) {
    debug(`createWebhook(${url})`);
    try {
      await this._rateLimitBucket.throttle();
      const webhook = await this._stripe.webhookEndpoints.create({
        url,
        enabled_events: events,
        api_version: STRIPE_API_VERSION,
      });
      debug(`createWebhook(${url}) -> Success`);
      return webhook;
    } catch (err) {
      debug(`createWebhook(${url}) -> ${err.type}`);
      throw err;
    }
  }

  /**
   * Delete a Stripe Webhook Endpoint by ID.
   *
   * @param {string} id
   *
   * @returns {Promise<void>}
   */
  async deleteWebhookEndpoint(id) {
    debug(`deleteWebhook(${id})`);
    try {
      await this._rateLimitBucket.throttle();
      await this._stripe.webhookEndpoints.del(id);
      debug(`deleteWebhook(${id}) -> Success`);
      return;
    } catch (err) {
      debug(`deleteWebhook(${id}) -> ${err.type}`);
      throw err;
    }
  }

  /**
   * Update a Stripe Webhook Endpoint by ID and URL.
   *
   * @param {string} id
   * @param {string} url
   * @param {import('stripe').Stripe.WebhookEndpointUpdateParams.EnabledEvent[]} events
   *
   * @returns {Promise<IWebhookEndpoint>}
   */
  async updateWebhookEndpoint(id, url, events) {
    debug(`updateWebhook(${id}, ${url})`);
    try {
      await this._rateLimitBucket.throttle();
      const webhook = await this._stripe.webhookEndpoints.update(id, {
        url,
        enabled_events: events,
      });
      if (webhook.api_version !== STRIPE_API_VERSION) {
        throw new VersionMismatchError({ message: 'Webhook has incorrect api_version' });
      }
      debug(`updateWebhook(${id}, ${url}) -> Success`);
      return webhook;
    } catch (err) {
      debug(`updateWebhook(${id}, ${url}) -> ${err.type}`);
      throw err;
    }
  }

  /**
   * Parse a Stripe Webhook event.
   *
   * @param {string} body
   * @param {string} signature
   * @param {string} secret
   *
   * @returns {import('stripe').Stripe.Event}
   */
  parseWebhook(body, signature, secret) {
    debug(`parseWebhook(${body}, ${signature}, ***)`);
    try {
      const event = this._stripe.webhooks.constructEvent(body, signature, secret);
      debug(`parseWebhook(${body}, ${signature}, ***) -> Success ${event.type}`);
      return event;
    } catch (err) {
      debug(`parseWebhook(${body}, ${signature}, ***) -> ${err.type}`);
      throw err;
    }
  }

  /**
   * Create a new Stripe Checkout Session for a new subscription.
   *
   * @param {string} priceId
   * @param {ICustomer} customer
   *
   * @param {object} options
   * @param {Object.<String, any>} options.metadata
   * @param {Object.<String, string>} [options.subscriptionMetadata] Metadata for the subscription
   *   the checkout starts
   * @param {string} options.successUrl
   * @param {string} options.cancelUrl
   * @param {string} options.customerEmail
   * @param {number} options.trialDays
   * @param {string} [options.coupon]
   * @param {CheckoutDefinition | null} options.checkout How the checkout looks and what it asks
   *   the buyer for. Null sends nothing from Ghost's settings.
   *
   * @returns {Promise<ICheckoutSession>}
   */
  async createCheckoutSession(priceId, customer, options) {
    await this._rateLimitBucket.throttle();
    const session = await this._createCheckoutSession(
      this._subscriptionSessionOptions(priceId, customer, options),
      undefined,
      options.checkout,
    );

    return session;
  }

  /**
   * Creates a Checkout session that previews checkout settings the publisher hasn't saved yet.
   * The session is the one a new member signing up would get, marked as a preview in its
   * metadata. If Stripe refuses any of the settings, the preview fails with a ValidationError
   * saying so (see `reportRefusal`).
   *
   * @param {string} priceId
   * @param {object} options
   * @param {string} options.successUrl
   * @param {string} options.cancelUrl
   * @param {number} options.trialDays
   * @param {number} options.expiresInSeconds How long the checkout takes payment for, counted
   *   from when it's created, instead of Stripe's default of a day.
   * @param {CheckoutDefinition} options.checkout The settings being previewed.
   *
   * @returns {Promise<ICheckoutSession>}
   */
  async createPreviewCheckoutSession(priceId, options) {
    await this._rateLimitBucket.throttle();
    const stripeSessionOptions = {
      ...this._subscriptionSessionOptions(priceId, null, {
        successUrl: options.successUrl,
        cancelUrl: options.cancelUrl,
        trialDays: options.trialDays,
        metadata: { ghost_checkout_preview: true },
      }),
      expires_at: Math.floor(Date.now() / 1000) + options.expiresInSeconds,
    };
    try {
      return await this._createWithFallback(
        stripeSessionOptions,
        undefined,
        checkoutSessionParts(options.checkout),
        reportRefusal,
      );
    } catch (err) {
      if (isStripeRefusal(err)) {
        reportRefusal(null, err);
      }
      throw err;
    }
  }

  /**
   * The parameters of a Checkout session for a new subscription.
   *
   * @private
   * @param {string} priceId
   * @param {ICustomer | null} customer
   * @param {object} options
   * @param {Object.<String, any>} [options.metadata]
   * @param {Object.<String, string>} [options.subscriptionMetadata]
   * @param {string} [options.successUrl]
   * @param {string} [options.cancelUrl]
   * @param {string} [options.customerEmail]
   * @param {number} [options.trialDays]
   * @param {string} [options.coupon]
   */
  _subscriptionSessionOptions(priceId, customer, options) {
    const metadata = options.metadata || undefined; // https://docs.stripe.com/api/metadata some limits to how much can be passed
    const customerId = customer ? customer.id : undefined;
    const customerEmail = customer ? customer.email : options.customerEmail;

    let discounts;
    if (options.coupon) {
      discounts = [{ coupon: options.coupon }];
    }

    const subscriptionData = {
      trial_from_plan: true,
      items: [
        {
          plan: priceId,
        },
      ],
      metadata: options.subscriptionMetadata,
    };

    /**
     * `trial_from_plan` is deprecated.
     * Replaces it in favor of custom trial period days stored in Ghost
     */
    if (typeof options.trialDays === 'number' && options.trialDays > 0) {
      delete subscriptionData.trial_from_plan;
      subscriptionData.trial_period_days = options.trialDays;
    }

    const stripeSessionOptions = {
      payment_method_types: this.PAYMENT_METHOD_TYPES,
      managed_payments: MANAGED_PAYMENTS_DISABLED,
      success_url: options.successUrl || this._config.checkoutSessionSuccessUrl,
      cancel_url: options.cancelUrl || this._config.checkoutSessionCancelUrl,
      allow_promotion_codes: discounts ? undefined : this._config.enablePromoCodes,
      ...taxSessionParams({ automaticTax: this._config.enableAutomaticTax }),
      metadata,
      discounts,
      /*
            line_items: [{
                price: priceId
            }]
            */
      // This is deprecated and using the old way of doing things with Plans.
      // It should be replaced with the line_items entry above when possible,
      // however, this would lose the "trial from plan" feature which has also
      // been deprecated by Stripe
      subscription_data: subscriptionData,
    };

    /* We are only allowed to specify one of these; email will be pulled from
           customer object on Stripe side if that object already exists. */
    if (customerId) {
      stripeSessionOptions.customer = customerId;
    } else {
      stripeSessionOptions.customer_email = customerEmail;
    }

    return stripeSessionOptions;
  }

  /**
   * Create a new Stripe Checkout Session for a donation.
   *
   * @param {object} options
   * @param {string} options.priceId
   * @param {string} options.successUrl
   * @param {string} options.cancelUrl
   * @param {Object.<String, any>} options.metadata
   * @param {ICustomer} [options.customer]
   * @param {string} [options.customerEmail]
   * @param {string} [options.personalNote]
   * @param {CheckoutDefinition | null} options.checkout How the checkout looks. Null sends nothing
   *   from Ghost's settings.
   *
   * @returns {Promise<ICheckoutSession>}
   */
  async createDonationCheckoutSession({
    priceId,
    successUrl,
    cancelUrl,
    metadata,
    customer,
    customerEmail,
    personalNote,
    checkout,
  }) {
    await this._rateLimitBucket.throttle();

    /**
     * @type {Stripe.Checkout.SessionCreateParams}
     */

    metadata = {
      ...metadata,
      ghost_donation: true,
    };

    const stripeSessionOptions = {
      mode: 'payment',
      managed_payments: MANAGED_PAYMENTS_DISABLED,
      success_url: successUrl || this._config.checkoutSessionSuccessUrl,
      cancel_url: cancelUrl || this._config.checkoutSessionCancelUrl,
      ...taxSessionParams({ automaticTax: this._config.enableAutomaticTax }),
      metadata,
      customer: customer ? customer.id : undefined,
      customer_email: !customer && customerEmail ? customerEmail : undefined,
      submit_type: 'pay',
      invoice_creation: {
        enabled: true,
        invoice_data: {
          // Stripe does not inherit Checkout Session metadata for invoice records
          metadata,
        },
      },
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      custom_fields: [
        {
          key: 'donation_message',
          label: {
            type: 'custom',
            custom: personalNote || 'Add a personal note',
          },
          type: 'text',
          optional: true,
        },
      ],
    };

    const session = await this._createCheckoutSession(stripeSessionOptions, undefined, checkout);
    return session;
  }

  /**
   * Create a new Stripe Checkout Session for a gift subscription.
   *
   * @param {object} options
   * @param {number} options.amount
   * @param {string} options.currency
   * @param {string} options.tierName
   * @param {'month'|'year'} options.cadence
   * @param {number} options.duration
   * @param {object} options.metadata
   * @param {string} options.successUrl
   * @param {string} options.cancelUrl
   * @param {ICustomer|null} options.customer
   * @param {string} [options.customerEmail]
   * @param {string} options.idempotencyKey
   * @param {CheckoutDefinition | null} options.checkout How the checkout looks. Null sends nothing
   *   from Ghost's settings.
   *
   * @returns {Promise<ICheckoutSession>}
   */
  async createGiftCheckoutSession({
    amount,
    currency,
    tierName,
    cadence,
    duration,
    metadata,
    successUrl,
    cancelUrl,
    customer,
    customerEmail,
    idempotencyKey,
    checkout,
  }) {
    await this._rateLimitBucket.throttle();

    const cadenceLabel =
      cadence === 'year'
        ? i18n.t('{count} year', { count: duration })
        : i18n.t('{count} month', { count: duration });

    const stripeSessionOptions = {
      mode: 'payment',
      managed_payments: MANAGED_PAYMENTS_DISABLED,
      success_url: successUrl,
      cancel_url: cancelUrl,
      ...taxSessionParams({ automaticTax: this._config.enableAutomaticTax }),
      metadata,
      customer: customer ? customer.id : undefined,
      customer_email: !customer && customerEmail ? customerEmail : undefined,
      submit_type: 'pay',
      invoice_creation: {
        enabled: true,
      },
      line_items: [
        {
          price_data: {
            currency,
            unit_amount: amount,
            product_data: {
              name: `${i18n.t('Gift subscription')} — ${tierName} (${cadenceLabel})`,
            },
          },
          quantity: 1,
        },
      ],
    };

    const session = await this._createCheckoutSession(
      stripeSessionOptions,
      { idempotencyKey },
      checkout,
    );

    return session;
  }

  /**
   * Create a new Stripe Checkout Setup Session.
   *
   * @param {ICustomer} customer
   * @param {object} options
   * @param {string} options.successUrl
   * @param {string} options.cancelUrl
   * @param {string} options.currency - 3-letter ISO code in lowercase, e.g. `usd`
   * @param {CheckoutDefinition | null} options.checkout How the checkout looks. Null sends nothing
   *   from Ghost's settings.
   * @returns {Promise<ICheckoutSession>}
   */
  async createCheckoutSetupSession(customer, options) {
    await this._rateLimitBucket.throttle();
    const stripeSessionOptions = {
      mode: 'setup',
      managed_payments: MANAGED_PAYMENTS_DISABLED,
      payment_method_types: this.PAYMENT_METHOD_TYPES,
      success_url: options.successUrl || this._config.checkoutSetupSessionSuccessUrl,
      cancel_url: options.cancelUrl || this._config.checkoutSetupSessionCancelUrl,
      customer_email: customer.email,
      setup_intent_data: {
        metadata: {
          customer_id: customer.id,
        },
      },

      // Note: this is required for dynamic payment methods
      // https://docs.stripe.com/api/checkout/sessions/create#create_checkout_session-currency
      currency: this.labs.isSet('additionalPaymentMethods') ? options.currency : undefined,
    };
    const session = await this._createCheckoutSession(
      stripeSessionOptions,
      undefined,
      options.checkout,
    );

    return session;
  }

  /**
   * The Checkout branding set in the Stripe dashboard: the business name and images Checkout
   * shows, and its colors, corners and font.
   *
   * Stripe's Account API doesn't return Checkout's design, but a session created without
   * `branding_settings` reports the branding it resolved. So this creates a setup session, which
   * needs no price and takes no payment, and expires it straight away. Nobody opens it, so
   * Stripe doesn't count it as a checkout visit.
   *
   * @returns {Promise<unknown>} Stripe's `branding_settings`
   */
  async getCheckoutBranding() {
    await this._rateLimitBucket.throttle();
    const session = await this._stripe.checkout.sessions.create({
      mode: 'setup',
      managed_payments: MANAGED_PAYMENTS_DISABLED,
      payment_method_types: ['card'],
      success_url: this._config.checkoutSetupSessionSuccessUrl,
      metadata: { ghost_checkout_preview: true },
    });

    try {
      await this._rateLimitBucket.throttle();
      await this._stripe.checkout.sessions.expire(session.id);
    } catch (err) {
      // Not worth failing the branding read for: no buyer has the session's link, so nobody can
      // open it, and Stripe expires it after a day anyway.
      logging.warn(
        { event: { name: 'stripe_checkout.branding.expire_failed' }, err, session_id: session.id },
        'Failed to expire the session used to read the Stripe Checkout branding',
      );
    }

    return session.branding_settings;
  }

  /**
   * Create a new Stripe Billing Portal Session.
   *
   * @param {ICustomer} customer
   * @param {object} options
   * @param {string} options.returnUrl
   * @param {string} [options.configurationId]
   * @returns {Promise<IBillingSession>}
   */
  async createBillingPortalSession(customer, options) {
    await this._rateLimitBucket.throttle();

    const stripeOptions = {
      customer: customer.id,
      return_url: options.returnUrl || this._config.billingPortalReturnUrl,
    };

    if (options.configurationId) {
      stripeOptions.configuration = options.configurationId;
    }

    const session = await this._stripe.billingPortal.sessions.create(stripeOptions);

    return session;
  }

  /**
   * Get the Stripe public key.
   *
   * @returns {string}
   */
  getPublicKey() {
    return this._config.publicKey;
  }

  /**
   * Retrieve the Stripe Price object by ID.
   *
   * @param {string} id
   * @param {object} options
   *
   * @returns {Promise<IPrice>}
   */
  async getPrice(id, options = {}) {
    debug(`getPrice(${id}, ${JSON.stringify(options)})`);

    return await this._stripe.prices.retrieve(id, options);
  }

  /**
   * Retrieve the Stripe Subscription object by ID.
   *
   * @param {string} id
   *
   * @returns {Promise<import('./stripe-api-responses').StripeSubscription>}
   */
  async getSubscription(id) {
    debug(`getSubscription(${id})`);
    try {
      await this._rateLimitBucket.throttle();
      const subscription = await this._stripe.subscriptions.retrieve(id);
      debug(`getSubscription(${id}) -> Success`);
      return readResponse(StripeSubscription, subscription, `subscription ${id}`);
    } catch (err) {
      debug(`getSubscription(${id}) -> ${err.type}`);
      throw err;
    }
  }

  /**
   * Stripe subscription `id` as Ghost links it to a member: Ghost's description of the subscription
   * and the card it's paid with, read from Stripe (see `subscription-description.ts`).
   *
   * @param {string} id
   *
   * @returns {Promise<import('./subscription-description').SubscriptionDescription>}
   */
  async getSubscriptionToLink(id) {
    return await loadSubscriptionDescription(this, id);
  }

  /**
   * Cancel the Stripe Subscription by ID.
   *
   * @param {string} id
   *
   * @returns {Promise<import('./stripe-api-responses').SubscriptionReference>}
   */
  async cancelSubscription(id) {
    debug(`cancelSubscription(${id})`);
    try {
      await this._rateLimitBucket.throttle();
      const subscription = await this._stripe.subscriptions.del(id);
      debug(`cancelSubscription(${id}) -> Success`);
      return readResponse(SubscriptionReference, subscription, `subscription ${id}`);
    } catch (err) {
      debug(`cancelSubscription(${id}) -> ${err.type}`);
      throw err;
    }
  }

  /**
   * Cancel the Stripe Subscription at the end of the current period by ID.
   *
   * @param {string} id - The ID of the Subscription to modify
   * @param {string} [reason=''] - The user defined cancellation reason
   *
   * @returns {Promise<import('./stripe-api-responses').SubscriptionReference>}
   */
  async cancelSubscriptionAtPeriodEnd(id, reason = '') {
    await this._rateLimitBucket.throttle();
    const subscription = await this._stripe.subscriptions.update(id, {
      cancel_at_period_end: true,
      metadata: {
        cancellation_reason: reason,
      },
    });
    return readResponse(SubscriptionReference, subscription, `subscription ${id}`);
  }

  /**
   * Continue the Stripe Subscription at the end of the current period by ID.
   *
   * @param {string} id - The ID of the Subscription to modify
   *
   * @returns {Promise<import('./stripe-api-responses').SubscriptionReference>}
   */
  async continueSubscriptionAtPeriodEnd(id) {
    await this._rateLimitBucket.throttle();
    const subscription = await this._stripe.subscriptions.update(id, {
      cancel_at_period_end: false,
      metadata: {
        cancellation_reason: null,
      },
    });
    return readResponse(SubscriptionReference, subscription, `subscription ${id}`);
  }

  /**
   * Removes the discount from a subscription whose price a member has changed, and clears the
   * marker that `changeSubscriptionPrice` left for it (see `PLAN_CHANGE_DISCOUNT_MARKER`).
   *
   * Sent as `discounts` rather than `coupon`, as are coupons added to a subscription: Stripe
   * refuses `coupon` on a subscription in flexible billing mode, which subscriptions created at
   * Stripe API version 2025-09-30 or later default to, while `discounts` works in either billing
   * mode. The Stripe SDK's types for Ghost's pinned API version predate `discounts` on
   * subscriptions and declare only `coupon`, so a type error here isn't fixed by going back to
   * `coupon`. `discounts` is sent as an empty string, which Stripe reads as removing every
   * discount: the SDK leaves an empty list out of the request altogether.
   *
   * @param {string} id - The ID of the subscription to remove the discount from
   *
   * @returns {Promise<import('./stripe-api-responses').SubscriptionReference>}
   */
  async removePlanChangeDiscount(id) {
    await this._rateLimitBucket.throttle();
    const subscription = await this._stripe.subscriptions.update(id, {
      discounts: '',
      metadata: { [PLAN_CHANGE_DISCOUNT_MARKER]: null },
    });
    return readResponse(SubscriptionReference, subscription, `subscription ${id}`);
  }

  /**
   * Add a coupon to the Stripe Subscription by ID, sent as `discounts` for the reason given on
   * `removePlanChangeDiscount`.
   *
   * @param {string} id - The ID of the subscription to add coupon to
   * @param {string} couponId - The ID of the coupon to apply
   *
   * @returns {Promise<import('./stripe-api-responses').SubscriptionReference>}
   */
  async addCouponToSubscription(id, couponId) {
    await this._rateLimitBucket.throttle();
    const subscription = await this._stripe.subscriptions.update(id, {
      discounts: [{ coupon: couponId }],
    });
    return readResponse(SubscriptionReference, subscription, `subscription ${id}`);
  }

  /**
   * Update the price of the Stripe SubscriptionItem by Subscription ID,
   * SubscriptionItem ID, and Price ID.
   *
   * @param {string} subscriptionId - The ID of the Subscription to modify
   * @param {string} id - The ID of the SubscriptionItem
   * @param {string} price - The ID of the new Price
   * @param {object} [options={}] - Additional data to set on the subscription object
   * @param {('always_invoice'|'create_prorations'|'none')} [options.prorationBehavior='always_invoice'] - The proration behavior to use. See [Stripe docs](https://docs.stripe.com/api/subscriptions/update#update_subscription-proration_behavior) for more info
   * @param {string} [options.cancellationReason=null] - The user defined cancellation reason
   * @param {boolean} [options.preserveCancellation=false] - Leave a scheduled cancellation and its reason as they are, instead of reactivating the subscription
   *
   * @returns {Promise<import('./stripe-api-responses').SubscriptionReference>}
   */
  async updateSubscriptionItemPrice(subscriptionId, id, price, options = {}) {
    await this._rateLimitBucket.throttle();
    const params = {
      proration_behavior: options.prorationBehavior || 'always_invoice',
      items: [
        {
          id,
          price,
        },
      ],
    };
    if (!options.preserveCancellation) {
      params.cancel_at_period_end = false;
      params.metadata = {
        cancellation_reason: options.cancellationReason ?? null,
      };
    }
    const subscription = await this._stripe.subscriptions.update(subscriptionId, params);
    return readResponse(SubscriptionReference, subscription, `subscription ${subscriptionId}`);
  }

  /**
   * Changes the price of a member's subscription while the member is there to pay for it, ending
   * its trial if `endTrial`, and reactivating it if it's set to cancel at period end.
   *
   * Stripe charges the difference straight away. The change is made as a pending update, so it
   * waits on that charge rather than being made unpaid: when the member's bank asks them to
   * authenticate the payment (3D Secure), or declines it, the subscription stays on its price and
   * Stripe returns the payment intent the member can complete it with. Stripe makes the change once
   * the invoice is paid, sending `customer.subscription.updated`, and discards it, voiding the
   * invoice, if it isn't paid within 23 hours. Made unpaid, as Stripe makes a change by default,
   * the subscription would go past due and be canceled once Stripe stopped retrying.
   *
   * The trial is ended in the same update because a later `trial_end` discards a pending update.
   *
   * With `removeDiscount`, the change also marks the subscription for its discount to be removed
   * (see `PLAN_CHANGE_DISCOUNT_MARKER`). The discount itself can't go in the same update: Stripe
   * removes it straight away rather than holding it with the pending change, so a member who
   * didn't complete the payment would stay on their plan without their discount, and the prorated
   * charge for the rest of the current period would be at the new price's full amount. Metadata is
   * held with the pending change, so the marker is set only once the change is paid.
   *
   * @param {string} subscriptionId
   * @param {string} itemId - The subscription item whose price changes
   * @param {string} price - The ID of the new price
   * @param {object} options
   * @param {boolean} options.endTrial
   * @param {boolean} options.removeDiscount
   *
   * @returns {Promise<{subscription: import('./stripe-api-responses').SubscriptionReference, pendingPayment: PendingPayment | null}>}
   * The payment is the one the change waits on, with what Stripe.js needs to confirm it, or null
   * once the change is made.
   *
   * @typedef {object} PendingPayment
   * @property {string} status - The payment intent's, such as `requires_action` when the member's bank
   * asks them to authenticate it, or `requires_payment_method` when it was declined
   * @property {string} clientSecret - The payment intent's client secret
   * @property {string} publicKey - The publishable key to confirm it with
   */
  async changeSubscriptionPrice(subscriptionId, itemId, price, { endTrial, removeDiscount }) {
    await this._rateLimitBucket.throttle();
    const subscription = readResponse(
      ChangedSubscription,
      await this._stripe.subscriptions.update(subscriptionId, {
        proration_behavior: 'always_invoice',
        payment_behavior: 'pending_if_incomplete',
        items: [{ id: itemId, price }],
        ...(endTrial ? { trial_end: 'now' } : {}),
        cancel_at_period_end: false,
        metadata: {
          cancellation_reason: null,
          ...(removeDiscount ? { [PLAN_CHANGE_DISCOUNT_MARKER]: 'true' } : {}),
        },
        expand: ['latest_invoice.payment_intent'],
      }),
      `subscription ${subscriptionId}`,
    );
    const paymentIntent = subscription.latest_invoice?.payment_intent;
    if (!subscription.pending_update) {
      return { subscription, pendingPayment: null };
    }
    if (!paymentIntent) {
      throw new InternalServerError({
        message: 'Stripe left a change of plan pending without a payment to complete it',
        context: `subscription ${subscriptionId}`,
      });
    }
    const { status, client_secret: clientSecret } = paymentIntent;
    return {
      subscription,
      pendingPayment: { status, clientSecret, publicKey: this.getPublicKey() },
    };
  }

  /**
   * Create a new Stripe Subscription for a Customer by ID and Price ID.
   *
   * @param {string} customer - The ID of the Customer to create the subscription for
   * @param {string} price - The ID of the new Price
   *
   * @returns {Promise<import('./stripe-api-responses').SubscriptionReference>}
   */
  async createSubscription(customer, price) {
    await this._rateLimitBucket.throttle();
    const subscription = await this._stripe.subscriptions.create({
      customer,
      items: [{ price }],
    });
    return readResponse(SubscriptionReference, subscription, `new subscription for ${customer}`);
  }

  /**
   * Retrieve the Stripe SetupIntent object by ID.
   *
   * @param {string} id
   * @param {import('stripe').Stripe.SetupIntentRetrieveParams} options
   *
   * @returns {Promise<import('./stripe-api-responses').StripeSetupIntent>}
   */
  async getSetupIntent(id, options = {}) {
    await this._rateLimitBucket.throttle();
    const setupIntent = await this._stripe.setupIntents.retrieve(id, options);
    return readResponse(StripeSetupIntent, setupIntent, `setup intent ${id}`);
  }

  /**
   * Attach a PaymentMethod to a Customer
   *
   * @param {string} customer
   * @param {string} paymentMethod
   *
   * @returns {Promise<void>}
   */
  async attachPaymentMethodToCustomer(customer, paymentMethod) {
    await this._rateLimitBucket.throttle();
    await this._stripe.paymentMethods.attach(paymentMethod, { customer });
    return;
  }

  /**
   * Retrieve the Stripe PaymentMethod object by ID.
   *
   * @param {string} id
   *
   * @returns {Promise<import('./stripe-api-responses').StripePaymentMethod|null>} The payment
   *   method, or null when it isn't a card.
   */
  async getCardPaymentMethod(id) {
    await this._rateLimitBucket.throttle();
    const paymentMethod = readResponse(
      StripePaymentMethod,
      await this._stripe.paymentMethods.retrieve(id),
      `payment method ${id}`,
    );
    if (paymentMethod.type !== 'card') {
      return null;
    }

    return paymentMethod;
  }

  /**
   * Update the default PaymentMethod for a Subscription.
   *
   * @param {string} subscription
   * @param {string} paymentMethod
   *
   * @returns {Promise<import('./stripe-api-responses').SubscriptionReference>}
   */
  async updateSubscriptionDefaultPaymentMethod(subscription, paymentMethod) {
    await this._rateLimitBucket.throttle();
    const updated = await this._stripe.subscriptions.update(subscription, {
      default_payment_method: paymentMethod,
    });
    return readResponse(SubscriptionReference, updated, `subscription ${subscription}`);
  }

  /**
   * Create a new Stripe Billing Portal Configuration.
   *
   * @param {object} options
   * @param {object} options.business_profile
   * @param {string} [options.business_profile.headline]
   * @param {object} options.features
   * @param {string} options.default_return_url
   *
   * @returns {Promise<import('stripe').Stripe.BillingPortal.Configuration>}
   */
  async createBillingPortalConfiguration(options) {
    await this._rateLimitBucket.throttle();
    return await this._stripe.billingPortal.configurations.create(options);
  }

  /**
   * Update an existing Stripe Billing Portal Configuration.
   *
   * @param {string} id
   * @param {object} options
   * @param {object} options.business_profile
   * @param {string} [options.business_profile.headline]
   * @param {object} options.features
   * @param {string} options.default_return_url
   *
   * @returns {Promise<import('stripe').Stripe.BillingPortal.Configuration>}
   */
  async updateBillingPortalConfiguration(id, options) {
    await this._rateLimitBucket.throttle();
    return await this._stripe.billingPortal.configurations.update(id, options);
  }
};
