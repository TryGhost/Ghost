import type * as Framework from '../../utils/e2e-framework';
import type { RefusalOwner } from '../../../core/server/lib/tracing/outcome';
import type {
  AuthStartReason,
  IntegrityRefusalReason,
  OtcVerificationReason,
} from '../../../core/server/services/members/tracking';

const {
  agentProvider,
  dbUtils,
  fixtureManager,
  mockManager,
  resetRateLimits,
} = require('../../utils/e2e-framework');
const mailService = require('../../../core/server/lib/mail');
const SingleUseTokenProvider = require('../../../core/server/services/members/single-use-token-provider');
const logging = require('@tryghost/logging');
const sinon = require('sinon');

type Agents = Awaited<ReturnType<typeof Framework.agentProvider.getAgentsForMembers>>;

interface MockedMetrics {
  tracked: (_name: string) => Record<string, unknown>[];
}

const MEMBER = 'member1@test.com';

describe('Member sign-in and sign-up outcomes', function () {
  let membersAgent: Agents['membersAgent'];
  let metrics: MockedMetrics;
  let integrityToken: string;

  const starts = () => metrics.tracked('members.auth.start');
  const verifications = () => metrics.tracked('members.auth.verify_otc');
  const integrityRefusals = () => metrics.tracked('members.auth.integrity_refused');

  const handled = (labels: Record<string, string>) => ({
    event: { outcome: 'success' },
    labels: { result: 'handled', ...labels },
  });
  const refused = (
    reason: AuthStartReason,
    owner: RefusalOwner,
    labels: Record<string, string> = {},
  ) => ({
    event: { outcome: 'success' },
    labels: { result: 'refused', reason, owner, ...labels },
  });

  const verified = { value: 1, labels: { result: 'handled' } };
  const codeRefused = (reason: OtcVerificationReason) => ({
    value: 1,
    labels: { result: 'refused', reason, owner: 'buyer' },
  });
  const integrityRefused = (reason: IntegrityRefusalReason) => ({ value: 1, labels: { reason } });

  function requestEmail(body: Record<string, unknown>, status = 201) {
    return membersAgent
      .post('/api/send-magic-link')
      .body({ integrityToken, ...body })
      .expectStatus(status);
  }

  function verifyCode(body: Record<string, unknown>, status = 200) {
    return membersAgent
      .post('/api/verify-otc')
      .body({ integrityToken, ...body })
      .expectStatus(status);
  }

  function emailedTo(email: string): { text: string } {
    return mockManager.assert.sentEmail({ to: email });
  }

  function codeIn(text: string) {
    const [code] = text.match(/\d{6}/) ?? [];
    return code;
  }

  async function requestCode() {
    const { body } = await requestEmail({ email: MEMBER, emailType: 'signin', includeOTC: true });
    return { otcRef: body.otc_ref, otc: codeIn(emailedTo(MEMBER).text) };
  }

  beforeAll(async function () {
    const agents = await agentProvider.getAgentsForMembers();
    membersAgent = agents.membersAgent;
    await fixtureManager.init('members');
  });

  beforeEach(async function () {
    mockManager.mockMail();
    metrics = mockManager.mockMetrics();
    await dbUtils.truncate('rate_limits');
    await resetRateLimits();
    const response = await membersAgent.get('/api/integrity-token/').expectStatus(200);
    integrityToken = response.text;
  });

  afterEach(function () {
    mockManager.restore();
  });

  it('records each email a reader requests by its type', async function () {
    await requestEmail({ email: 'new-reader@example.com', emailType: 'signup' });
    await requestEmail({ email: MEMBER, emailType: 'signin' });

    expect(starts()).toMatchObject([
      handled({ type: 'signup', otc: 'none' }),
      handled({ type: 'signin', otc: 'none' }),
    ]);
  });

  it('records a one-time code offered and counts it verified', async function () {
    await verifyCode(await requestCode());

    expect(starts()).toMatchObject([handled({ type: 'signin', otc: 'offered' })]);
    expect(verifications()).toMatchObject([verified]);
  });

  it('records a request without an email type as a subscription', async function () {
    await requestEmail({ email: 'subscriber@example.com' });

    expect(starts()).toMatchObject([handled({ type: 'subscribe', otc: 'none' })]);
  });

  describe('email requests Ghost turns down', function () {
    const cases: {
      name: string;
      settings?: Record<string, unknown>;
      body: Record<string, unknown>;
      reason: AuthStartReason;
      owner: RefusalOwner;
    }[] = [
      {
        name: 'without an email address',
        body: { emailType: 'signin' },
        reason: 'email_missing',
        owner: 'buyer',
      },
      {
        name: 'with an invalid email address',
        body: { email: 'not-an-email', emailType: 'signin' },
        reason: 'email_invalid',
        owner: 'buyer',
      },
      {
        name: 'with an email type Ghost does not send',
        body: { email: MEMBER, emailType: 'newsletter' },
        reason: 'email_type_unknown',
        owner: 'site',
      },
      {
        name: 'to sign up on an invite-only site',
        settings: { members_signup_access: 'invite' },
        body: { email: 'invitee@example.com', emailType: 'signup' },
        reason: 'signup_invite_only',
        owner: 'site',
      },
      {
        name: 'to sign up for free on a paid-members-only site',
        settings: { members_signup_access: 'paid' },
        body: { email: 'free-reader@example.com', emailType: 'signup' },
        reason: 'signup_paid_only',
        owner: 'site',
      },
      {
        name: 'to sign up from a blocked email domain',
        settings: { all_blocked_email_domains: ['blocked.example'] },
        body: { email: 'reader@blocked.example', emailType: 'signup' },
        reason: 'email_domain_blocked',
        owner: 'site',
      },
      {
        name: 'to sign up to a newsletter the site does not have',
        body: {
          email: 'reader@example.com',
          emailType: 'signup',
          newsletters: [{ name: 'No such newsletter' }],
        },
        reason: 'other',
        owner: 'buyer',
      },
    ];

    for (const { name, settings = {}, body, reason, owner } of cases) {
      it(`records a request ${name} as refused`, async function () {
        for (const [key, value] of Object.entries(settings)) {
          mockManager.mockSetting(key, value);
        }

        await requestEmail(body, 400);

        expect(starts()).toMatchObject([refused(reason, owner)]);
      });
    }

    it('records an email the mail server rejects the recipient of as refused', async function () {
      sinon.stub(logging, 'error');
      sinon
        .stub(mailService.GhostMailer.prototype, 'send')
        .rejects(Object.assign(new Error('Recipient rejected'), { code: 'EENVELOPE' }));

      await requestEmail({ email: MEMBER, emailType: 'signin' }, 400);

      expect(starts()).toMatchObject([refused('recipient_rejected', 'buyer', { type: 'signin' })]);
    });

    it('records a sign-in request for an address with no member as ignored', async function () {
      await requestEmail({ email: 'nobody@example.com', emailType: 'signin' });

      expect(starts()).toMatchObject([
        {
          event: { outcome: 'success' },
          labels: { type: 'signin', result: 'ignored', reason: 'member_not_found' },
        },
      ]);
    });

    it('records a request that fills the honeypot as ignored', async function () {
      sinon.stub(logging, 'warn');

      await requestEmail({ email: MEMBER, emailType: 'signin', honeypot: 'filled' });

      expect(starts()).toMatchObject([
        { event: { outcome: 'success' }, labels: { result: 'ignored', reason: 'honeypot' } },
      ]);
    });

    it('records an email Ghost fails to send as a failure', async function () {
      sinon.stub(logging, 'error');
      sinon
        .stub(mailService.GhostMailer.prototype, 'send')
        .rejects(new Error('Mail server unreachable'));

      await requestEmail({ email: MEMBER, emailType: 'signin' }, 500);

      expect(starts()).toMatchObject([
        { event: { outcome: 'failure' }, error: { type: 'Error' }, labels: { type: 'signin' } },
      ]);
    });
  });

  describe('one-time codes Ghost turns down', function () {
    it('counts a verification without a code as refused', async function () {
      await verifyCode({}, 400);

      expect(verifications()).toMatchObject([codeRefused('otc_missing')]);
    });

    it('counts a wrong code as refused', async function () {
      const { otcRef, otc } = await requestCode();
      await verifyCode({ otcRef, otc: otc === '000000' ? '000001' : '000000' }, 400);

      expect(verifications()).toMatchObject([codeRefused('otc_invalid')]);
    });

    it('counts a code for a sign-in Ghost does not know as refused', async function () {
      await verifyCode({ otcRef: 'c3a4c1f2-0000-4000-8000-000000000000', otc: '123456' }, 400);

      expect(verifications()).toMatchObject([codeRefused('otc_invalid')]);
    });

    it('counts nothing for a verification Ghost fails', async function () {
      sinon.stub(logging, 'error');
      sinon
        .stub(SingleUseTokenProvider.prototype, 'getTokenByRef')
        .rejects(new Error('Lookup failed'));

      await verifyCode({ otcRef: 'ref', otc: '123456' }, 500);

      expect(verifications()).toEqual([]);
    });
  });

  describe('requests without a valid integrity token', function () {
    beforeEach(function () {
      sinon.stub(logging, 'warn');
    });

    it('counts a request without an integrity token', async function () {
      await requestEmail({ email: MEMBER, emailType: 'signin', integrityToken: undefined }, 400);

      expect(integrityRefusals()).toMatchObject([integrityRefused('missing')]);
      expect(starts()).toEqual([]);
    });

    it('counts a request with an integrity token Ghost did not issue', async function () {
      await verifyCode({ otcRef: 'ref', otc: '123456', integrityToken: 'forged' }, 400);

      expect(integrityRefusals()).toMatchObject([integrityRefused('invalid')]);
      expect(verifications()).toEqual([]);
    });

    it('counts nothing for a request with a valid integrity token', async function () {
      await requestEmail({ email: MEMBER, emailType: 'signin' });

      expect(integrityRefusals()).toEqual([]);
    });
  });
});
