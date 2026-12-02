const assert = require('node:assert/strict');
const EmailEventProcessor = require('../../../../../core/server/services/email-analytics/email-event-processor');
const {
  EmailDeliveredEvent,
} = require('../../../../../core/server/services/email-service/events/email-delivered-event');
const {
  EmailOpenedEvent,
} = require('../../../../../core/server/services/email-service/events/email-opened-event');
const {
  EmailBouncedEvent,
} = require('../../../../../core/server/services/email-service/events/email-bounced-event');
const {
  EmailTemporaryBouncedEvent,
} = require('../../../../../core/server/services/email-service/events/email-temporary-bounced-event');
const {
  EmailUnsubscribedEvent,
} = require('../../../../../core/server/services/email-service/events/email-unsubscribed-event');
const {
  SpamComplaintEvent,
} = require('../../../../../core/server/services/email-service/events/spam-complaint-event');
const { createDb, createPrometheusClient } = require('../email-service/utils');
const { createLoggingFake } = require('../../../../utils/logging-utils');

const emailEvents = {
  EmailDeliveredEvent,
  EmailOpenedEvent,
  EmailBouncedEvent,
  EmailTemporaryBouncedEvent,
  EmailUnsubscribedEvent,
  SpamComplaintEvent,
};
const sinon = require('sinon');

