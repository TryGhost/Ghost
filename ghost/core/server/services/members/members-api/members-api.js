const { Router } = require('express');
const errors = require('@tryghost/errors');
const logging = require('@tryghost/logging');

const PaymentsService = require('./services/payments-service');
const TokenService = require('./services/token-service');
const { lookupGeolocation } = require('../../../lib/geolocation');
const MemberBREADService = require('./services/member-bread-service');
const { MemberAccountService } = require('../account-service');
const MemberRepository = require('./repositories/member-repository');
const NextPaymentCalculator = require('./services/next-payment-calculator');

const EventRepository = require('./repositories/event-repository');
const ProductRepository = require('./repositories/product-repository');
const RouterController = require('./controllers/router-controller');
const MemberController = require('./controllers/member-controller');
const WellKnownController = require('./controllers/well-known-controller');

const { EmailSuppressedEvent } = require('../../email-suppression-list/email-suppression-list');
const MagicLink = require('../../../lib/magic-link/magic-link');
const DomainEvents = require('@tryghost/domain-events');
const automationsApi = require('../../automations/automations-api');
const { isSameEmailAddress } = require('./utils/same-email-address');

// The geolocation stored on a member: country and region of the IP they signed up from
async function getGeolocationFromIP(ip) {
  const location = await lookupGeolocation(ip);
  return (
    location && {
      country: location.country,
      country_code: location.country_code,
      region: location.region,
    }
  );
}

