import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import sinon from 'sinon';
import { loadBootFunction } from './harness';

function createServicesHarness({ rescheduleOnBoot = true } = {}) {
  const stripe = sinon.stub().resolves();
  // These initializers are synchronous in production.
  const gifts = sinon.stub();
  const analytics = sinon.stub();
  const emailSuppressionList = { init: sinon.stub().resolves() };
  const oembed = sinon.stub().resolves();
  const mentions = sinon.stub().resolves();
  // Recommendations initializes synchronously and reads the mentions fields during its call.
  const recommendations = sinon.stub();
  const media = sinon.stub().resolves();
  const tagsPublic = sinon.stub().resolves();
  const postsPublic = sinon.stub().resolves();
  const stats = sinon.stub().resolves();
  const editorPresence = sinon.stub().resolves();
  const newsletters = sinon.stub().resolves();
  const upgrades = sinon.stub().resolves();
  const comments = sinon.stub().resolves();
  const explorePing = sinon.stub().resolves();
  const email = sinon.stub().resolves();
  const donations = sinon.stub().resolves();
  const tiers = sinon.stub().resolves();
  const memberAttribution = sinon.stub().resolves();
  // Staff captures the ready attribution service.
  const staff = sinon.stub().resolves();
  const linkTracking = sinon.stub().resolves();
  const memberWelcomeEmails = sinon.stub().resolves();
  const indexnow = sinon.stub().resolves();
  const indexnowStop = sinon.stub().resolves();
  const slack = sinon.stub().resolves();
  const slackStop = sinon.stub().resolves();
  // Webhook listener registration is synchronous in production; boot awaits whatever it returns.
  const webhooks = sinon.stub();
  const register = sinon.stub();
  const signingKeys = {};
  const start = sinon.stub().resolves();
  // Production init returns before its first poll. Poll behavior belongs to
  // the automations tests, not this boot orchestration harness.
  const automations = sinon.stub();
  const reschedule = sinon.stub().resolves();
  const jobsService = { start };
  const genericService = {
    init: async () => {},
    listen() {},
    api: { members: {} },
    handleImportJob() {},
    service: {},
  };
  const scheduler = { run() {}, rescheduleOnBoot };
  const site = {
    adapterManager: { getAdapter: () => scheduler },
    mail: { senderPolicy: {} },
    metrics: { metric() {} },
  };
  const segments = { init: async () => {}, service: { members() {}, hasMember() {} } };
  // Permissive: initServices has many dependencies, and only those listed here matter to these
  // tests. Every other dependency gets a generic service.
  const initServices = loadBootFunction(
    'initServices',
    {
      'node:assert/strict': assert,
      './server/adapters/scheduling/error-capture': { withErrorCapture: (value: unknown) => value },
      './shared/url-utils': { default: { urlFor: () => 'https://example.com/ghost/api/admin' } },
      './shared/settings-cache': { get: () => 'site-id' },
      './server/services/stripe': { init: stripe },
      './server/services/gifts': {
        init: gifts,
        deliveryService: {},
        service: {},
      },
      './server/services/oembed': { default: { init: oembed } },
      './server/services/mentions': {
        default: { init: mentions, service: { controller: {}, sendingService: {} } },
      },
      './server/services/recommendations': { default: { init: recommendations } },
      './server/services/email-analytics': {
        getGifts: () => ({}),
        getAutomations: () => ({}),
        getNewsletters: () => ({}),
        init: analytics,
      },
      './server/services/email-service': { init: email, service: {} },
      './server/services/email-service/tracking': { emailTracking: () => ({}) },
      './server/services/email-suppression-list': emailSuppressionList,
      './server/services/donations': { default: { init: donations } },
      './server/services/tiers': { default: { init: tiers } },
      './server/services/member-attribution': { default: { init: memberAttribution } },
      './server/services/staff': { default: { init: staff } },
      './server/services/link-tracking': { init: linkTracking },
      './server/services/member-welcome-emails': { default: { init: memberWelcomeEmails } },
      './server/services/webhooks': { listen: webhooks },
      './server/services/indexnow-ping': { default: { init: indexnow, stop: indexnowStop } },
      './server/services/slack-ping': { default: { init: slack, stop: slackStop } },
      './server/services/media-inliner': { default: { init: media, service: {} } },
      './server/services/tags-public': { default: { init: tagsPublic } },
      './server/services/posts-public': { default: { init: postsPublic } },
      './server/services/stats': { default: { init: stats } },
      './server/services/editor-presence': { default: { init: editorPresence } },
      './server/services/newsletters': { default: { init: newsletters } },
      './server/services/upgrades': { default: { init: upgrades } },
      './server/services/comments': { default: { init: comments } },
      './server/services/explore-ping': { default: { init: explorePing } },
      './server/services/post-scheduling': { default: { rescheduleAll: reschedule } },
      './server/services/jobs-service/register-job-handlers': { default: register },
      './server/services/signing-keys': { default: { service: signingKeys } },
      './server/services/automations': { automationsService: { init: automations } },
      './server/services/segments': { default: segments },
      './server/services/posts/segment-bindings': { PostSegmentBindingsService: class {} },
      './server/models': {
        Member: { readSegmentsWith: sinon.stub() },
        Post: { bindSegmentsWith: sinon.stub() },
      },
    },
    { fallback: () => ({ ...genericService, default: genericService }) },
  );
  return {
    initServices: (ghostServer?: { registerCleanupTask: sinon.SinonStub }): Promise<void> =>
      initServices({
        config: {},
        prometheusClient: null,
        jobsService,
        ghostServer,
        site,
      }),
    site,
    stripe,
    segments,
    gifts,
    oembed,
    mentions,
    recommendations,
    analytics,
    emailSuppressionList,
    media,
    tagsPublic,
    postsPublic,
    stats,
    editorPresence,
    newsletters,
    upgrades,
    comments,
    explorePing,
    email,
    donations,
    tiers,
    memberAttribution,
    staff,
    linkTracking,
    memberWelcomeEmails,
    webhooks,
    indexnow,
    indexnowStop,
    slack,
    slackStop,
    register,
    signingKeys,
    start,
    automations,
    reschedule,
  };
}

