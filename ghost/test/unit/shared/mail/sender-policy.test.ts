import assert from 'assert/strict';
import sinon from 'sinon';
import { SenderPolicy } from '../../../../shared/mail/sender-policy';
import { createLoggingFake } from '../../../utils/logging-utils';

describe('Mail module', function () {
  // The test setup has started this worker's copy of the module, and create
  // runs once per copy, so load a fresh copy to start with fakes. Bootstrap
  // keeps the copy it started, so Core still reads that one.
  it('starts without reading its dependencies, then reads them each time the policy uses them', async function () {
    vi.resetModules();
    const { mail } = await import('../../../../shared/mail');
    let sendingDomain = 'first.example';
    const dependencies = {
      logging: createLoggingFake(),
      getManagedEmailEnabled: sinon.spy(() => true),
      getSendingDomain: sinon.spy(() => sendingDomain),
      getFallbackDomain: sinon.spy(() => null),
      getDefaultEmail: sinon.spy(() => ({ address: 'noreply@ghost.example', name: 'Site' })),
      getFallbackEmail: sinon.spy(() => null),
      getMembersSupportAddress: sinon.spy(() => 'support@first.example'),
      isValidEmailAddress: sinon.spy(() => true),
    };

    const { senderPolicy } = await mail.start(dependencies);

    // Bootstrap starts the module before settings load, so starting must read nothing.
    for (const dependency of Object.values(dependencies)) {
      if (typeof dependency === 'function') {
        sinon.assert.notCalled(dependency);
      }
    }
    assert.deepEqual(senderPolicy.getAddress({ from: { address: 'editor@first.example' } }), {
      from: { address: 'editor@first.example' },
    });
    assert.equal(senderPolicy.getMembersSupportAddress(), 'support@first.example');

    // A managed-email value changed after the start applies to the next email.
    sendingDomain = 'second.example';
    assert.deepEqual(senderPolicy.getAddress({ from: { address: 'editor@first.example' } }), {
      from: { address: 'noreply@ghost.example', name: 'Site' },
      replyTo: { address: 'editor@first.example' },
    });
    assert.equal(senderPolicy.getMembersSupportAddress(), 'noreply@ghost.example');

    await mail.stop();
    assert.equal((await mail.start(dependencies)).senderPolicy, senderPolicy);
    await mail.stop();
  });
});