describe('Email Event Processor', function () {
  let eventProcessor;
  let eventStorage;
  let db;
  let domainEvents;
  let prometheusClient;
  let logging;
  beforeEach(function () {
    logging = createLoggingFake();
    db = createDb({
      first: {
        emailId: 'fetched-email-id',
        member_id: 'member-id',
        id: 'email-recipient-id',
      },
    });
    prometheusClient = createPrometheusClient();
    domainEvents = {
      dispatch: sinon.stub(),
    };

    eventStorage = {
      handleDelivered: sinon.stub().resolves(1),
      handleOpened: sinon.stub().resolves(1),
      handlePermanentFailed: sinon.stub().resolves(1),
      handleTemporaryFailed: sinon.stub(),
      handleComplained: sinon.stub(),
      handleUnsubscribed: sinon.stub(),
    };

    eventProcessor = new EmailEventProcessor({
      db,
      domainEvents,
      emailEvents,
      eventStorage,
      logging,
      prometheusClient,
    });
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('getEmailId', function () {
    it('Fetches from database', async function () {
      const emailId = await eventProcessor.getEmailId('provider-id');
      assert.equal(emailId, 'fetched-email-id');
    });
    it('Returns from memory', async function () {
      await eventProcessor.getEmailId('provider-id');

      sinon.stub(db, 'first').rejects('Should not be called');
      const emailId = await eventProcessor.getEmailId('provider-id');
      assert.equal(emailId, 'fetched-email-id');
    });
  });

  describe('getRecipient', function () {
    it('Returns undefined if both providerId and emailId are missing', async function () {
      const recipient = await eventProcessor.getRecipient({});
      assert.equal(recipient, undefined);
    });

    it('Uses emailId to query recipient', async function () {
      const recipient = await eventProcessor.getRecipient({
        emailId: 'my-id',
        email: 'example@example.com',
      });
      assert.deepEqual(recipient, {
        emailRecipientId: 'email-recipient-id',
        memberId: 'member-id',
        emailId: 'my-id',
      });
    });

    it('Uses providerId to query recipient', async function () {
      const recipient = await eventProcessor.getRecipient({
        providerId: 'provider-id',
        email: 'example@example.com',
      });
      assert.deepEqual(recipient, {
        emailRecipientId: 'email-recipient-id',
        memberId: 'member-id',
        emailId: 'fetched-email-id',
      });
    });

    it('Returns undefined if no email found for provider', async function () {
      sinon.stub(db, 'first').resolves(null);
      const recipient = await eventProcessor.getRecipient({
        providerId: 'provider-id',
        email: 'example@example.com',
      });
      assert.equal(recipient, undefined);
    });

    it('Returns undefined if no recipient found for email', async function () {
      sinon.stub(db, 'first').resolves(null);
      const recipient = await eventProcessor.getRecipient({
        emailId: 'email-id',
        email: 'example@example.com',
      });
      assert.equal(recipient, undefined);
    });
  });

  describe('handle events', function () {
    it('handleDelivered', async function () {
      const recipient = await eventProcessor.handleDelivered(
        { emailId: 'email-id', email: 'example@example.com' },
        new Date(),
      );
      assert.deepEqual(recipient, {
        emailRecipientId: 'email-recipient-id',
        memberId: 'member-id',
        emailId: 'email-id',
        storedCount: 1,
      });
      sinon.assert.calledOnce(eventStorage.handleDelivered);
      const event = eventStorage.handleDelivered.firstCall.args[0];
      assert.equal(event.email, 'example@example.com');
      assert.equal(event.constructor.name, 'EmailDeliveredEvent');
    });

    it('handleOpened', async function () {
      const recipient = await eventProcessor.handleOpened(
        { emailId: 'email-id', email: 'example@example.com' },
        new Date(),
      );
      assert.deepEqual(recipient, {
        emailRecipientId: 'email-recipient-id',
        memberId: 'member-id',
        emailId: 'email-id',
        storedCount: 1,
      });
      sinon.assert.calledOnce(eventStorage.handleOpened);
      const event = eventStorage.handleOpened.firstCall.args[0];
      assert.equal(event.email, 'example@example.com');
      assert.equal(event.constructor.name, 'EmailOpenedEvent');
    });

    it('handleTemporaryFailed', async function () {
      const recipient = await eventProcessor.handleTemporaryFailed(
        { emailId: 'email-id', email: 'example@example.com' },
        new Date(),
      );
      assert.deepEqual(recipient, {
        emailRecipientId: 'email-recipient-id',
        memberId: 'member-id',
        emailId: 'email-id',
      });
      sinon.assert.calledOnce(eventStorage.handleTemporaryFailed);
      const event = eventStorage.handleTemporaryFailed.firstCall.args[0];
      assert.equal(event.email, 'example@example.com');
      assert.equal(event.constructor.name, 'EmailTemporaryBouncedEvent');
    });

    it('handlePermanentFailed', async function () {
      const recipient = await eventProcessor.handlePermanentFailed(
        { emailId: 'email-id', email: 'example@example.com' },
        new Date(),
      );
      assert.deepEqual(recipient, {
        emailRecipientId: 'email-recipient-id',
        memberId: 'member-id',
        emailId: 'email-id',
        storedCount: 1,
      });
      sinon.assert.calledOnce(eventStorage.handlePermanentFailed);
      const event = eventStorage.handlePermanentFailed.firstCall.args[0];
      assert.equal(event.email, 'example@example.com');
      assert.equal(event.constructor.name, 'EmailBouncedEvent');
    });

    it('handleUnsubscribed', async function () {
      const recipient = await eventProcessor.handleUnsubscribed(
        { emailId: 'email-id', email: 'example@example.com' },
        new Date(),
      );
      assert.deepEqual(recipient, {
        emailRecipientId: 'email-recipient-id',
        memberId: 'member-id',
        emailId: 'email-id',
      });
      sinon.assert.calledOnce(eventStorage.handleUnsubscribed);
      const event = eventStorage.handleUnsubscribed.firstCall.args[0];
      assert.equal(event.email, 'example@example.com');
      assert.equal(event.constructor.name, 'EmailUnsubscribedEvent');
    });

    it('handleComplained', async function () {
      const recipient = await eventProcessor.handleComplained(
        { emailId: 'email-id', email: 'example@example.com' },
        new Date(),
      );
      assert.deepEqual(recipient, {
        emailRecipientId: 'email-recipient-id',
        memberId: 'member-id',
        emailId: 'email-id',
      });
      sinon.assert.calledOnce(eventStorage.handleComplained);
      const event = eventStorage.handleComplained.firstCall.args[0];
      assert.equal(event.email, 'example@example.com');
      assert.equal(event.constructor.name, 'SpamComplaintEvent');
    });
  });

  describe('recordEventProcessed', function () {
    it('records the event processed metric', function () {
      const incStub = sinon.stub();
      prometheusClient = createPrometheusClient({ incStub });
      eventProcessor = new EmailEventProcessor({
        db,
        domainEvents,
        emailEvents,
        eventStorage,
        logging,
        prometheusClient,
      });
      eventProcessor.recordEventProcessed('delivered');
      sinon.assert.calledOnce(incStub);
    });

    it('does not throw if recording the event metric fails', function () {
      const error = new Error('metric failed');
      prometheusClient = createPrometheusClient({ incStub: sinon.stub().throws(error) });
      eventProcessor = new EmailEventProcessor({
        db,
        domainEvents,
        emailEvents,
        eventStorage,
        logging,
        prometheusClient,
      });
      assert.doesNotThrow(() => eventProcessor.recordEventProcessed('delivered'));
      sinon.assert.calledOnceWithExactly(
        logging.error,
        'Error recording email analytics event processed',
        error,
      );
    });
  });
});
