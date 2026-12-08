import assert from 'node:assert/strict';
import sinon from 'sinon';
import ObjectID from 'bson-objectid';

const DomainEvents = require('@tryghost/domain-events');

const models = require('../../../../../core/server/models');
const linkRedirection = require('../../../../../core/server/services/link-redirection').default;
const linkTracking = require('../../../../../core/server/services/link-tracking');
const { EventBus } = require('#foundation/events') as typeof import('#foundation/events');
const { afterCommit } = require('../../../../../core/server/lib/after-commit');
const {
  MemberLinkClickEvent,
} = require('../../../../../core/shared/events/member-link-click-event');
const LinkClickTrackingService = require('../../../../../core/server/services/link-tracking/link-click-tracking-service');
const RedirectEvent = require('../../../../../core/server/services/link-redirection/redirect-event');

describe('LinkTrackingServiceWrapper', function () {
  afterEach(function () {
    sinon.restore();
  });

  function createSite() {
    const eventBus = new EventBus({
      logger: { error: sinon.stub(), warn: sinon.stub() },
      afterCommit,
      testHelpers: true,
    });
    eventBus.forTests().setThrowOnValidationError(true);
    return { eventBus };
  }

  function stubLinkRedirection() {
    sinon.stub(linkRedirection, 'service').get(() => ({}));
    sinon.stub(linkRedirection.extras, 'linkRedirectRepository').returns({});
  }

  it('waits for the same initialization when called concurrently', async function () {
    stubLinkRedirection();

    let finishInitialization!: () => void;
    const initialization = new Promise<void>((resolve) => {
      finishInitialization = resolve;
    });
    const originalInit = LinkClickTrackingService.prototype.init;
    const subscribe = sinon.stub(DomainEvents, 'subscribe');
    const init = sinon.stub(LinkClickTrackingService.prototype, 'init').callsFake(function (
      this: InstanceType<typeof LinkClickTrackingService>,
      ...args: Parameters<typeof originalInit>
    ) {
      originalInit.apply(this, args);
      return initialization;
    });
    const wrapper = new linkTracking.LinkTrackingServiceWrapper();

    const site = createSite();
    const firstInit = wrapper.init(site);
    const secondInit = wrapper.init(site);
    let secondInitFinished = false;
    secondInit.then(() => {
      secondInitFinished = true;
    });

    sinon.assert.calledOnce(init);
    sinon.assert.calledOnce(subscribe);
    assert.equal(wrapper.service, undefined);
    await Promise.resolve();
    assert.equal(secondInitFinished, false);

    finishInitialization();
    await Promise.all([firstInit, secondInit]);

    assert.ok(wrapper.service);
  });

  it('allows initialization to be retried after a failure', async function () {
    stubLinkRedirection();

    const init = sinon.stub(LinkClickTrackingService.prototype, 'init');
    init.onFirstCall().rejects(new Error('Initialization failed'));
    init.onSecondCall().resolves();
    const wrapper = new linkTracking.LinkTrackingServiceWrapper();

    await assert.rejects(wrapper.init(createSite()), /Initialization failed/);
    await wrapper.init(createSite());

    sinon.assert.calledTwice(init);
    assert.ok(wrapper.service);
  });

  it('wires automation click persistence and analytics to the same transaction', async function () {
    stubLinkRedirection();

    const subscribe = sinon.stub(DomainEvents, 'subscribe');
    const member = {
      id: 'member-id',
      get: sinon.stub().returns(null),
    };
    sinon.stub(models.Member, 'findOne').resolves(member);
    sinon.stub(models.MemberClickEvent, 'add').resolves({ id: ObjectID().toHexString() });
    const trackEmailClicked = sinon.stub().resolves();

    const executionPromise = Promise.resolve();
    const transacting = { executionPromise };
    const transaction = sinon
      .stub(models.Base, 'transaction')
      .callsFake(async (...args: unknown[]) => {
        const callback = args[0] as (trx: typeof transacting) => Promise<unknown>;
        return await callback(transacting);
      });

    const wrapper = new linkTracking.LinkTrackingServiceWrapper({
      automationsApi: { trackEmailClicked },
    });
    const site = createSite();
    const clicks: unknown[] = [];
    site.eventBus.forTests().subscribe(MemberLinkClickEvent, (payload) => {
      clicks.push(payload);
    });
    await wrapper.init(site);

    const subscriber = subscribe.firstCall.args[1];
    const clickedAt = new Date('2026-07-29T12:34:56.000Z');
    const linkId = ObjectID();
    await subscriber(
      RedirectEvent.create(
        {
          url: new URL('https://example.com/destination?m=memberUuid&step=run-step-id'),
          link: {
            link_id: linkId,
            automationActionRevisionId: 'revision-id',
          },
        },
        clickedAt,
      ),
    );

    sinon.assert.calledOnce(transaction);
    sinon.assert.calledOnceWithExactly(
      models.MemberClickEvent.add,
      {
        redirect_id: linkId.toHexString(),
        member_id: 'member-id',
      },
      { transacting },
    );
    sinon.assert.calledOnceWithExactly(
      trackEmailClicked,
      {
        automationActionRevisionId: 'revision-id',
        automationRunStepId: 'run-step-id',
        memberId: 'member-id',
        clickedAt,
      },
      { transacting },
    );
    // The click reaches subscribers once the transaction it was saved in commits.
    await site.eventBus.forTests().allSettled();
    assert.deepEqual(clicks, [
      {
        memberId: 'member-id',
        memberLastSeenAt: null,
        linkId: linkId.toHexString(),
        timestamp: clickedAt,
      },
    ]);
  });
});
