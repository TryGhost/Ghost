import assert from 'node:assert/strict';
import sinon from 'sinon';
import type { EmailBouncedEvent as EmailBouncedEventType } from '../../../../../core/server/services/email-service/events/email-bounced-event';

const SERVICE_DIR = require.resolve('../../../../../core/server/services/email-suppression-list');
// Resolve shared libraries from the service so the stubs replace the instances it uses.
const DomainEvents = require(require.resolve('@tryghost/domain-events', { paths: [SERVICE_DIR] }));
const logging = require(require.resolve('@tryghost/logging', { paths: [SERVICE_DIR] }));
const models = require('../../../../../core/server/models');
const {
  ResendEmailSuppressionList,
} = require('../../../../../core/server/services/email-suppression-list/resend-email-suppression-list');
const MailgunEmailSuppressionList = require('../../../../../core/server/services/email-suppression-list/mailgun-email-suppression-list');
const {
  EmailBouncedEvent,
} = require('../../../../../core/server/services/email-service/events/email-bounced-event');
const {
  SpamComplaintEvent,
} = require('../../../../../core/server/services/email-service/events/spam-complaint-event');
const {
  EmailSuppressedEvent,
} = require('../../../../../core/server/services/email-suppression-list/email-suppression-list');

type Handler = (event: unknown) => Promise<void>;

function createSuppressionModel() {
  return {
    findOne: sinon.stub().resolves(null),
    findAll: sinon.stub().resolves({ models: [] }),
    add: sinon.stub().resolves(),
    destroy: sinon.stub().resolves(),
  };
}

describe('ResendEmailSuppressionList', function () {
  let sandbox: sinon.SinonSandbox;
  let Suppression: ReturnType<typeof createSuppressionModel>;
  let list: InstanceType<typeof ResendEmailSuppressionList>;

  beforeEach(function () {
    sandbox = sinon.createSandbox();
    sandbox.stub(logging, 'error');
    sandbox.stub(logging, 'info');
    Suppression = createSuppressionModel();
    list = new ResendEmailSuppressionList({ Suppression });
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('is a suppression list with no provider API to call', async function () {
    assert.ok(list instanceof MailgunEmailSuppressionList);
    assert.equal(await list.removeEmail('a@example.com'), true);
    sinon.assert.calledOnceWithExactly(Suppression.destroy, {
      destroyBy: { email: 'a@example.com' },
    });
    assert.equal(await list.removeUnsubscribe('a@example.com'), undefined);
    assert.equal(await list.removeComplaint('a@example.com'), undefined);
  });

  describe('init', function () {
    let subscribe: sinon.SinonStub;
    let dispatch: sinon.SinonStub;
    let sharedSuppression: ReturnType<typeof createSuppressionModel>;

    function handlerFor(Event: unknown): Handler {
      return subscribe.getCalls().find((call) => call.args[0] === Event)!.args[1];
    }

    function bounce(
      error: unknown,
      provider: EmailBouncedEventType['provider'] | 'polled' = 'resend',
    ) {
      return EmailBouncedEvent.create({
        provider: provider === 'polled' ? undefined : provider,
        email: 'a@example.com',
        memberId: 'member-id',
        emailId: 'email-id',
        emailRecipientId: 'recipient-id',
        error: error as EmailBouncedEventType['error'],
        timestamp: new Date('2020-01-01T00:00:00Z'),
      });
    }

    beforeEach(async function () {
      subscribe = sandbox.stub(DomainEvents, 'subscribe');
      dispatch = sandbox.stub(DomainEvents, 'dispatch');
      sharedSuppression = Object.assign(function SharedSuppression() {}, createSuppressionModel());
      sandbox.replace(models, 'Suppression', sharedSuppression);
      await list.init();
    });

    it('keeps the Mailgun policy for failures Mailgun reported', async function () {
      const handle = handlerFor(EmailBouncedEvent);
      // Delayed failure of a newsletter sent through Mailgun: no provider on the event
      const mailgunBounce = (code: number) =>
        bounce({ code, enhancedCode: '5.7.1', message: 'rejected' }, 'polled');

      await handle(mailgunBounce(550));
      sinon.assert.notCalled(sharedSuppression.add);

      await handle(mailgunBounce(605));
      sinon.assert.calledOnce(sharedSuppression.add);
    });

    it('suppresses an address after one permanent bounce', async function () {
      await handlerFor(EmailBouncedEvent)(
        bounce({ code: 550, message: 'Permanent (General): 550 5.1.1 unknown user' }),
      );

      sinon.assert.calledOnceWithExactly(sharedSuppression.add, {
        email: 'a@example.com',
        email_id: 'email-id',
        reason: 'bounce',
        created_at: new Date('2020-01-01T00:00:00Z'),
      });
      sinon.assert.calledOnce(dispatch);
      const suppressed = dispatch.firstCall.args[0];
      assert.ok(suppressed instanceof EmailSuppressedEvent);
      assert.equal(suppressed.data.reason, 'bounce');
    });

    it('ignores a bounce without an integer code, like the Mailgun list', async function () {
      await handlerFor(EmailBouncedEvent)(bounce({ code: '550', message: 'bounced' }));

      sinon.assert.notCalled(sharedSuppression.add);
      sinon.assert.notCalled(dispatch);
    });

    it('suppresses a spam complaint', async function () {
      await handlerFor(SpamComplaintEvent)(
        SpamComplaintEvent.create({
          email: 'a@example.com',
          memberId: 'member-id',
          emailId: 'email-id',
          timestamp: new Date('2020-01-01T00:00:00Z'),
        }),
      );

      sinon.assert.calledOnce(sharedSuppression.add);
      assert.equal(sharedSuppression.add.firstCall.args[0].reason, 'spam');
    });
  });
});
