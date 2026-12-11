import assert from 'node:assert/strict';
import sinon from 'sinon';
import { createLoggingFake } from '../../../../utils/logging-utils';

// A fresh fake per test, which siteDependencies() hands the root.
let logging: ReturnType<typeof createLoggingFake>;
const i18nLib = require('@tryghost/i18n').default;
const settingsCache = require('../../../../../core/shared/settings-cache');
const events = require('../../../../../core/server/lib/common/events');
const models = require('../../../../../core/server/models');
const mail = require('../../../../../core/server/lib/mail');
const lexicalLib = require('../../../../../core/server/lib/lexical');
const { getSenderPolicy } = require('../../../../../core/legacy-registry/mail');
const linkTracking = require('../../../../../core/server/services/link-tracking');
const automatedEmails = require('../../../../../core/server/api/endpoints/automated-emails');
const automationEmailPreviews = require('../../../../../core/server/api/endpoints/automation-email-previews');
const {
  MemberWelcomeEmailService,
} = require('../../../../../core/server/services/member-welcome-emails/member-welcome-email-service');
// The API endpoints hold this instance, so the consumer suite stubs it rather than a fresh root
const sharedRoot = require('../../../../../core/server/services/member-welcome-emails').default;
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

// The root retains one instance for the process, so each test loads a fresh copy and boots it
// itself, always through a stubbed emitter so the shared bus never gets a listener from this file.
// The cached module is put back afterwards, so no ready instance outlives this file.
// What boot hands the root: a logger, and the sender policy the test setup registered, as boot does.
function siteDependencies() {
  return { logging, mail: { senderPolicy: getSenderPolicy() } };
}

describe('Member welcome emails root', function () {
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

  describe('initialization', function () {
    it('exposes only init, stop and a guarded service getter', function () {
      assert.deepEqual(Object.keys(root).sort(), ['init', 'service', 'stop']);
      assert.equal(typeof root.init, 'function');
      assert.throws(() => root.service, {
        errorType: 'IncorrectUsageError',
        message: /Member welcome emails used before init\(\)/,
      });
    });

    it('rejects init while link tracking is not ready and leaves no locale listener behind', async function () {
      const on = sinon.stub(events, 'on');

      await assert.rejects(root.init(siteDependencies()), /Link tracking must be initialized/);

      sinon.assert.notCalled(on);
      assert.throws(() => root.service, { errorType: 'IncorrectUsageError' });
    });

    it('builds the service for the configured locale with one locale listener once dependencies are ready', async function () {
      settings.locale = 'fr';
      sinon.define(linkTracking, 'service', { addAutomationTrackingToUrl: sinon.stub() });
      const on = sinon.stub(events, 'on');

      await root.init(siteDependencies());

      sinon.assert.calledOnceWithExactly(on, 'settings.locale.edited', sinon.match.func);
      assert.ok(root.service instanceof MemberWelcomeEmailService);
    });

    it('retains the same instance and listener across repeated init', async function () {
      await initRoot();
      const on = sinon.stub(events, 'on');
      const service = root.service;

      await root.init(siteDependencies());
      await Promise.all([root.init(siteDependencies()), root.init(siteDependencies())]);

      assert.equal(root.service, service);
      sinon.assert.notCalled(on);
    });

    it('renders with the translator it built for the configured locale and follows locale edits', async function () {
      settings.locale = 'fr';
      sinon.define(linkTracking, 'service', { addAutomationTrackingToUrl: sinon.stub() });
      const on = sinon.stub(events, 'on');
      await root.init(siteDependencies());
      const localeListener: (model: { get: (key: string) => string }) => unknown =
        on.firstCall.args[1];
      sinon.stub(models.Newsletter, 'getDefaultNewsletter').resolves(newsletter('First'));
      sinon.stub(models.Automation, 'findOne').resolves(welcomeRow());
      await root.service.loadMemberWelcomeEmails();
      const french = i18nLib('fr', 'ghost').t('Manage your preferences');
      assert.notEqual(french, 'Manage your preferences');

      await root.service.send({ member, memberStatus: 'free' });
      await localeListener({ get: (key) => (key === 'value' ? 'en' : '') });
      await root.service.send({ member, memberStatus: 'free' });

      // The HTML entity-encodes accents, so the finalized plaintext carries the footer label.
      assert.ok(sendTransactional.firstCall.args[0].text.includes(french));
      assert.ok(sendTransactional.secondCall.args[0].text.includes('Manage your preferences'));
    });
  });

  describe('ready service consumers', function () {
    let api: Record<string, sinon.SinonStub>;

    beforeEach(function () {
      api = {
        isMemberWelcomeEmailActive: sinon.stub().resolves(true),
        previewEmail: sinon.stub().resolves({ html: '<p>Preview</p>' }),
        sendTestEmail: sinon.stub().resolves(),
        editSharedSenderOptions: sinon.stub().resolves({ data: [], meta: {} }),
        verifySenderPropertyUpdate: sinon.stub().resolves({ data: [], meta: {} }),
        previewAutomationEmail: sinon.stub().resolves({ html: '<p>Preview</p>' }),
        sendTestAutomationEmail: sinon.stub().resolves(),
      };
      sinon.stub(sharedRoot, 'service').get(() => api);
      sinon.stub(models.EmailDesignSetting, 'findOne').resolves(designSettings);
    });

    const frame = {
      options: { id: 'automation-id' },
      data: {
        email: 'jamie@example.com',
        subject: 'Welcome',
        lexical: lexical('Hello'),
        token: 'verify-token',
        sender_name: 'Sender',
        sender_email: 'sender@example.com',
        sender_reply_to: 'reply@example.com',
      },
    };

    for (const [endpoint, controller, method, expected] of [
      [
        'automated_emails.preview',
        automatedEmails.preview,
        'previewEmail',
        { subject: 'Welcome', lexical: lexical('Hello'), automatedEmailId: 'automation-id' },
      ],
      [
        'automated_emails.sendTestEmail',
        automatedEmails.sendTestEmail,
        'sendTestEmail',
        {
          email: 'jamie@example.com',
          subject: 'Welcome',
          lexical: lexical('Hello'),
          automatedEmailId: 'automation-id',
        },
      ],
      [
        'automated_emails.editSenders',
        automatedEmails.editSenders,
        'editSharedSenderOptions',
        {
          sender_name: 'Sender',
          sender_email: 'sender@example.com',
          sender_reply_to: 'reply@example.com',
        },
      ],
      [
        'automated_emails.verifySenderUpdate',
        automatedEmails.verifySenderUpdate,
        'verifySenderPropertyUpdate',
        'verify-token',
      ],
      [
        'automation_email_previews.preview',
        automationEmailPreviews.preview,
        'previewAutomationEmail',
        { automationId: 'automation-id', subject: 'Welcome', lexical: lexical('Hello') },
      ],
      [
        'automation_email_previews.sendTestEmail',
        automationEmailPreviews.sendTestEmail,
        'sendTestAutomationEmail',
        {
          automationId: 'automation-id',
          email: 'jamie@example.com',
          subject: 'Welcome',
          lexical: lexical('Hello'),
        },
      ],
    ] as const) {
      it(`forwards ${endpoint} to the ready service`, async function () {
        await controller.query(frame);

        sinon.assert.calledOnceWithExactly(api[method], expected);
      });
    }
  });
});
