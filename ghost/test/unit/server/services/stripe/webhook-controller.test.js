const sinon = require('sinon');
const {
  WebhookController,
} = require('../../../../../core/server/services/stripe/webhook-controller');
const { createTracer } = require('../../../../../core/server/lib/tracing/create-tracer');
const { createMeter } = require('../../../../../core/server/lib/tracing/create-meter');
const { stripeTracking } = require('../../../../../core/server/services/stripe/tracking');

const shipNothing = { transport: { metric: async () => null }, logging: { error() {} } };
const tracking = stripeTracking({
  tracer: createTracer(shipNothing),
  meter: createMeter(shipNothing),
});

// What the end-to-end tests in `stripe-webhook-outcomes.test.ts` can't send: a request whose body
// Ghost's body parser left empty.
describe('WebhookController', function () {
  let controller;
  let deps;
  let req;
  let res;

  beforeEach(function () {
    deps = {
      apiVersion: '2020-08-27',
      siteUuid: () => '9b6c2f7e-2f0e-4c55-9d0a-1f4e3b7c6a11',
      commands: {
        subscription_checkout: sinon.stub(),
        card_update_checkout: sinon.stub(),
        gift_checkout: sinon.stub(),
        donation_checkout: sinon.stub(),
        subscription: sinon.stub(),
        invoice: sinon.stub(),
        refund: sinon.stub().resolves({ result: 'handled' }),
      },
      webhookManager: { parseWebhook: sinon.stub() },
      tracking,
      sentry: { captureException: sinon.stub() },
    };

    controller = new WebhookController(deps);

    req = {
      body: {},
      headers: {
        'stripe-signature': 'valid-signature',
      },
    };

    res = {
      writeHead: sinon.stub(),
      end: sinon.stub(),
    };
  });

  afterEach(function () {
    sinon.restore();
  });

  it.each([
    ['body', () => delete req.body],
    ['signature header', () => delete req.headers['stripe-signature']],
  ])('responds with 400 without checking a request that has no %s', async function (_name, remove) {
    remove();

    await controller.handle(req, res);

    sinon.assert.calledOnceWithExactly(res.writeHead, 400);
    sinon.assert.notCalled(deps.webhookManager.parseWebhook);
  });
});
