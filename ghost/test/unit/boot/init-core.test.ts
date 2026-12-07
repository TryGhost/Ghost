import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import sinon from 'sinon';
import { loadBootFunction } from './harness';

function createCoreHarness({ isBetterAuth = false } = {}) {
  const settings = {
    init: sinon.stub().resolves(),
    syncEmailSettings: sinon.stub().resolves(),
  };
  const signingKeys = { init: sinon.stub().resolves() };
  const i18n = { init: sinon.stub().resolves() };
  const giftLinks = { init: sinon.stub().resolves() };
  const betterAuthInstance = { name: 'Better Auth instance' };
  const startBetterAuth = sinon.stub().resolves(betterAuthInstance);
  const registerBetterAuth = sinon.stub();
  const integrations = { init: sinon.stub().resolves() };
  const stripeCheckoutConfig = { init: sinon.stub().resolves() };
  const exportRequests = { init: sinon.stub().resolves() };
  const eventBus = { emit: sinon.stub(), register: sinon.stub() };
  const site: Record<string, unknown> = {
    logging: { name: 'boot logger' },
    adapterManager: { init() {} },
    eventBus,
  };
  const limits = { name: 'limit service' };
  const mail = { senderPolicy: { name: 'sender policy' } };
  const startShared = sinon.stub().resolves({ limits, mail });
  const registerLimits = sinon.stub();
  const registerMail = sinon.stub();
  const invites = { init: sinon.stub().resolves() };
  const registerInInitCore = sinon.stub();
  class MockActionLog {}
  const recordSegmentHistory = sinon.stub();
  const recordSegmentChanges = sinon.stub().returns(recordSegmentHistory);
  const applyImageUploadConfig = sinon.stub();
  const uploads = {};
  const initCore = loadBootFunction('initCore', {
    './server/lib/image/image-upload-config': { applyImageUploadConfig },
    './shared/url-utils': {},
    './composition': { registerLimits, registerMail, registerBetterAuth },
    './server/services/settings/settings-service': settings,
    './server/services/signing-keys': { default: signingKeys },
    './server/services/internal-keys': { default: { init() {} } },
    './server/lib/common/events': {},
    './shared/i18n': i18n,
    './server/auth': { isBetterAuth },
    './server/services/gift-links': { default: giftLinks },
    './server/services/members-metafields': { init() {} },
    './server/services/app-installations': { default: { init() {} } },
    './server/services/export-requests': { default: exportRequests },
    './server/services/invites': { default: invites },
    './server/services/integrations': { default: integrations },
    './server/services/stripe-checkout-config': { default: stripeCheckoutConfig },
    './register-event-subscribers': { registerInInitCore },
    './server/lib/action-log/action-log': { ActionLog: MockActionLog },
    './server/lib/action-log/segments': { recordSegmentChanges },
  });
  return {
    init: (): Promise<void> =>
      initCore({
        config: { get: (key: string) => (key === 'uploads' ? uploads : {}) },
        site,
        startShared,
        startBetterAuth,
      }),
    applyImageUploadConfig,
    uploads,
    settings,
    signingKeys,
    i18n,
    startBetterAuth,
    registerBetterAuth,
    betterAuthInstance,
    giftLinks,
    integrations,
    stripeCheckoutConfig,
    exportRequests,
    site,
    limits,
    mail,
    startShared,
    registerLimits,
    registerMail,
    invites,
    registerInInitCore,
    recordSegmentHistory,
    eventBus,
  };
}

for (const stage of ['init', 'syncEmailSettings'] as const) {
  it(`waits for settings.${stage} before initializing signing keys`, async function () {
    const boot = createCoreHarness();
    const ready = Promise.withResolvers<void>();
    boot.settings[stage].returns(ready.promise);
    const startup = boot.init();

    try {
      await setImmediate();
      sinon.assert.calledOnce(boot.settings[stage]);
      sinon.assert.notCalled(boot.signingKeys.init);
    } finally {
      ready.resolve();
      await Promise.allSettled([startup]);
    }
    await startup;

    sinon.assert.calledOnce(boot.signingKeys.init);
    sinon.assert.callOrder(
      boot.settings.init,
      boot.settings.syncEmailSettings,
      boot.signingKeys.init,
    );
  });
}

it('waits for signing-key initialization before continuing or resolving initCore', async function () {
  const boot = createCoreHarness();
  const ready = Promise.withResolvers<void>();
  boot.signingKeys.init.returns(ready.promise);
  let completed = false;
  const startup = boot.init().then(() => {
    completed = true;
  });

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.signingKeys.init);
    sinon.assert.notCalled(boot.i18n.init);
    assert.equal(completed, false);
  } finally {
    ready.resolve();
    await Promise.allSettled([startup]);
  }
  await startup;

  sinon.assert.calledOnce(boot.i18n.init);
  assert.equal(completed, true);
});

it('propagates the original signing-key initialization error without continuing initCore', async function () {
  const boot = createCoreHarness();
  const failure = new Error('signing-key initialization failed');
  boot.signingKeys.init.rejects(failure);

  await assert.rejects(boot.init(), (error) => error === failure);

  sinon.assert.calledOnce(boot.signingKeys.init);
  sinon.assert.notCalled(boot.i18n.init);
});

it('neither starts nor registers Better Auth under the legacy engine', async function () {
  const boot = createCoreHarness();

  await boot.init();

  sinon.assert.notCalled(boot.startBetterAuth);
  sinon.assert.notCalled(boot.registerBetterAuth);
});