it('initializes dependencies and starts jobs before calling automations init', async function () {
  const boot = createServicesHarness();
  await boot.initServices();

  for (const dependency of [boot.gifts, boot.mentions, boot.analytics, boot.media, boot.email]) {
    sinon.assert.callOrder(dependency, boot.register);
  }
  sinon.assert.callOrder(boot.register, boot.start, boot.automations, boot.reschedule);
  sinon.assert.calledOnce(boot.automations);
});

it('passes the segments service to automations init', async function () {
  const boot = createServicesHarness();
  await boot.initServices();

  sinon.assert.calledOnce(boot.automations);
  assert.equal(boot.automations.firstCall.args[0].segments, boot.segments.service);
});

it('passes the eager email suppression list to email analytics before calling its init', async function () {
  // Current behaviour: analytics retains the root object itself, captured before
  // the root's init runs later in the same group.
  const boot = createServicesHarness();
  await boot.initServices();

  sinon.assert.calledOnce(boot.analytics);
  assert.equal(boot.analytics.firstCall.args[0].emailSuppressionList, boot.emailSuppressionList);
  sinon.assert.calledOnce(boot.emailSuppressionList.init);
  sinon.assert.callOrder(boot.analytics, boot.emailSuppressionList.init);
});

it('passes email analytics the metrics instance from the site dependencies', async function () {
  const boot = createServicesHarness();
  await boot.initServices();

  sinon.assert.calledOnce(boot.analytics);
  assert.equal(boot.analytics.firstCall.args[0].metrics, boot.site.metrics);
});

it('passes the site dependencies to the roots that look up adapters', async function () {
  const boot = createServicesHarness();
  await boot.initServices();

  for (const root of [
    boot.oembed,
    boot.stats,
    boot.tagsPublic,
    boot.postsPublic,
    boot.media,
    boot.editorPresence,
  ]) {
    sinon.assert.calledOnceWithExactly(root, sinon.match.same(boot.site));
  }
});

it('passes the site dependencies to the roots that take the logger', async function () {
  const boot = createServicesHarness();
  await boot.initServices();

  for (const root of [
    boot.newsletters,
    boot.oembed,
    boot.mentions,
    boot.stats,
    boot.staff,
    boot.tiers,
    boot.indexnow,
    boot.upgrades,
    boot.slack,
    boot.comments,
    boot.media,
    boot.recommendations,
    boot.explorePing,
    boot.editorPresence,
    boot.memberWelcomeEmails,
  ]) {
    sinon.assert.calledOnceWithExactly(root, sinon.match.same(boot.site));
  }
});

