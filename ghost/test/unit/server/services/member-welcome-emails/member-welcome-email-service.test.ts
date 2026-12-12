import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sinon from 'sinon';
import { createLoggingFake } from '../../../../utils/logging-utils';

// A fresh fake per test, which siteDependencies() hands the root.
let logging: ReturnType<typeof createLoggingFake>;
// The Mailgun client imports the shared logger itself, so its warnings go there.
const sharedLogging = require('@tryghost/logging');
const settingsCache = require('../../../../../core/shared/settings-cache');
const urlUtils = require('../../../../../core/shared/url-utils').default;
const events = require('../../../../../core/server/lib/common/events');
const models = require('../../../../../core/server/models');
const mail = require('../../../../../core/server/lib/mail');
const MailgunClient = require('../../../../../core/server/lib/mailgun/mailgun-client');
const labs = require('../../../../../core/shared/labs');
const lexicalLib = require('../../../../../core/server/lib/lexical');
const { getSenderPolicy } = require('../../../../../core/legacy-registry/mail');
const linkTracking = require('../../../../../core/server/services/link-tracking');
const {
  MemberWelcomeEmailRenderer,
}: typeof import('../../../../../core/server/services/member-welcome-emails/member-welcome-email-renderer') = require('../../../../../core/server/services/member-welcome-emails/member-welcome-email-renderer');
const constants = require('../../../../../core/server/services/member-welcome-emails/constants');
const ROOT_PATH = require.resolve('../../../../../core/server/services/member-welcome-emails');

type Root = (typeof import('../../../../../core/server/services/member-welcome-emails'))['default'];

const { MESSAGES } = constants;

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
  trackOpens: true,
  trackClicks: false,
  automationActionRevisionId: 'revision-id',
  recipients: [{ stepId: 'step-id', member }],
};

// The root retains one instance for the process, so each test loads a fresh copy and boots it
// itself, always through a stubbed emitter so the shared bus never gets a listener from this file.
// The cached module is put back afterwards, so no ready instance outlives this file.
// What boot hands the root: a logger, and the sender policy the test setup registered, as boot does.
function siteDependencies() {
  return { logging, mail: { senderPolicy: getSenderPolicy() } };
}