it('waits for Better Auth to start under its engine, after settings and before continuing', async function () {
  const boot = createCoreHarness({ isBetterAuth: true });
  const ready = Promise.withResolvers<{ name: string }>();
  boot.startBetterAuth.returns(ready.promise);
  let completed = false;
  const startup = boot.init().then(() => {
    completed = true;
  });

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.startBetterAuth);
    sinon.assert.callOrder(boot.settings.init, boot.i18n.init, boot.startBetterAuth);
    sinon.assert.notCalled(boot.registerBetterAuth);
    sinon.assert.notCalled(boot.giftLinks.init);
    assert.equal(completed, false);
  } finally {
    ready.resolve(boot.betterAuthInstance);
    await Promise.allSettled([startup]);
  }
  await startup;

  sinon.assert.calledOnceWithExactly(boot.registerBetterAuth, boot.betterAuthInstance);
  sinon.assert.callOrder(boot.registerBetterAuth, boot.giftLinks.init);
  assert.equal(completed, true);
});

it('fails initCore with the error Better Auth failed to start with', async function () {
  const boot = createCoreHarness({ isBetterAuth: true });
  const failure = new Error('Better Auth setup failed');
  boot.startBetterAuth.rejects(failure);

  await assert.rejects(boot.init(), (error) => error === failure);

  sinon.assert.notCalled(boot.registerBetterAuth);
  sinon.assert.notCalled(boot.giftLinks.init);
});

it('waits for i18n initialization before continuing or resolving initCore', async function () {
  const boot = createCoreHarness();
  const ready = Promise.withResolvers<void>();
  boot.i18n.init.returns(ready.promise);
  let completed = false;
  const startup = boot.init().then(() => {
    completed = true;
  });

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.i18n.init);
    sinon.assert.notCalled(boot.giftLinks.init);
    assert.equal(completed, false);
  } finally {
    ready.resolve();
    await Promise.allSettled([startup]);
  }
  await startup;

  sinon.assert.calledOnce(boot.giftLinks.init);
  assert.equal(completed, true);
});

it('propagates the original i18n initialization error without continuing initCore', async function () {
  const boot = createCoreHarness();
  const failure = new Error('i18n initialization failed');
  boot.i18n.init.rejects(failure);

  await assert.rejects(boot.init(), (error) => error === failure);

  sinon.assert.calledOnce(boot.i18n.init);
  sinon.assert.notCalled(boot.giftLinks.init);
});

it('waits for Integrations initialization before continuing or resolving initCore', async function () {
  const boot = createCoreHarness();
  const ready = Promise.withResolvers<void>();
  boot.integrations.init.returns(ready.promise);
  let completed = false;
  const startup = boot.init().then(() => {
    completed = true;
  });

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.integrations.init);
    sinon.assert.notCalled(boot.stripeCheckoutConfig.init);
    assert.equal(completed, false);
  } finally {
    ready.resolve();
    await Promise.allSettled([startup]);
  }
  await startup;

  sinon.assert.calledOnce(boot.stripeCheckoutConfig.init);
  assert.equal(completed, true);
});

it('propagates the original Integrations initialization error without continuing initCore', async function () {
  const boot = createCoreHarness();
  const failure = new Error('Integrations initialization failed');
  boot.integrations.init.rejects(failure);

  await assert.rejects(boot.init(), (error) => error === failure);

  sinon.assert.calledOnce(boot.integrations.init);
  sinon.assert.notCalled(boot.stripeCheckoutConfig.init);
});

it('applies the uploads config to image handling before anything initializes', async function () {
  const boot = createCoreHarness();
  await boot.init();

  sinon.assert.calledOnceWithExactly(boot.applyImageUploadConfig, sinon.match.same(boot.uploads));
  sinon.assert.callOrder(boot.applyImageUploadConfig, boot.settings.init);
});

it('hands the export requests service the site dependencies boot built', async function () {
  const boot = createCoreHarness();
  await boot.init();

  sinon.assert.calledOnceWithExactly(boot.exportRequests.init, sinon.match.same(boot.site));
});

it('starts the shared modules before settings and hands limits and mail to Core', async function () {
  const boot = createCoreHarness();
  await boot.init();

  sinon.assert.calledOnceWithExactly(boot.startShared);
  sinon.assert.callOrder(boot.startShared, boot.registerLimits, boot.settings.init);
  sinon.assert.callOrder(boot.startShared, boot.registerMail, boot.settings.init);
  // The bridge and the site dependencies hold the one limit service and mail interface.
  sinon.assert.calledOnceWithExactly(boot.registerLimits, sinon.match.same(boot.limits));
  assert.equal(boot.site.limits, boot.limits);
  sinon.assert.calledOnceWithExactly(boot.registerMail, sinon.match.same(boot.mail));
  assert.equal(boot.site.mail, boot.mail);
  sinon.assert.calledOnceWithExactly(boot.invites.init, sinon.match.same(boot.site));
});

it('registers core event subscribers after core services initialize', async function () {
  const boot = createCoreHarness();
  const stripeReady = Promise.withResolvers<void>();
  boot.stripeCheckoutConfig.init.returns(stripeReady.promise);
  const started = boot.init();

  try {
    await setImmediate();
    sinon.assert.calledOnce(boot.stripeCheckoutConfig.init);
    sinon.assert.notCalled(boot.registerInInitCore);
  } finally {
    stripeReady.resolve();
  }
  await started;

  sinon.assert.calledOnceWithExactly(boot.registerInInitCore, {
    eventBus: sinon.match.same(boot.eventBus),
    recordSegmentChanges: sinon.match.same(boot.recordSegmentHistory),
  });
});
