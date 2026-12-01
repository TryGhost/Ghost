import assert from 'node:assert/strict';
import sinon from 'sinon';

const logging = require('@tryghost/logging');
const settingsCache = require('../../../../../core/shared/settings-cache');
const events = require('../../../../../core/server/lib/common/events');
const models = require('../../../../../core/server/models');
const mail = require('../../../../../core/server/lib/mail');
const MailgunClient = require('../../../../../core/server/lib/mailgun/mailgun-client');
const lexicalLib = require('../../../../../core/server/lib/lexical');
const emailAddressService = require('../../../../../core/server/services/email-address');
const linkTracking = require('../../../../../core/server/services/link-tracking');
const constants = require('../../../../../core/server/services/member-welcome-emails/constants');
const ROOT_PATH = require.resolve('../../../../../core/server/services/member-welcome-emails');

type Root = (typeof import('../../../../../core/server/services/member-welcome-emails'))['default'];

type Attributes = Record<string, unknown>;

type FakeModel = {
  id: unknown;
  get: (key: string) => unknown;
  related: (key: string) => FakeModel | undefined;
  toJSON: () => Attributes;
};

function fakeModel(
  attrs: Attributes,
  related: Record<string, FakeModel | undefined> = {},
): FakeModel {
  return {
    id: attrs.id,
    get: (key) => attrs[key],
    related: (key) => related[key],
    toJSON: () => ({ ...attrs }),
  };
}

const lexical = (text: string) =>
  JSON.stringify({
    root: {
      children: [{ type: 'paragraph', children: [{ type: 'text', text }] }],
      direction: null,
      format: '',
      indent: 0,
      type: 'root',
      version: 1,
    },
  });

const member = {
  name: 'Jamie Larson',
  email: 'jamie@example.com',
  uuid: '00000000-0000-4000-8000-000000000001',
};

const designSettings = fakeModel({ id: 'design-id', sender_name: null, sender_reply_to: null });

function welcomeRow({ subject = 'Welcome to {site_title}', status = 'active' } = {}) {
  return fakeModel(
    { id: 'automation-id', status },
    {
      welcomeEmailAutomatedEmail: fakeModel(
        { id: 'email-id', lexical: lexical('Hello'), subject },
        { emailDesignSetting: designSettings },
      ),
    },
  );
}

function newsletter(sender: string) {
  return fakeModel({
    sender_name: `${sender} Sender`,
    sender_email: `${sender.toLowerCase()}@example.com`,
    sender_reply_to: `${sender.toLowerCase()}-reply@example.com`,
  });
}

const automationEmail = {
  email: { designSettingId: 'design-id', lexical: lexical('Hello'), subject: 'Automation' },
  member,
  trackOpens: true,
  trackClicks: false,
  automationActionRevisionId: 'revision-id',
  automationRunStepId: 'step-id',
};

// The root retains one instance for the process, so each test loads a fresh copy and boots it
// itself, always through a stubbed emitter so the shared bus never gets a listener from this file.
// The cached module is put back afterwards, so no ready instance outlives this file.
describe('MemberWelcomeEmailService', function () {
  const settings: Attributes = {};
  let sendTransactional: sinon.SinonStub;
  let cachedRoot: NodeJS.Module | undefined;
  let root: Root;

  beforeAll(function () {
    emailAddressService.init();
  });

  beforeEach(function () {
    cachedRoot = require.cache[ROOT_PATH];
    delete require.cache[ROOT_PATH];
    root = require(ROOT_PATH).default;

    Object.assign(settings, { title: 'Test Site', locale: 'en', accent_color: '#15212A' });
    sinon.stub(settingsCache, 'get').callsFake((key) => settings[key as string]);
    sinon.stub(logging, 'info');
    sinon.stub(logging, 'warn');
    sinon.stub(lexicalLib, 'render').resolves('<p>Hello</p>');
    sendTransactional = sinon.stub(mail.GhostMailer.prototype, 'send').resolves('Mail sent');
  });

  afterEach(function () {
    delete require.cache[ROOT_PATH];
    if (cachedRoot) {
      require.cache[ROOT_PATH] = cachedRoot;
    }
    sinon.restore();
    for (const key of Object.keys(settings)) {
      delete settings[key];
    }
  });

  async function initRoot() {
    const on = sinon.stub(events, 'on');
    sinon.define(linkTracking, 'service', { addAutomationTrackingToUrl: sinon.stub() });
    try {
      await root.init();
    } finally {
      on.restore();
    }
  }

  describe('legacy welcome and general automation sends', function () {
    let api: Record<string, (...args: unknown[]) => Promise<unknown>>;
    let findDesign: sinon.SinonStub;

    beforeEach(async function () {
      await initRoot();
      api = root.service;
      sinon.stub(models.Automation, 'findOne').resolves(welcomeRow());
      sinon.stub(models.Newsletter, 'getDefaultNewsletter').resolves(newsletter('First'));
      findDesign = sinon.stub(models.EmailDesignSetting, 'findOne').resolves(designSettings);
      await api.loadMemberWelcomeEmails();
      findDesign.resetHistory();
    });

    it('sends the legacy welcome email through the transactional mailer only', async function () {
      const sendBulk = sinon.stub(MailgunClient.prototype, 'send').resolves({ id: '<bulk-id>' });

      const result = await api.send({ member, memberStatus: 'free' });

      assert.equal(result, undefined);
      sinon.assert.notCalled(sendBulk);
      sinon.assert.calledOnce(sendTransactional);
      const message = sendTransactional.firstCall.args[0];
      assert.equal(message.to, member.email);
      assert.equal(message.subject, 'Welcome to Test Site');
      assert.equal(message.forceTextContent, true);
      assert.deepEqual(message.tags, [constants.MEMBER_WELCOME_EMAIL_TAG]);
      assert.equal(message.from, '"First Sender" <first@example.com>');
      assert.equal(message.replyTo, 'first-reply@example.com');
      assert.equal(message.headers, undefined);
    });

    it('sends general automation emails through the bulk mailer with a design lookup per send', async function () {
      const response = { id: '<bulk-id>' };
      const sendBulk = sinon.stub(MailgunClient.prototype, 'send').resolves(response);

      const result = await api.sendAutomationEmail(automationEmail);
      await api.sendAutomationEmail(automationEmail);

      assert.equal(result, response);
      sinon.assert.notCalled(sendTransactional);
      sinon.assert.calledTwice(sendBulk);
      sinon.assert.calledTwice(findDesign);
      sinon.assert.alwaysCalledWithExactly(findDesign, { id: 'design-id' });
      const [message, recipients, replacements] = sendBulk.firstCall.args;
      assert.equal(message.subject, 'Automation');
      assert.equal(message.from, '"First Sender" <first@example.com>');
      assert.equal(message.replyTo, 'first-reply@example.com');
      assert.deepEqual(message.tags, [constants.AUTOMATION_EMAIL_TAG]);
      assert.equal(message.track_opens, true);
      assert.equal(typeof message.plaintext, 'string');
      assert.deepEqual(recipients, { [member.email]: {} });
      assert.deepEqual(replacements, []);
    });

    it('resolves null without a fallback send when bulk mail is not configured', async function () {
      const result = await api.sendAutomationEmail(automationEmail);

      assert.equal(result, null);
      sinon.assert.notCalled(sendTransactional);
      sinon.assert.calledWithExactly(logging.warn, 'Mailgun is not configured');
    });
  });
});