it('passes the ready signing keys service to job registration', async function () {
  const boot = createServicesHarness();
  await boot.initServices();

  assert.equal(boot.register.firstCall.args[0].signingKeys, boot.signingKeys);
});

it('does not reschedule posts when the scheduling adapter opts out', async function () {
  const boot = createServicesHarness({ rescheduleOnBoot: false });
  await boot.initServices();

  sinon.assert.calledOnce(boot.start);
  sinon.assert.calledOnce(boot.automations);
  sinon.assert.notCalled(boot.reschedule);
});

it('waits for Stripe initialization before initializing gifts and the other services', async function () {
  const boot = createServicesHarness();
  const ready = Promise.withResolvers<void>();
  boot.stripe.returns(ready.promise);
  const startup = boot.initServices();

  try {
    // Drain runnable promise continuations while the dependency stays unresolved.
    await setImmediate();
    sinon.assert.calledOnce(boot.stripe);
    sinon.assert.notCalled(boot.gifts);
    sinon.assert.notCalled(boot.mentions);
    sinon.assert.notCalled(boot.analytics);
    sinon.assert.notCalled(boot.media);
    sinon.assert.notCalled(boot.register);
    sinon.assert.notCalled(boot.start);
  } finally {
    ready.resolve();
    await startup;
  }

  sinon.assert.calledOnce(boot.gifts);
  sinon.assert.calledOnce(boot.register);
  sinon.assert.calledOnce(boot.start);
});

it('waits for member attribution initialization before initializing staff', async function () {
  const boot = createServicesHarness();
  const ready = Promise.withResolvers<void>();
  boot.memberAttribution.returns(ready.promise);
  const startup = boot.initServices();

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.memberAttribution);
    sinon.assert.notCalled(boot.staff);
    sinon.assert.notCalled(boot.register);
  } finally {
    ready.resolve();
    await startup;
  }

  sinon.assert.calledOnce(boot.staff);
  sinon.assert.callOrder(boot.memberAttribution, boot.staff, boot.register);
});

it('propagates a synchronous recommendations initialization error without starting dependent work', async function () {
  const boot = createServicesHarness();
  const failure = new Error('recommendations initialization failed');
  boot.recommendations.throws(failure);

  await assert.rejects(boot.initServices(), (error) => error === failure);

  sinon.assert.notCalled(boot.register);
  sinon.assert.notCalled(boot.start);
  sinon.assert.notCalled(boot.automations);
  sinon.assert.notCalled(boot.reschedule);
});

it('registers the webhook listeners once, after mentions initialization', async function () {
  const boot = createServicesHarness();

  await boot.initServices();

  sinon.assert.calledOnceWithExactly(boot.webhooks);
  sinon.assert.callOrder(boot.mentions, boot.webhooks);
});

for (const [label, init, stop] of [
  ['IndexNow', 'indexnow', 'indexnowStop'],
  ['Slack ping', 'slack', 'slackStop'],
] as const) {
  it(`registers ${label} stop as a server cleanup task once it has initialized`, async function () {
    const boot = createServicesHarness();
    const registerCleanupTask = sinon.stub();

    await boot.initServices({ registerCleanupTask });

    const registrations = registerCleanupTask.getCalls().filter((call) => call.args[1] === label);
    assert.equal(registrations.length, 1);
    assert.ok(boot[init].firstCall.calledBefore(registrations[0]));
    sinon.assert.notCalled(boot[stop]);

    await registrations[0].args[0]();
    sinon.assert.calledOnceWithExactly(boot[stop]);
  });

  it(`does not stop ${label} when boot has no server to register with`, async function () {
    const boot = createServicesHarness();

    await boot.initServices();

    sinon.assert.calledOnce(boot[init]);
    sinon.assert.notCalled(boot[stop]);
  });
}

it('constructs gifts over the tiers root before tiers initialization starts', async function () {
  const boot = createServicesHarness();

  await boot.initServices();

  sinon.assert.calledOnce(boot.tiers);
  sinon.assert.callOrder(boot.gifts, boot.tiers);
});

it('waits for link tracking before initializing member welcome emails, then initializes it before jobs', async function () {
  const boot = createServicesHarness();
  const ready = Promise.withResolvers<void>();
  boot.linkTracking.returns(ready.promise);
  const startup = boot.initServices();

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.linkTracking);
    sinon.assert.notCalled(boot.memberWelcomeEmails);
    sinon.assert.notCalled(boot.register);
  } finally {
    ready.resolve();
    await startup;
  }

  // It takes the sender policy from the site dependencies boot hands it.
  sinon.assert.calledOnceWithExactly(boot.memberWelcomeEmails, sinon.match.same(boot.site));
  sinon.assert.callOrder(
    boot.linkTracking,
    boot.memberWelcomeEmails,
    boot.register,
    boot.automations,
  );
});