describe('MemberWelcomeEmailService', function () {
  const settings: Attributes = {};
  let sendTransactional: sinon.SinonStub;
  let cachedRoot: NodeJS.Module | undefined;
  let root: Root;

  beforeEach(function () {
    cachedRoot = require.cache[ROOT_PATH];
    delete require.cache[ROOT_PATH];
    root = require(ROOT_PATH).default;

    Object.assign(settings, { title: 'Test Site', locale: 'en', accent_color: '#15212A' });
    sinon.stub(settingsCache, 'get').callsFake((key) => settings[key as string]);
    logging = createLoggingFake();
    sinon.stub(sharedLogging, 'warn');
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
      await root.init(siteDependencies());
    } finally {
      on.restore();
    }
  }

  it('has no welcome content to send until loadMemberWelcomeEmails runs', async function () {
    await initRoot();
    const findAutomation = sinon.stub(models.Automation, 'findOne').resolves(welcomeRow());

    await assert.rejects(root.service.send({ member, memberStatus: 'free' }), {
      message: MESSAGES.NO_MEMBER_WELCOME_EMAIL,
    });

    sinon.assert.notCalled(findAutomation);
    sinon.assert.notCalled(sendTransactional);
  });

  describe('welcome content and sender caches', function () {
    let api: Root['service'];
    let findAutomation: sinon.SinonStub;
    let getDefaultNewsletter: sinon.SinonStub;
    let sendBulk: sinon.SinonStub;

    beforeEach(async function () {
      await initRoot();
      api = root.service;
      findAutomation = sinon.stub(models.Automation, 'findOne').resolves(welcomeRow());
      getDefaultNewsletter = sinon
        .stub(models.Newsletter, 'getDefaultNewsletter')
        .resolves(newsletter('First'));
      sinon.stub(models.EmailDesignSetting, 'findOne').resolves(designSettings);
      sendBulk = sinon.stub(MailgunClient.prototype, 'send').resolves({ id: '<bulk-id>' });
      // Start each case from freshly loaded content and sender options.
      await api.loadMemberWelcomeEmails();
      findAutomation.resetHistory();
      getDefaultNewsletter.resetHistory();
    });

    it('sends the content captured by the last load and refreshes it on the next load', async function () {
      findAutomation.resolves(welcomeRow({ subject: 'Edited {site_title}' }));

      await api.send({ member, memberStatus: 'free' });
      assert.equal(sendTransactional.firstCall.args[0].subject, 'Welcome to Test Site');

      await api.loadMemberWelcomeEmails();
      await api.send({ member, memberStatus: 'free' });
      assert.equal(sendTransactional.secondCall.args[0].subject, 'Edited Test Site');
    });

    it('memoizes the default newsletter sender until welcome emails are reloaded', async function () {
      await api.sendAutomationEmailBatch(automationEmail);
      getDefaultNewsletter.resolves(newsletter('Second'));
      await api.sendAutomationEmailBatch(automationEmail);

      sinon.assert.notCalled(getDefaultNewsletter);
      for (const call of sendBulk.getCalls()) {
        assert.equal(call.args[0].from, '"First Sender" <first@example.com>');
        assert.equal(call.args[0].replyTo, 'first-reply@example.com');
      }

      await api.loadMemberWelcomeEmails();
      await api.sendAutomationEmailBatch(automationEmail);

      sinon.assert.calledOnce(getDefaultNewsletter);
      assert.equal(sendBulk.thirdCall.args[0].from, '"Second Sender" <second@example.com>');
      assert.equal(sendBulk.thirdCall.args[0].replyTo, 'second-reply@example.com');
    });

    it('refreshes the sender cache for test sends without reloading welcome content', async function () {
      getDefaultNewsletter.resolves(newsletter('Second'));
      findAutomation.resolves(welcomeRow({ subject: 'Edited {site_title}' }));

      await api.sendTestEmail({
        email: 'owner@example.com',
        subject: 'Test {site_title}',
        lexical: lexical('Hello'),
        automatedEmailId: 'automation-id',
      });
      await api.send({ member, memberStatus: 'free' });

      sinon.assert.calledOnce(getDefaultNewsletter);
      const [testSend, welcomeSend] = sendTransactional.getCalls().map((call) => call.args[0]);
      assert.equal(testSend.to, 'owner@example.com');
      assert.equal(testSend.subject, '[Test] Test Test Site');
      assert.equal(testSend.from, '"Second Sender" <second@example.com>');
      assert.equal(welcomeSend.subject, 'Welcome to Test Site');
      assert.equal(welcomeSend.from, '"Second Sender" <second@example.com>');
    });

    it('reads site settings when each email is sent', async function () {
      await api.send({ member, memberStatus: 'free' });
      settings.title = 'Renamed Site';
      await api.send({ member, memberStatus: 'free' });

      assert.equal(sendTransactional.firstCall.args[0].subject, 'Welcome to Test Site');
      assert.equal(sendTransactional.secondCall.args[0].subject, 'Welcome to Renamed Site');
    });
  });

  describe('legacy welcome and general automation sends', function () {
    const recipients = [
      { stepId: 'step-1', member },
      { stepId: 'step-2', member: { ...member, email: 'other@example.com' } },
    ];
    let api: Root['service'];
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

    it('sends the legacy welcome email through the transactional mailer only, personalized for the member', async function () {
      const sendBulk = sinon.stub(MailgunClient.prototype, 'send').resolves({ id: '<bulk-id>' });
      (models.Automation.findOne as sinon.SinonStub).resolves(
        welcomeRow({ subject: 'Welcome {first_name} to {site_title}' }),
      );
      (lexicalLib.render as sinon.SinonStub).resolves(
        '<p>Hi {first_name}, you are {name} ({email}).</p>',
      );
      await api.loadMemberWelcomeEmails();

      const result = await api.send({
        member: { ...member, name: 'Jamie <b>& Co</b>' },
        memberStatus: 'free',
      });

      assert.equal(result, undefined);
      sinon.assert.notCalled(sendBulk);
      sinon.assert.calledOnce(sendTransactional);
      const message = sendTransactional.firstCall.args[0];
      assert.equal(message.to, member.email);
      assert.equal(message.subject, 'Welcome Jamie to Test Site');
      // Member values are filled in before sending, escaped in the HTML body only.
      assert.ok(
        message.html.includes(
          'Hi Jamie, you are Jamie &lt;b&gt;&amp; Co&lt;/b&gt; (jamie@example.com).',
        ),
      );
      assert.ok(message.text.includes('Hi Jamie, you are Jamie <b>& Co</b> (jamie@example.com).'));
      assert.doesNotMatch(`${message.subject}${message.html}${message.text}`, /%%\{|%recipient\./);
      assert.equal('trackOpens' in message, false);
      assert.equal(message.forceTextContent, true);
      assert.deepEqual(message.tags, [constants.MEMBER_WELCOME_EMAIL_TAG]);
      assert.equal(message.from, '"First Sender" <first@example.com>');
      assert.equal(message.replyTo, 'first-reply@example.com');
      assert.equal(message.headers, undefined);
    });

    it('logs the member uuid rather than their name or address when sending', async function () {
      await api.send({ member, memberStatus: 'free' });

      const logged = logging.info.args.map((args) => String(args[1])).join('\n');
      assert.match(logged, new RegExp(member.uuid));
      assert.doesNotMatch(logged, new RegExp(member.email));
      assert.doesNotMatch(logged, new RegExp(member.name));
    });

    it('looks up the email design once for a batch of two recipients', async function () {
      sinon.stub(MailgunClient.prototype, 'send').resolves();

      await api.sendAutomationEmailBatch({ ...automationEmail, recipients });

      sinon.assert.calledOnceWithExactly(findDesign, { id: 'design-id' });
    });

    it('returns an empty result for each step when Mailgun is not configured', async function () {
      const result = await api.sendAutomationEmailBatch({
        ...automationEmail,
        email: { ...automationEmail.email, designSettingId: null },
        recipients,
      });

      assert.deepEqual(
        result,
        new Map([
          ['step-1', {}],
          ['step-2', {}],
        ]),
      );
      sinon.assert.notCalled(sendTransactional);
      sinon.assert.calledWithExactly(sharedLogging.warn, 'Mailgun is not configured');
    });
  });

  describe('automation email batches', function () {
    const DOMAIN = 'mg.example.com';
    const recipients = [
      {
        stepId: 'step-ann',
        member: { name: 'Ann <b>& Co</b>', email: 'ann@example.com', uuid: 'uuid-ann' },
      },
      {
        stepId: 'step-zoe',
        member: { name: 'Zoë "Z" Quinn', email: 'zoe@example.com', uuid: 'uuid-zoe' },
      },
    ];
    let api: Root['service'];
    let createMessage: sinon.SinonStub;

    const sendBatch = (overrides: Record<string, unknown> = {}) =>
      api.sendAutomationEmailBatch({
        email: { designSettingId: null, lexical: lexical('unused'), subject: 'Hi {name}' },
        trackOpens: true,
        trackClicks: false,
        automationActionRevisionId: 'revision-id',
        recipients,
        ...overrides,
      });

    beforeEach(async function () {
      Object.assign(settings, {
        mailgun_api_key: 'key',
        mailgun_domain: DOMAIN,
        mailgun_base_url: 'https://api.mailgun.net/v3',
        members_email_auth_secret: 'a'.repeat(64),
      });
      sinon.stub(labs, 'isSet').callThrough().withArgs('automations').returns(true);
      (lexicalLib.render as sinon.SinonStub).resolves(
        '<p>Hi {first_name}, you are {name}. <a href="https://example.com/?who={email}">Link</a></p>',
      );
      createMessage = sinon.stub().resolves({ id: '<%recipient.message_id%>' });
      sinon.stub(MailgunClient.prototype, 'getInstance').returns({
        messages: { create: createMessage },
      });
      await initRoot();
      api = root.service;
      sinon.stub(models.Automation, 'findOne').resolves(welcomeRow());
      sinon.stub(models.Newsletter, 'getDefaultNewsletter').resolves(newsletter('First'));
      await api.loadMemberWelcomeEmails();
    });

    it('sends every recipient in one Mailgun call with their own variables and Message-Id', async function () {
      const result = await sendBatch();

      sinon.assert.calledOnce(createMessage);
      const [domain, data] = createMessage.firstCall.args;
      assert.equal(domain, DOMAIN);
      assert.deepEqual(data.to, ['ann@example.com', 'zoe@example.com']);
      assert.equal(data['h:Message-Id'], '<%recipient.message_id%>');
      assert.equal(
        data['h:List-Unsubscribe'],
        '<%recipient.list_unsubscribe%>, <%tag_unsubscribe_email%>',
      );
      assert.equal(data['o:tracking-opens'], true);
      assert.deepEqual(data['o:tag'], ['ghost-email', constants.AUTOMATION_EMAIL_TAG]);
      assert.equal(data.subject, 'Hi %recipient.name%');
      // Member values get the escaped variable in the HTML body only.
      assert.match(data.html, /you are %recipient\.name_html%/);
      assert.match(data.html, /href="https:\/\/example\.com\/\?who=%recipient\.email_html%"/);
      assert.match(data.text, /you are %recipient\.name%/);
      assert.doesNotMatch(data.text, /_html%/);

      const variables = JSON.parse(data['recipient-variables']);
      for (const { stepId, member: recipient } of recipients) {
        const expectedMessageId = `${stepId}.${crypto
          .createHash('sha256')
          .update(`${stepId}:${recipient.email}`)
          .digest('hex')
          .slice(0, 32)}@${DOMAIN}`;
        const own = variables[recipient.email];
        assert.equal(own.message_id, expectedMessageId);
        assert.deepEqual(result.get(stepId), { mailgunMessageId: expectedMessageId });
        assert.equal(own.name, recipient.name);
        assert.equal(own.email, recipient.email);
        const unsubscribeUrl = new URL(own.list_unsubscribe);
        assert.equal(unsubscribeUrl.searchParams.get('uuid'), recipient.uuid);
        assert.equal(unsubscribeUrl.searchParams.get('updatesandannouncements'), '1');
        assert.equal(own.unsubscribe_url, own.list_unsubscribe);
      }
      assert.equal(variables['ann@example.com'].name_html, 'Ann &lt;b&gt;&amp; Co&lt;/b&gt;');
      assert.equal(variables['ann@example.com'].first_name, 'Ann');
      assert.equal(variables['zoe@example.com'].name_html, 'Zoë &quot;Z&quot; Quinn');
    });

    it('gives a step the same Message-Id when it is sent again', async function () {
      const first = await sendBatch();
      const retry = await sendBatch({ recipients: [recipients[1]] });

      assert.deepEqual(retry.get('step-zoe'), first.get('step-zoe'));
    });

    it('matches local personalization for names with HTML characters and quotes', async function () {
      const render = sinon.spy(MemberWelcomeEmailRenderer.prototype, 'render');
      await sendBatch();
      const template = await render.firstCall.returnValue;
      const renderer = render.firstCall.thisValue;
      const [, data] = createMessage.firstCall.args;
      const variables = JSON.parse(data['recipient-variables']);

      for (const { stepId, member: recipient } of recipients) {
        const expected = renderer.personalize(template, {
          member: recipient,
          automationRunStepId: stepId,
        });
        const own = variables[recipient.email];
        const substitute = (content: string) =>
          content.replace(/%recipient\.(\w+)%/g, (match, id) => own[id] ?? match);
        assert.equal(substitute(data.html), expected.html);
        assert.equal(substitute(data.text), expected.text);
        assert.equal(substitute(data.subject), expected.subject);
        assert.equal(own.list_unsubscribe, expected.listUnsubscribe);
      }
    });

    it('rejects when the Mailgun call fails', async function () {
      createMessage.rejects(new Error('Mailgun is down'));

      await assert.rejects(sendBatch(), ({ error }: { error: Error }) => {
        return error.message === 'Mailgun is down';
      });
    });

    it('rejects a batch that includes an address twice without sending', async function () {
      await assert.rejects(
        sendBatch({
          recipients: [
            recipients[0],
            { stepId: 'step-again', member: { ...recipients[1].member, email: 'ANN@example.com' } },
          ],
        }),
        /cannot include an address twice/,
      );
      sinon.assert.notCalled(createMessage);
    });
  });

  describe('shared sender verification', function () {
    const adminUrl = urlUtils.urlFor('admin', true);
    const token = {
      token: 'verify-token',
      data: '',
      created_at: new Date(),
      first_used_at: null,
      used_count: 0,
      otc_used_count: 0,
    };
    const transaction = {};
    let api: Root['service'];
    let tokenModel: { get: (key: string) => unknown; save: sinon.SinonStub };
    let addToken: sinon.SinonStub;
    let editDesign: sinon.SinonStub;
    let validate: sinon.SinonStub;

    beforeEach(async function () {
      await initRoot();
      api = root.service;
      Object.assign(token, { created_at: new Date(), first_used_at: null, used_count: 0 });
      tokenModel = {
        get: (key) => token[key as keyof typeof token],
        save: sinon.stub().callsFake(async (attrs) => Object.assign(token, attrs)),
      };
      sinon.stub(models.EmailDesignSetting, 'findOne').resolves(designSettings);
      editDesign = sinon.stub(models.EmailDesignSetting, 'edit').resolves(designSettings);
      sinon
        .stub(models.Automation, 'findAll')
        .resolves({ models: ['automation'], meta: { pagination: {} } });
      sinon
        .stub(models.SingleUseToken, 'transaction')
        .callsFake(async (run) => (run as (transacting: object) => unknown)(transaction));
      sinon.stub(models.SingleUseToken, 'findOne').resolves(tokenModel);
      addToken = sinon.stub(models.SingleUseToken, 'add').resolves(tokenModel);
      validate = sinon
        .stub(getSenderPolicy(), 'validate')
        .returns({ allowed: true, verificationEmailRequired: true });
    });

    it('sends a verification link through the transactional mailer instead of persisting the reply-to', async function () {
      const result = await api.editSharedSenderOptions({ sender_reply_to: 'reply@example.com' });

      sinon.assert.calledOnceWithExactly(validate, 'reply@example.com', 'replyTo');
      sinon.assert.notCalled(editDesign);
      sinon.assert.calledOnceWithExactly(addToken, {
        data: JSON.stringify({ property: 'sender_reply_to', value: 'reply@example.com' }),
      });
      sinon.assert.calledOnce(sendTransactional);
      const message = sendTransactional.firstCall.args[0];
      const link = `${adminUrl}#/settings/memberemails?verifyEmail=verify-token`;
      assert.equal(message.to, 'reply@example.com');
      assert.equal(message.subject, 'Verify email address');
      assert.equal(message.forceTextContent, true);
      assert.ok(message.text.includes(link));
      assert.ok(message.html.includes(link));
      // Outside production the magic-link text is logged for local verification.
      sinon.assert.calledWithExactly(logging.warn, message.text);
      assert.deepEqual(result, {
        data: ['automation'],
        meta: { pagination: {}, sent_email_verification: ['sender_reply_to'] },
      });
    });

    it('applies a reply-to token to the default design settings and reports the verified property', async function () {
      token.data = JSON.stringify({ property: 'sender_reply_to', value: ' reply@example.com ' });

      const result = await api.verifySenderPropertyUpdate('verify-token');

      sinon.assert.calledOnceWithExactly(
        models.SingleUseToken.findOne,
        { token: 'verify-token' },
        { transacting: transaction, forUpdate: true },
      );
      sinon.assert.calledOnceWithExactly(
        editDesign,
        { sender_reply_to: 'reply@example.com' },
        { id: 'design-id' },
      );
      assert.equal(token.used_count, 1);
      assert.deepEqual(result, {
        data: ['automation'],
        meta: { pagination: {}, email_verified: 'sender_reply_to' },
      });
    });

    it('rejects a token issued for any other sender property without editing design settings', async function () {
      token.data = JSON.stringify({ property: 'sender_email', value: 'sender@example.com' });

      await assert.rejects(api.verifySenderPropertyUpdate('verify-token'), {
        errorType: 'IncorrectUsageError',
        message: 'Not allowed to update this sender setting via token',
      });

      sinon.assert.notCalled(editDesign);
      // The token use is recorded before the property check, so the rejection consumes a use.
      assert.equal(token.used_count, 1);
    });

    it('rejects an unknown token before editing design settings', async function () {
      (models.SingleUseToken.findOne as sinon.SinonStub).resolves(null);

      await assert.rejects(api.verifySenderPropertyUpdate('missing'), { code: 'INVALID_TOKEN' });

      sinon.assert.notCalled(editDesign);
    });
  });
});