describe('SenderPolicy', function () {
  let logging: ReturnType<typeof createLoggingFake>;

  beforeEach(function () {
    logging = createLoggingFake();
  });

  // Helper to create the policy's dependencies with overrides
  const createConfig = (overrides: any = {}) => ({
    logging,
    getManagedEmailEnabled: () => true,
    getSendingDomain: () => 'custom.example.com',
    getFallbackDomain: () => 'fallback.example.com',
    getDefaultEmail: () => ({ address: 'noreply@ghost.org', name: 'Ghost' }),
    getFallbackEmail: () => 'fallback@fallback.example.com',
    isValidEmailAddress: () => true,
    ...overrides,
  });

  // Helper to create a policy
  const createPolicy = (configOverrides: any = {}) => {
    return new SenderPolicy(createConfig(configOverrides));
  };

  describe('existing policy contracts', function () {
    afterEach(function () {
      sinon.restore();
    });

    it('returns the preferred object and removes its invalid reply-to in place', function () {
      const policy = createPolicy({
        getManagedEmailEnabled: () => false,
        isValidEmailAddress: (email: string) => email !== 'invalid',
      });
      const preferred = {
        from: { address: 'editor@example.com' },
        replyTo: { address: 'invalid' },
      };

      assert.equal(policy.getAddress(preferred), preferred);
      assert.equal(preferred.replyTo, undefined);
      sinon.assert.calledOnceWithExactly(
        logging.error,
        '[EmailAddresses] Invalid replyTo address: invalid',
      );
    });

    it('retains the requested sender as reply-to when falling back to the default', function () {
      const preferredFrom = { address: 'editor@other.example', name: 'Editor' };
      const policy = createPolicy({
        getSendingDomain: () => null,
        // Production builds a new default sender object on every call.
        getDefaultEmail: () => ({ address: 'noreply@ghost.org', name: 'Ghost' }),
      });

      const result = policy.getAddress({ from: preferredFrom });

      assert.deepEqual(result, {
        from: { address: 'noreply@ghost.org', name: 'Editor' },
        replyTo: preferredFrom,
      });
    });

    it('keeps mailbox parsing distinct from validation of a configured fallback', function () {
      const policy = createPolicy({
        getFallbackEmail: () => 'invalid',
        // Reject the fallback's parsed address so applying validation would change the result.
        isValidEmailAddress: (email: string) => email !== '',
      });
      const preferred = { from: { address: 'editor@example.com' } };

      assert.deepEqual(policy.getAddress(preferred, { useFallbackAddress: true }), {
        from: { address: '', name: 'invalid' },
        replyTo: preferred.from,
      });
    });

    it('propagates a live dependency failure synchronously', function () {
      const failure = new Error('settings unavailable');
      const policy = createPolicy({
        getDefaultEmail: () => {
          throw failure;
        },
      });

      assert.throws(
        () => policy.getAddressFromString(''),
        (error) => error === failure,
      );
      assert.throws(
        () => policy.validate('editor@example.com', 'from'),
        (error) => error === failure,
      );
    });

    it('preserves case-sensitive sender restrictions and reply-to verification', function () {
      const policy = createPolicy();
      const cases = [
        ['editor@custom.example.com', 'from', { allowed: true, verificationEmailRequired: false }],
        [
          'editor@CUSTOM.example.com',
          'from',
          { allowed: false, verificationEmailRequired: false, reason: 'not allowed' },
        ],
        [
          'noreply@ghost.org',
          'from',
          { allowed: true, verificationEmailRequired: false, reason: 'not allowed' },
        ],
        [
          'NOREPLY@ghost.org',
          'from',
          { allowed: false, verificationEmailRequired: false, reason: 'not allowed' },
        ],
        ['editor@other.example', 'replyTo', { allowed: true, verificationEmailRequired: true }],
        ['noreply@ghost.org', 'replyTo', { allowed: true, verificationEmailRequired: false }],
      ] as const;

      for (const [email, type, expected] of cases) {
        assert.deepEqual(policy.validate(email, type), expected, `${type}: ${email}`);
      }
    });

    it('allows the invalid default verbatim without allowing a case variant', function () {
      const policy = createPolicy({
        getDefaultEmail: () => ({ address: 'noreply@LOCALHOST' }),
        isValidEmailAddress: () => false,
      });

      assert.deepEqual(policy.validate('noreply@LOCALHOST', 'from'), {
        allowed: true,
        verificationEmailRequired: false,
        reason: 'invalid',
      });
      assert.deepEqual(policy.validate('noreply@localhost', 'from'), {
        allowed: false,
        verificationEmailRequired: false,
        reason: 'invalid',
      });
    });
  });

  describe('getMembersSupportAddress', function () {
    it('uses the current default address until the support domain is allowed', function () {
      let sendingDomain = 'other.example.com';
      let defaultAddress = 'noreply@first.example.com';
      const policy = createPolicy({
        getMembersSupportAddress: () => 'support@custom.example.com',
        getSendingDomain: () => sendingDomain,
        getDefaultEmail: () => ({ address: defaultAddress, name: 'Ghost' }),
      });

      assert.equal(policy.getMembersSupportAddress(), 'noreply@first.example.com');

      defaultAddress = 'noreply@second.example.com';
      assert.equal(policy.getMembersSupportAddress(), 'noreply@second.example.com');

      sendingDomain = 'custom.example.com';
      assert.equal(policy.getMembersSupportAddress(), 'support@custom.example.com');
    });
  });

  describe('getAddress with fallback domain', function () {
    it('uses fallback address when useFallbackAddress is true', function () {
      const policy = createPolicy();

      const result = policy.getAddress(
        {
          from: { address: 'custom@custom.example.com', name: 'Custom Sender' },
        },
        { useFallbackAddress: true },
      );

      assert.equal(result.from.address, 'fallback@fallback.example.com');
      assert.equal(result.from.name, 'Custom Sender');
      assert.equal(result.replyTo?.address, 'custom@custom.example.com');
      assert.equal(result.replyTo?.name, 'Custom Sender');
    });

    it('does not use fallback address when useFallbackAddress is false', function () {
      const policy = createPolicy();

      const result = policy.getAddress(
        {
          from: { address: 'custom@custom.example.com', name: 'Custom Sender' },
        },
        { useFallbackAddress: false },
      );

      assert.equal(result.from.address, 'custom@custom.example.com');
      assert.equal(result.from.name, 'Custom Sender');
      assert.equal(result.replyTo, undefined);
    });

    it('does not use fallback address when fallback email is not configured', function () {
      const policy = createPolicy({
        getFallbackEmail: () => null,
      });

      const result = policy.getAddress(
        {
          from: { address: 'custom@custom.example.com', name: 'Custom Sender' },
        },
        { useFallbackAddress: true },
      );

      // Should fall back to normal behavior when fallback not configured
      assert.equal(result.from.address, 'custom@custom.example.com');
      assert.equal(result.from.name, 'Custom Sender');
      assert.equal(result.replyTo, undefined);
    });

    it('preserves existing replyTo when using fallback address', function () {
      const policy = createPolicy();

      const result = policy.getAddress(
        {
          from: { address: 'custom@custom.example.com', name: 'Custom Sender' },
          replyTo: { address: 'support@custom.example.com', name: 'Support' },
        },
        { useFallbackAddress: true },
      );

      assert.equal(result.from.address, 'fallback@fallback.example.com');
      assert.equal(result.from.name, 'Custom Sender');
      assert.equal(result.replyTo?.address, 'support@custom.example.com');
      assert.equal(result.replyTo?.name, 'Support');
    });

    it('sets fallback from name to default email name when preferred from has no name', function () {
      const policy = createPolicy();

      const result = policy.getAddress(
        {
          from: { address: 'custom@custom.example.com' },
        },
        { useFallbackAddress: true },
      );

      assert.equal(result.from.address, 'fallback@fallback.example.com');
      assert.equal(result.from.name, 'Ghost');
      assert.equal(result.replyTo?.address, 'custom@custom.example.com');
    });

    it('preserves fallback email name when already set', function () {
      const policy = createPolicy({
        getFallbackEmail: () => '"Fallback Sender" <fallback@fallback.example.com>',
      });

      const result = policy.getAddress(
        {
          from: { address: 'custom@custom.example.com', name: 'Custom Sender' },
        },
        { useFallbackAddress: true },
      );

      assert.equal(result.from.address, 'fallback@fallback.example.com');
      assert.equal(result.from.name, 'Fallback Sender');
      assert.equal(result.replyTo?.address, 'custom@custom.example.com');
      assert.equal(result.replyTo?.name, 'Custom Sender');
    });
  });

  describe('getAddress with invalid replyTo', function () {
    afterEach(function () {
      sinon.restore();
    });

    it('warns instead of erroring when the invalid replyTo matches the default from address', function () {
      const errorLog = logging.error;
      const warnLog = logging.warn;

      const policy = createPolicy({
        getDefaultEmail: () => ({ address: 'noreply@127.0.0.1', name: 'Ghost' }),
        isValidEmailAddress: (email: string) => email.toLowerCase() !== 'noreply@127.0.0.1',
      });

      const result = policy.getAddress({
        from: { address: 'custom@custom.example.com', name: 'Custom Sender' },
        replyTo: { address: 'noreply@127.0.0.1', name: 'Ghost' },
      });

      assert.equal(result.replyTo, undefined);
      sinon.assert.notCalled(errorLog);
      sinon.assert.calledOnce(warnLog);
    });

    it('warns instead of erroring when the invalid replyTo is a case variant of the default from address', function () {
      const errorLog = logging.error;
      const warnLog = logging.warn;

      const policy = createPolicy({
        getDefaultEmail: () => ({ address: 'noreply@127.0.0.1', name: 'Ghost' }),
        isValidEmailAddress: (email: string) => email.toLowerCase() !== 'noreply@127.0.0.1',
      });

      const result = policy.getAddress({
        from: { address: 'custom@custom.example.com', name: 'Custom Sender' },
        replyTo: { address: 'NoReply@127.0.0.1', name: 'Ghost' },
      });

      assert.equal(result.replyTo, undefined);
      sinon.assert.notCalled(errorLog);
      sinon.assert.calledOnce(warnLog);
    });

    it('logs an error when an invalid replyTo does not match the default from address', function () {
      const errorLog = logging.error;
      const warnLog = logging.warn;

      const policy = createPolicy({
        isValidEmailAddress: (email: string) => email !== 'not-an-email',
      });

      const result = policy.getAddress({
        from: { address: 'custom@custom.example.com', name: 'Custom Sender' },
        replyTo: { address: 'not-an-email', name: 'Bad' },
      });

      assert.equal(result.replyTo, undefined);
      sinon.assert.calledOnce(errorLog);
      sinon.assert.notCalled(warnLog);
    });
  });

  describe('fallbackDomain getter', function () {
    it('returns the fallback domain', function () {
      const policy = createPolicy();

      assert.equal(policy.fallbackDomain, 'fallback.example.com');
    });

    it('returns null when not configured', function () {
      const policy = createPolicy({
        getFallbackDomain: () => null,
      });

      assert.equal(policy.fallbackDomain, null);
    });
  });

  describe('fallbackEmail getter', function () {
    it('returns the parsed fallback email', function () {
      const policy = createPolicy({
        getFallbackEmail: () => '"Fallback" <fallback@fallback.example.com>',
      });

      assert.equal(policy.fallbackEmail?.address, 'fallback@fallback.example.com');
      assert.equal(policy.fallbackEmail?.name, 'Fallback');
    });

    it('returns null when not configured', function () {
      const policy = createPolicy({
        getFallbackEmail: () => null,
      });

      assert.equal(policy.fallbackEmail, null);
    });
  });
});