for (const dependency of [
  'mentions',
  'media',
  'email',
  'donations',
  'memberWelcomeEmails',
  'tiers',
  'webhooks',
  'staff',
  'indexnow',
  'slack',
] as const) {
  it(`waits for ${dependency} initialization to finish before registering or starting jobs`, async function () {
    const boot = createServicesHarness();
    const ready = Promise.withResolvers<void>();
    boot[dependency].returns(ready.promise);
    const startup = boot.initServices();

    try {
      await setImmediate();
      sinon.assert.calledOnce(boot[dependency]);
      sinon.assert.notCalled(boot.register);
      sinon.assert.notCalled(boot.start);
      sinon.assert.notCalled(boot.automations);
      sinon.assert.notCalled(boot.reschedule);
    } finally {
      ready.resolve();
      await startup;
    }

    sinon.assert.calledOnce(boot.register);
    sinon.assert.calledOnce(boot.start);
    sinon.assert.calledOnce(boot.automations);
    sinon.assert.calledOnce(boot.reschedule);
  });

  it(`propagates the same ${dependency} initialization error without starting dependent work`, async function () {
    const boot = createServicesHarness();
    const failure = new Error(`${dependency} initialization failed`);
    boot[dependency].rejects(failure);

    await assert.rejects(boot.initServices(), (error) => error === failure);

    sinon.assert.notCalled(boot.register);
    sinon.assert.notCalled(boot.start);
    sinon.assert.notCalled(boot.automations);
    sinon.assert.notCalled(boot.reschedule);
  });
}

it('waits for oEmbed initialization to finish before initializing mentions and recommendations', async function () {
  // Mentions and Recommendations read the ready oEmbed instance while they initialize.
  const boot = createServicesHarness();
  const ready = Promise.withResolvers<void>();
  boot.oembed.returns(ready.promise);
  const startup = boot.initServices();

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.oembed);
    sinon.assert.notCalled(boot.mentions);
    sinon.assert.notCalled(boot.recommendations);
  } finally {
    ready.resolve();
    await startup;
  }

  sinon.assert.callOrder(boot.oembed, boot.mentions, boot.recommendations);
});

it('waits for mentions initialization to finish before initializing recommendations', async function () {
  // Recommendations reads the ready Mentions instance while it initializes.
  const boot = createServicesHarness();
  const ready = Promise.withResolvers<void>();
  boot.mentions.returns(ready.promise);
  const startup = boot.initServices();

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.mentions);
    sinon.assert.notCalled(boot.recommendations);
  } finally {
    ready.resolve();
    await startup;
  }

  sinon.assert.calledOnce(boot.recommendations);
});

it('waits for jobs startup to finish before automations init and post rescheduling', async function () {
  const boot = createServicesHarness();
  const ready = Promise.withResolvers<void>();
  boot.start.returns(ready.promise);
  const startup = boot.initServices();

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.register);
    sinon.assert.calledOnce(boot.start);
    sinon.assert.notCalled(boot.automations);
    sinon.assert.notCalled(boot.reschedule);
  } finally {
    ready.resolve();
    await startup;
  }

  sinon.assert.calledOnce(boot.automations);
  sinon.assert.calledOnce(boot.reschedule);
});

it('propagates the same jobs startup error without automations init or post rescheduling', async function () {
  const boot = createServicesHarness();
  const failure = new Error('jobs startup failed');
  boot.start.rejects(failure);

  await assert.rejects(boot.initServices(), (error) => error === failure);

  sinon.assert.calledOnce(boot.register);
  sinon.assert.notCalled(boot.automations);
  sinon.assert.notCalled(boot.reschedule);
});

it('propagates a synchronous automations init error without post rescheduling', async function () {
  const boot = createServicesHarness();
  const failure = new Error('automations init failed');
  boot.automations.throws(failure);

  await assert.rejects(boot.initServices(), (error) => error === failure);

  sinon.assert.calledOnce(boot.start);
  sinon.assert.calledOnce(boot.automations);
  sinon.assert.notCalled(boot.reschedule);
});