module.exports = function MembersAPI({
  tokenConfig: { issuer, signingKeys },
  auth: { allowSelfSignup = () => true, getSigninURL, tokenProvider },
  mail: { transporter, getText, getHTML, getSubject },
  models: {
    DonationPaymentEvent,
    EmailRecipient,
    StripeCustomer,
    StripeCustomerSubscription,
    Member,
    MemberNewsletter,
    MemberCancelEvent,
    MemberSubscribeEvent,
    MemberLoginEvent,
    MemberPaidSubscriptionEvent,
    MemberPaymentEvent,
    MemberStatusEvent,
    MemberProductEvent,
    MemberEmailChangeEvent,
    MemberCreatedEvent,
    SubscriptionCreatedEvent,
    MemberLinkClickEvent,
    EmailSpamComplaintEvent,
    Offer,
    OfferRedemption,
    StripeProduct,
    StripePrice,
    Product,
    Settings,
    Comment,
    MemberFeedback,
    Automation,
    WelcomeEmailAutomationRun,
    AutomatedEmailRecipient,
  },
  tiersService,
  stripeAPIService,
  offersAPI,
  labsService,
  newslettersService,
  memberAttributionService,
  emailSuppressionList,
  settingsCache,
  sentry,
  settingsHelpers,
  urlUtils,
  urlService,
  commentsService,
  senderPolicy,
  giftService,
  metafieldValues,
  metafieldActivity,
  metafieldBindings,
  tierRequirements,
  checkouts,
  pendingCheckouts,
  tracking,
  membersTracking,
}) {
  const tokenService = new TokenService({
    signingKeys,
    issuer,
  });

  const productRepository = new ProductRepository({
    Product,
    Settings,
    StripeProduct,
    StripePrice,
    stripeAPIService,
  });

  const memberRepository = new MemberRepository({
    stripeAPIService,
    tokenService,
    newslettersService,
    productRepository,
    automationsApi,
    Automation,
    WelcomeEmailAutomationRun,
    Member,
    MemberNewsletter,
    MemberCancelEvent,
    MemberSubscribeEventModel: MemberSubscribeEvent,
    MemberPaidSubscriptionEvent,
    MemberEmailChangeEvent,
    MemberStatusEvent,
    MemberProductEvent,
    MemberCreatedEvent,
    SubscriptionCreatedEvent,
    OfferRedemption,
    StripeCustomer,
    StripeCustomerSubscription,
    offersAPI,
    metafieldValues,
  });

  const eventRepository = new EventRepository({
    urlService,
    DonationPaymentEvent,
    EmailRecipient,
    MemberSubscribeEvent,
    MemberPaidSubscriptionEvent,
    MemberPaymentEvent,
    MemberStatusEvent,
    MemberLoginEvent,
    MemberCreatedEvent,
    MemberLinkClickEvent,
    MemberFeedback,
    EmailSpamComplaintEvent,
    Comment,
    labsService,
    memberAttributionService,
    MemberEmailChangeEvent,
    metafieldActivity,
    AutomatedEmailRecipient,
    giftSubscriptions: giftService,
  });

  const nextPaymentCalculator = new NextPaymentCalculator();

  const memberBREADService = new MemberBREADService({
    offersAPI,
    memberRepository,
    emailService: {
      async sendEmailWithMagicLink({ email, requestedType }) {
        return sendEmailWithMagicLink({
          email,
          requestedType,
          options: {
            forceEmailType: true,
          },
        });
      },
    },
    stripeService: stripeAPIService,
    memberAttributionService,
    emailSuppressionList,
    settingsHelpers,
    nextPaymentCalculator,
    commentsService,
    giftService,
    metafieldValues,
    transaction: (fn) => Member.transaction(fn),
  });

  const magicLinkService = new MagicLink({
    transporter,
    tokenProvider,
    getSigninURL,
    getText,
    getHTML,
    getSubject,
    sentry,
    labsService,
  });

  const paymentsService = new PaymentsService({
    StripeProduct,
    StripePrice,
    StripeCustomer,
    Offer,
    offersAPI,
    stripeAPIService,
    settingsCache,
    checkouts,
  });

  const account = new MemberAccountService({
    memberBREADService,
    members: memberRepository,
    emailSuppressionList,
    metafieldValues,
    metafieldBindings,
    requirements: tierRequirements,
  });

  const memberController = new MemberController({
    memberRepository,
    productRepository,
    paymentsService,
    tiersService,
    StripePrice,
    tokenService,
    sendEmailWithMagicLink,
    settingsCache,
    account,
    tracking: membersTracking,
  });

  const routerController = new RouterController({
    offersAPI,
    paymentsService,
    tiersService,
    memberRepository,
    allowSelfSignup,
    magicLinkService,
    stripeAPIService,
    tokenService,
    sendEmailWithMagicLink,
    memberAttributionService,
    labsService,
    newslettersService,
    settingsCache,
    settingsHelpers,
    sentry,
    urlUtils,
    senderPolicy,
    giftService,
    checkouts,
    pendingCheckouts,
    tracking,
  });

  const wellKnownController = new WellKnownController({
    tokenService,
  });

  const users = memberRepository;

  async function sendEmailWithMagicLink({
    email,
    requestedType,
    tokenData,
    options = { forceEmailType: false },
    referrer = null,
    includeOTC = false,
  }) {
    let type = requestedType;
    if (!options.forceEmailType) {
      const member = await users.getByEmail(email);
      if (member) {
        type = 'signin';
      } else if (type !== 'subscribe') {
        type = 'signup';
      }
    }
    return magicLinkService.sendMagicLink({
      email,
      type,
      tokenData: Object.assign({ email, type }, tokenData),
      referrer,
      includeOTC,
    });
  }

  /**
   *
   * @param {string} email
   * @param {'signin'|'signup'} type When you specify 'signin' this will prevent the creation of a new member if no member is found with the provided email
   * @param {*} [tokenData] Optional token data to add to the token
   * @returns
   */
  function getMagicLink(email, type, tokenData = {}) {
    return magicLinkService.getMagicLink({
      tokenData: { email, ...tokenData },
      type,
    });
  }

  async function getTokenDataFromMagicLinkToken(token, otcVerification) {
    return await magicLinkService.getDataFromToken(token, otcVerification);
  }

  async function getMemberDataFromMagicLinkToken(token, otcVerification) {
    const {
      email: tokenEmail,
      labels = [],
      name = '',
      oldEmail,
      newsletters,
      attribution,
      reqIp,
      type,
      giftToken,
    } = await getTokenDataFromMagicLinkToken(token, otcVerification);
    // Members are saved with trimmed emails, which a token made before trimming can lack.
    const email = typeof tokenEmail === 'string' ? tokenEmail.trim() : tokenEmail;
    if (!email) {
      return null;
    }

    // A member saved with a padded email before trimming is found by the token's email first.
    let member = !oldEmail && email !== tokenEmail ? await getMemberIdentityData(tokenEmail) : null;
    // The lookup also matches addresses that differ in accents or `ß`; only the member stored
    // under this address (ignoring case) is its member. The row is kept to check signups below.
    const lookupEmail = oldEmail || email;
    const found = await memberBREADService.read({ email: lookupEmail }, { metafieldsFor: null });
    member ??= found && isSameEmailAddress(found.email, lookupEmail) ? found : null;

    if (member) {
      if (oldEmail && (!type || type === 'updateEmail')) {
        // user exists but wants to change their email address
        await users.update({ email }, { id: member.id });
        await MemberLoginEvent.add({ member_id: member.id });
        return getMemberIdentityData(email);
      }

      if (giftToken) {
        await giftService.service.redeem({
          token: giftToken,
          memberId: member.id,
        });
      }

      await MemberLoginEvent.add({ member_id: member.id });
      return getMemberIdentityData(member.email);
    }

    // Note: old tokens can still have a missing type (we can remove this after a couple of weeks)
    if (type && !['signup', 'subscribe'].includes(type)) {
      // Don't allow sign up
      // Note that we use the type from inside the magic token so this behaviour can't be changed
      return null;
    }

    // Another member's address is equal to this one under the database collation (it differs
    // only in accents or `ß`), so this address can't be stored as a new member. The link was
    // sent to this address, not to that member's, so it doesn't sign in as them either.
    // Without an old email the lookup above already searched this address.
    if (oldEmail ? await users.get({ email }) : found) {
      return null;
    }

    let geolocation;
    if (reqIp) {
      try {
        geolocation = JSON.stringify(await getGeolocationFromIP(reqIp));
      } catch (err) {
        logging.warn(err);
        // no-op, we don't want to stop anything working due to
        // geolocation lookup failing
      }
    }

    let newMember;

    if (giftToken) {
      newMember = await Member.transaction(async (transacting) => {
        const created = await users.create(
          { name, email, labels, newsletters, attribution, geolocation, status: 'gift' },
          { transacting },
        );
        await giftService.service.redeem({
          token: giftToken,
          memberId: created.id,
          transacting,
          newMember: true,
        });
        return created;
      });
    } else {
      newMember = await users.create({
        name,
        email,
        labels,
        newsletters,
        attribution,
        geolocation,
      });
    }

    await MemberLoginEvent.add({ member_id: newMember.id });
    return getMemberIdentityData(email);
  }

  async function getMemberIdentityData(email) {
    const member = await memberBREADService.read({ email }, { metafieldsFor: null });
    // The lookup also matches addresses that differ in accents or `ß`; only the member stored
    // under this address (ignoring case) is its member.
    if (!member || !isSameEmailAddress(member.email, email)) {
      return null;
    }
    return member;
  }

  async function getMemberIdentity(transientId) {
    if (!transientId) {
      return null;
    }

    const member = await users.get({ transient_id: transientId });
    return member ? { id: member.id, email: member.get('email') } : null;
  }

  async function getMemberIdentityDataFromTransientId(transientId) {
    return memberBREADService.read({ transient_id: transientId }, { metafieldsFor: null });
  }

  async function cycleTransientId(memberId) {
    await users.cycleTransientId({ id: memberId });
  }

  async function getMemberIdentityToken(transientId) {
    const member = await getMemberIdentityDataFromTransientId(transientId);
    if (!member) {
      return null;
    }
    return tokenService.encodeIdentityToken({ sub: member.email });
  }

  async function getMemberContentToken(transientId) {
    const member = await getMemberIdentity(transientId);
    if (!member) {
      return null;
    }
    return tokenService.encodeContentToken({ sub: member.email, transientId });
  }

  /**
   * The member a content token reads as, looked up now so their current status
   * decides access. Refuses a token whose session has been signed out everywhere
   * since it was issued. Returns only what gating reads; their tiers come from
   * getMemberTiers, for the reads that need them.
   *
   * @param {string} token
   * @returns {Promise<{id: string, uuid: string, status: string}>}
   */
  async function getMemberDataFromContentToken(token) {
    let claims;
    try {
      claims = await tokenService.decodeContentToken(token);
    } catch (err) {
      const expired = err?.name === 'TokenExpiredError';
      throw new errors.UnauthorizedError({
        message: expired ? 'Member token has expired.' : 'Invalid member token.',
        code: expired ? 'MEMBER_TOKEN_EXPIRED' : 'MEMBER_TOKEN_INVALID',
      });
    }

    const model = await users.get(
      { email: claims.sub },
      { columns: ['id', 'uuid', 'email', 'status', 'transient_id'] },
    );
    if (!model || !isSameEmailAddress(model.get('email'), claims.sub)) {
      throw new errors.UnauthorizedError({
        message: 'Invalid member token.',
        code: 'MEMBER_TOKEN_INVALID',
      });
    }

    if (!tokenService.isSameSession(claims.sid, model.get('transient_id'))) {
      throw new errors.UnauthorizedError({
        message: 'Member session has been signed out.',
        code: 'MEMBER_SESSION_REVOKED',
      });
    }

    return { id: model.id, uuid: model.get('uuid'), status: model.get('status') };
  }

  /**
   * The tiers a member holds, through the relation a themed page's member is
   * read with (see getMemberDataFromSession), so both gate alike.
   *
   * @param {string} memberId
   * @returns {Promise<Array<{id: string, slug: string}>>}
   */
  async function getMemberTiers(memberId) {
    const products = await Member.forge({ id: memberId }).related('products').fetch();
    return products.map((product) => ({ id: product.id, slug: product.get('slug') }));
  }

  async function getMemberEntitlementToken(transientId) {
    const member = await getMemberIdentityDataFromTransientId(transientId);
    if (!member) {
      return null;
    }

    const activeTierIds = [
      ...new Set(
        (member.subscriptions || [])
          .filter((sub) => users.isActiveSubscriptionStatus(sub.status))
          .map((sub) => sub?.tier?.id)
          .filter(Boolean),
      ),
    ];

    return tokenService.encodeEntitlementToken({
      sub: member.email,
      memberUuid: member.uuid,
      paid: member.status !== 'free',
      activeTierIds,
    });
  }

  async function setMemberGeolocationFromIp(email, ip) {
    if (!email || !ip) {
      throw new errors.IncorrectUsageError({
        message: 'setMemberGeolocationFromIp() expects email and ip arguments to be present',
      });
    }

    // toJSON() is needed here otherwise users.update() will pick methods off
    // the model object rather than data and fail to edit correctly
    const member = (await users.get({ email })).toJSON();

    if (!member) {
      throw new errors.NotFoundError({
        message: `Member with email address ${email} does not exist`,
      });
    }

    // max request time is 500ms so shouldn't slow requests down too much
    const geolocation = JSON.stringify(await getGeolocationFromIP(ip));
    if (geolocation) {
      await users.update({ geolocation }, { id: member.id });
    }

    return getMemberIdentityData(email);
  }

  const forwardError = (fn) =>
    async function forwardErrorMw(req, res, next) {
      try {
        await fn(req, res, next);
      } catch (err) {
        next(err);
      }
    };

  const middleware = {
    sendMagicLink: Router().use(
      forwardError((req, res) => routerController.sendMagicLink(req, res)),
    ),
    verifyOTC: Router().use(forwardError((req, res) => routerController.verifyOTC(req, res))),
    createCheckoutSession: Router().use(
      forwardError((req, res) => routerController.createCheckoutSession(req, res)),
    ),
    createCheckoutSetupSession: Router().use(
      forwardError((req, res) => routerController.createCheckoutSetupSession(req, res)),
    ),
    createBillingPortalSession: Router().use(
      forwardError((req, res) => routerController.createBillingPortalSession(req, res)),
    ),
    updateEmailAddress: Router().use(
      forwardError((req, res) => memberController.updateEmailAddress(req, res)),
    ),
    updateSubscription: Router({ mergeParams: true }).use(
      forwardError((req, res) => memberController.updateSubscription(req, res)),
    ),
    applyOfferToSubscription: Router({ mergeParams: true }).use(
      forwardError((req, res) => memberController.applyOfferToSubscription(req, res)),
    ),
    getMemberOffers: Router().use(
      forwardError((req, res) => routerController.getMemberOffers(req, res)),
    ),
    wellKnown: Router().get('/jwks.json', (req, res) =>
      wellKnownController.getPublicKeys(req, res),
    ),
  };

  const getPublicConfig = function () {
    return Promise.resolve({
      getVerificationKey: (kid) => signingKeys.getVerificationKey(kid),
      issuer,
    });
  };

  DomainEvents.subscribe(EmailSuppressedEvent, async function (event) {
    const member = await memberRepository.get({ email: event.data.emailAddress });
    if (!member) {
      return;
    }
    await memberRepository.update({ email_disabled: true }, { id: member.id });
  });

  return {
    middleware,
    getMemberDataFromMagicLinkToken,
    getMemberIdentityToken,
    getMemberContentToken,
    getMemberDataFromContentToken,
    getMemberTiers,
    getMemberEntitlementToken,
    getMemberIdentityDataFromTransientId,
    getMemberIdentity,
    getMemberIdentityData,
    cycleTransientId,
    setMemberGeolocationFromIp,
    getPublicConfig,
    sendEmailWithMagicLink,
    getMagicLink,
    members: users,
    account,
    memberBREADService,
    events: eventRepository,
    productRepository,

    // Test helpers
    getTokenDataFromMagicLinkToken,
    paymentsService,
  };
};
