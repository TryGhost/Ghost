import assert from 'node:assert/strict';
import sinon from 'sinon';
import { startShared } from '../../../bootstrap/shared';
import { getSenderPolicy } from '../../../core/legacy-registry/mail';

const config = require('../../../core/shared/config');
const settingsHelpers = require('../../../core/server/services/settings-helpers');
const EmailRenderer = require('../../../core/server/services/email-service/email-renderer');
const SendingService = require('../../../core/server/services/email-service/sending-service');

// How consumers choose addresses from these values is covered by the
// SenderPolicy, EmailRenderer and SendingService tests. This file covers what
// bootstrap passes the mail module: getters over Ghost's config and settings
// helpers, read on every use.
describe('Bootstrap mail dependencies', function () {
  const sandbox = sinon.createSandbox();
  let getConfig: sinon.SinonStub;
  let getDefaultEmail: sinon.SinonStub;
  let getMembersSupportAddress: sinon.SinonStub;

  beforeEach(function () {
    getConfig = sandbox.stub(config, 'get').callThrough();
    getConfig.withArgs('hostSettings:managedEmail:enabled').returns(undefined);
    getConfig.withArgs('hostSettings:managedEmail:sendingDomain').returns(undefined);
    getConfig.withArgs('hostSettings:managedEmail:fallbackDomain').returns(undefined);
    getConfig.withArgs('hostSettings:managedEmail:fallbackAddress').returns(undefined);
    getDefaultEmail = sandbox
      .stub(settingsHelpers, 'getDefaultEmail')
      .returns({ address: 'noreply@first.example', name: 'First' });
    getMembersSupportAddress = sandbox
      .stub(settingsHelpers, 'getMembersSupportAddress')
      .returns('support@first.example');
  });

  afterEach(function () {
    sandbox.restore();
  });

  it('returns one sender policy, the one Core reads through the registry, and reads no settings or managed-email config to start', async function () {
    // The test setup started the shared phase and registered it, as boot does.
    const { mail } = await startShared();

    assert.equal((await startShared()).mail, mail);
    assert.equal(getSenderPolicy(), mail.senderPolicy);
    sinon.assert.notCalled(getDefaultEmail);
    sinon.assert.notCalled(getMembersSupportAddress);
    sinon.assert.neverCalledWith(getConfig, sinon.match(/^hostSettings:managedEmail:/));
  });

  it('reports missing managed-email config as disabled with no domains or fallback address', async function () {
    const { senderPolicy } = (await startShared()).mail;

    assert.equal(senderPolicy.managedEmailEnabled, false);
    assert.equal(senderPolicy.sendingDomain, null);
    assert.equal(senderPolicy.fallbackDomain, null);
    assert.equal(senderPolicy.fallbackEmail, null);
  });

  it("rejects a malformed address with Ghost's email validator", async function () {
    const { senderPolicy } = (await startShared()).mail;

    assert.deepEqual(senderPolicy.validate('editor@', 'replyTo'), {
      allowed: false,
      verificationEmailRequired: false,
      reason: 'invalid',
    });
    assert.deepEqual(senderPolicy.validate('editor@first.example', 'replyTo'), {
      allowed: true,
      verificationEmailRequired: false,
    });
  });

  it('reads current managed-email config on every use', async function () {
    const { senderPolicy } = (await startShared()).mail;

    getConfig.withArgs('hostSettings:managedEmail:enabled').returns(true);
    getConfig.withArgs('hostSettings:managedEmail:sendingDomain').returns('first.example');
    getConfig.withArgs('hostSettings:managedEmail:fallbackDomain').returns('fallback.example');
    getConfig
      .withArgs('hostSettings:managedEmail:fallbackAddress')
      .returns('"Fallback" <first@fallback.example>');

    assert.equal(senderPolicy.managedEmailEnabled, true);
    assert.equal(senderPolicy.sendingDomain, 'first.example');
    assert.equal(senderPolicy.fallbackDomain, 'fallback.example');
    assert.deepEqual(senderPolicy.fallbackEmail, {
      address: 'first@fallback.example',
      name: 'Fallback',
    });

    getConfig.withArgs('hostSettings:managedEmail:enabled').returns(false);
    getConfig.withArgs('hostSettings:managedEmail:sendingDomain').returns('second.example');
    getConfig.withArgs('hostSettings:managedEmail:fallbackDomain').returns('changed.example');
    getConfig
      .withArgs('hostSettings:managedEmail:fallbackAddress')
      .returns('second@changed.example');

    assert.equal(senderPolicy.managedEmailEnabled, false);
    assert.equal(senderPolicy.sendingDomain, 'second.example');
    assert.equal(senderPolicy.fallbackDomain, 'changed.example');
    assert.equal(senderPolicy.fallbackEmail?.address, 'second@changed.example');
  });

  it('reads the default and members support addresses from settings helpers on every use', async function () {
    const { senderPolicy } = (await startShared()).mail;

    assert.deepEqual(senderPolicy.defaultFromEmail, {
      address: 'noreply@first.example',
      name: 'First',
    });
    assert.equal(senderPolicy.getMembersSupportAddress(), 'support@first.example');

    getDefaultEmail.returns({ address: 'noreply@second.example', name: 'Second' });
    getMembersSupportAddress.returns('support@second.example');

    assert.deepEqual(senderPolicy.defaultFromEmail, {
      address: 'noreply@second.example',
      name: 'Second',
    });
    assert.equal(senderPolicy.getMembersSupportAddress(), 'support@second.example');
  });

  it('keeps newsletter rendering and delivery on the same policy with live fallback settings', async function () {
    const policy = (await startShared()).mail.senderPolicy;
    getConfig.withArgs('hostSettings:managedEmail:enabled').returns(true);
    getConfig.withArgs('hostSettings:managedEmail:fallbackDomain').returns('first.example');
    getConfig.withArgs('hostSettings:managedEmail:fallbackAddress').returns('first@first.example');
    const renderer = new EmailRenderer({
      settingsCache: { get: () => 'Site' },
      settingsHelpers: { getNoReplyAddress: () => 'noreply@first.example' },
      senderPolicy: policy,
    });
    sandbox.stub(renderer, 'renderBody').resolves({
      html: '<p>Hello</p>',
      plaintext: 'Hello',
      replacements: [],
    });
    sandbox.stub(renderer, 'getSubject').returns('Hello');
    const send = sandbox.stub().resolves({ id: 'message-id' });
    const sender = new SendingService({
      emailRenderer: renderer,
      emailProvider: { send },
      senderPolicy: policy,
    });
    const fields: Record<string, string> = {
      sender_name: 'Newsletter',
      sender_email: 'editor@newsletter.example',
      sender_reply_to: 'newsletter',
    };
    const message = {
      post: {},
      newsletter: { get: (key: string) => fields[key] },
      members: [{ email: 'reader@example.com', name: 'Reader' }],
      emailId: 'email-id',
    };

    await sender.send(message, { useFallbackAddress: true });
    assert.equal(send.firstCall.args[0].from, '"Newsletter" <first@first.example>');
    assert.equal(send.firstCall.args[0].replyTo, '"Newsletter" <editor@newsletter.example>');
    assert.equal(send.firstCall.args[0].domainOverride, 'first.example');

    getConfig.withArgs('hostSettings:managedEmail:fallbackDomain').returns('second.example');
    getConfig
      .withArgs('hostSettings:managedEmail:fallbackAddress')
      .returns('second@second.example');
    await startShared();
    await sender.send(message, { useFallbackAddress: true });

    assert.equal((await startShared()).mail.senderPolicy, policy);
    assert.equal(send.secondCall.args[0].from, '"Newsletter" <second@second.example>');
    assert.equal(send.secondCall.args[0].replyTo, '"Newsletter" <editor@newsletter.example>');
    assert.equal(send.secondCall.args[0].domainOverride, 'second.example');
  });
});
