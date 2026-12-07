const assert = require('node:assert/strict');
const sinon = require('sinon');
const MembersAPI = require('../../../../../../core/server/services/members/members-api/members-api');
const MagicLink = require('../../../../../../core/server/lib/magic-link/magic-link');
const MemberRepository = require('../../../../../../core/server/services/members/members-api/repositories/member-repository');
const MemberBREADService = require('../../../../../../core/server/services/members/members-api/services/member-bread-service');
const DomainEvents = require('@tryghost/domain-events');
const { staticSigningKeys } = require('../../../../../utils/signing-keys');

describe('MembersAPI', function () {
  const privateKey =
    '-----BEGIN RSA PRIVATE KEY-----\nMIICWwIBAAKBgQCea7oriNoFgxnY/JgFDpNRlxLMVIapfoMQTCJMWkH9pDYoAq/8GF6q0yTd\nn5+AS7TGasCjgNGW6miEbBDBaQy8hS8hWqhaRKY6Sy8/11KyAC8y5cs+QW4dFY2JvnXO6UpE\nFaTtHR7oAtTSZJ9D9i/FN+2wAoO/4193Leoqqw1dJwIDAQABAoGAeqejo5M4Yi4n9AVV2gx3\n6SLTrhn/jPljllmr8HutPilGuOGjycZAfXguwdyVjKqQ01LRxYW2QGdK9sQIkQa5kXjzTtLa\ndtHYcplk0rTTsdjbvZ31AKNTNYn5s+PhGGb0Gc9n8co18K75ol8VPG8lpXjUUCWsb2xcV7wA\nQuHkOukCQQD7TluL8I4tHXzREIW3OZeLTyRlPEIn5cDdPPEIHrAIu4WJ50zAbkMH7W4HBmWf\ntafxSgWcRsdMIZn//wZV3goLAkEAoWE6/LgKgowSouIjbRdekw7QPZMvN2LUV0a0GZHpSA2K\nzzyvOsW1dU9EO+WhCpdfoikuxWiPtN+byAe2sbBG1QJALuKgm8wmim488jhV6ig5iMkcLjL+\n2Li5sc0D3xLynr51nJPlsuUfZmQ6qd7cqN5YVeEMiOp/lkmSlLs8sFp7nwJAKEkFWKD4vq4I\n2PBqt4jl6v//q99aIhFhwIe93cQ23+3BgQo9FAbWzXoEJo+kK+itzuVI766ycQyA7uY+DQ1c\nIQJAER3D4lsY5wnE+01eqk8NfF7TO+u4ezWs/rmNyn3hapskgV0xqn+FanXeVJ5K7B3AzabR\na4/tLo88gWEfcow6WQ==\n-----END RSA PRIVATE KEY-----\n';

  let membersAPI;
  let giftRedeem;
  let memberLoginEvent;
  let labsService;
  let tokenData;
  let MemberModel;

  const buildMembersAPI = () => {
    return MembersAPI({
      tokenConfig: {
        issuer: 'ghost',
        signingKeys: staticSigningKeys(privateKey),
      },
      auth: {
        allowSelfSignup: sinon.stub().returns(true),
        getSigninURL: sinon.stub().returns('https://example.com/magic-link'),
        tokenProvider: {},
      },
      mail: {
        transporter: {
          sendMail: sinon.stub().resolves({}),
        },
        getText: sinon.stub().returns('text'),
        getHTML: sinon.stub().returns('<p>html</p>'),
        getSubject: sinon.stub().returns('subject'),
      },
      models: {
        DonationPaymentEvent: {},
        EmailRecipient: {},
        StripeCustomer: {},
        StripeCustomerSubscription: {},
        Member: MemberModel,
        MemberNewsletter: {},
        MemberCancelEvent: {},
        MemberSubscribeEvent: {},
        MemberLoginEvent: memberLoginEvent,
        MemberPaidSubscriptionEvent: {},
        MemberPaymentEvent: {},
        MemberStatusEvent: {},
        MemberProductEvent: {},
        MemberEmailChangeEvent: {},
        MemberCreatedEvent: {},
        SubscriptionCreatedEvent: {},
        MemberLinkClickEvent: {},
        EmailSpamComplaintEvent: {},
        Offer: {},
        OfferRedemption: {},
        StripeProduct: {},
        StripePrice: {},
        Product: {},
        Settings: {},
        Comment: {},
        MemberFeedback: {},
        Automation: {},
        AutomatedEmailRecipient: {},
        Gift: {},
      },
      tiersService: {},
      stripeAPIService: {},
      offersAPI: {},
      labsService,
      newslettersService: {},
      memberAttributionService: {},
      emailSuppressionList: {},
      settingsCache: {
        get: sinon.stub().returns([]),
      },
      sentry: {},
      settingsHelpers: {},
      urlUtils: {},
      commentsService: {},
      senderPolicy: {},
      giftService: {
        service: {
          redeem: giftRedeem,
        },
      },
      metafieldValues: {
        getValuesForMany: sinon.stub().resolves(new Map()),
        planWrite: sinon.stub().resolves([]),
        applyWrite: sinon.stub().resolves(),
      },
    });
  };

  beforeEach(function () {
    sinon.stub(DomainEvents, 'subscribe');
    sinon
      .stub(MagicLink.prototype, 'getDataFromToken')
      .callsFake(async (token, otcVerification) => {
        assert.equal(token, 'magic-token');
        assert.equal(otcVerification, undefined);
        return tokenData;
      });
    sinon.stub(MagicLink.prototype, 'sendMagicLink').resolves();
    sinon.stub(MagicLink.prototype, 'getMagicLink').resolves();
    sinon.stub(MemberRepository.prototype, 'get');
    sinon.stub(MemberRepository.prototype, 'update');
    sinon.stub(MemberRepository.prototype, 'create');
    sinon.stub(MemberBREADService.prototype, 'read');

    tokenData = {
      email: 'jamie@example.com',
      name: 'Jamie Larson',
      labels: [],
      newsletters: undefined,
      attribution: undefined,
      reqIp: undefined,
      type: 'signin',
      giftToken: 'gift-token-123',
    };

    giftRedeem = sinon.stub().resolves();
    memberLoginEvent = {
      add: sinon.stub().resolves(),
    };
    labsService = {
      isSet: sinon.stub().returns(true),
    };
    MemberModel = {
      transaction: sinon.stub().callsFake(async (callback) => {
        return await callback('trx');
      }),
    };

    membersAPI = buildMembersAPI();
  });

  afterEach(function () {
    sinon.restore();
  });

  it('redeems a gift for an existing member during magic link exchange', async function () {
    const existingMember = {
      id: 'member_1',
      email: 'jamie@example.com',
    };

    MemberBREADService.prototype.read.onFirstCall().resolves(existingMember);
    MemberBREADService.prototype.read.onSecondCall().resolves(existingMember);

    const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

    sinon.assert.calledOnceWithExactly(
      MagicLink.prototype.getDataFromToken,
      'magic-token',
      undefined,
    );
    sinon.assert.calledTwice(MemberBREADService.prototype.read);
    sinon.assert.calledWithExactly(
      MemberBREADService.prototype.read.firstCall,
      { email: 'jamie@example.com' },
      { metafieldsFor: null },
    );
    sinon.assert.calledOnceWithExactly(memberLoginEvent.add, { member_id: 'member_1' });
    sinon.assert.calledOnceWithExactly(giftRedeem, {
      token: 'gift-token-123',
      memberId: 'member_1',
    });
    sinon.assert.callOrder(giftRedeem, memberLoginEvent.add);
    assert.equal(result, existingMember);
  });

  it('redeems a gift for a newly created member during magic link exchange', async function () {
    tokenData.type = 'subscribe';

    const createdMember = {
      id: 'member_2',
      email: 'jamie@example.com',
    };

    MemberBREADService.prototype.read.onFirstCall().resolves(null);
    MemberBREADService.prototype.read.onSecondCall().resolves(createdMember);
    MemberRepository.prototype.create.resolves(createdMember);

    const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

    sinon.assert.calledOnce(MemberModel.transaction);
    sinon.assert.calledOnce(MemberRepository.prototype.create);
    assert.equal(MemberRepository.prototype.create.firstCall.args[0].email, 'jamie@example.com');
    assert.equal(MemberRepository.prototype.create.firstCall.args[0].name, 'Jamie Larson');
    assert.equal(MemberRepository.prototype.create.firstCall.args[0].status, 'gift');
    assert.deepEqual(MemberRepository.prototype.create.firstCall.args[1], { transacting: 'trx' });
    sinon.assert.calledOnceWithExactly(giftRedeem, {
      token: 'gift-token-123',
      memberId: 'member_2',
      transacting: 'trx',
      newMember: true,
    });
    sinon.assert.calledOnceWithExactly(memberLoginEvent.add, { member_id: 'member_2' });
    sinon.assert.callOrder(giftRedeem, memberLoginEvent.add);
    assert.equal(result, createdMember);
  });

  it('propagates gift redemption failures during magic link exchange', async function () {
    const existingMember = {
      id: 'member_1',
      email: 'jamie@example.com',
    };
    const redemptionError = new Error('Gift redeem failed');

    MemberBREADService.prototype.read.resolves(existingMember);
    giftRedeem.rejects(redemptionError);

    await assert.rejects(
      () => membersAPI.getMemberDataFromMagicLinkToken('magic-token'),
      (thrown) => thrown === redemptionError,
    );

    sinon.assert.notCalled(memberLoginEvent.add);
    sinon.assert.calledOnceWithExactly(giftRedeem, {
      token: 'gift-token-123',
      memberId: 'member_1',
    });
  });

  describe('addresses that differ from a stored address only in accents', function () {
    // MySQL's collation matches these spellings to the stored member; the stubs do the same.
    const storedMember = { id: 'member_1', email: 'jamie@example.com' };

    beforeEach(function () {
      delete tokenData.giftToken;
      MemberBREADService.prototype.read.resolves(storedMember);
      MemberRepository.prototype.get.resolves({ id: 'member_1' });
    });

    it('does not sign in as the stored member with a sign-in link for another spelling', async function () {
      tokenData.email = 'jámie@example.com';

      const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

      assert.equal(result, null);
      sinon.assert.notCalled(memberLoginEvent.add);
    });

    it('neither signs in nor creates a member with a signup link for another spelling', async function () {
      tokenData.email = 'jámie@example.com';
      tokenData.type = 'signup';

      const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

      assert.equal(result, null);
      sinon.assert.notCalled(memberLoginEvent.add);
      sinon.assert.notCalled(MemberRepository.prototype.create);
      // The address is looked up once
      sinon.assert.calledOnce(MemberBREADService.prototype.read);
      sinon.assert.notCalled(MemberRepository.prototype.get);
    });

    it('signs in with a link for the stored address in another case', async function () {
      tokenData.email = 'Jamie@Example.com';

      const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

      assert.equal(result, storedMember);
      sinon.assert.calledOnceWithExactly(memberLoginEvent.add, { member_id: 'member_1' });
    });

    it('sends a signup link, not a sign-in link, to another spelling', async function () {
      MemberModel.findOne = sinon
        .stub()
        .resolves({ id: 'member_1', get: () => 'jamie@example.com' });
      membersAPI = buildMembersAPI();

      await membersAPI.sendEmailWithMagicLink({
        email: 'jámie@example.com',
        requestedType: 'signup',
      });

      sinon.assert.calledOnce(MagicLink.prototype.sendMagicLink);
      const {
        email,
        type,
        tokenData: sentTokenData,
      } = MagicLink.prototype.sendMagicLink.firstCall.args[0];
      assert.equal(email, 'jámie@example.com');
      assert.equal(type, 'signup');
      assert.equal(sentTokenData.type, 'signup');
    });

    it('sends a sign-in link to the stored address in another case', async function () {
      MemberModel.findOne = sinon
        .stub()
        .resolves({ id: 'member_1', get: () => 'jamie@example.com' });
      membersAPI = buildMembersAPI();

      await membersAPI.sendEmailWithMagicLink({
        email: 'Jamie@example.com',
        requestedType: 'signup',
      });

      assert.equal(MagicLink.prototype.sendMagicLink.firstCall.args[0].type, 'signin');
    });
  });

  // A token made before emails were trimmed can carry an email padded with Unicode spaces.
  describe('a magic link token with a padded email', function () {
    beforeEach(function () {
      tokenData.email = '\u2003jamie@example.com';
      delete tokenData.giftToken;
    });

    it('signs in the member with the trimmed email', async function () {
      const existingMember = { id: 'member_1', email: 'jamie@example.com' };
      MemberBREADService.prototype.read.onFirstCall().resolves(null);
      MemberBREADService.prototype.read.resolves(existingMember);

      const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

      sinon.assert.calledWithExactly(
        MemberBREADService.prototype.read.secondCall,
        { email: 'jamie@example.com' },
        { metafieldsFor: null },
      );
      sinon.assert.notCalled(MemberRepository.prototype.create);
      assert.equal(result, existingMember);
    });

    it('signs in a member saved with the padded email before emails were trimmed', async function () {
      const legacyMember = { id: 'member_1', email: '\u2003jamie@example.com' };
      MemberBREADService.prototype.read.resolves(legacyMember);

      const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

      sinon.assert.calledWithExactly(
        MemberBREADService.prototype.read.firstCall,
        { email: '\u2003jamie@example.com' },
        { metafieldsFor: null },
      );
      sinon.assert.notCalled(MemberRepository.prototype.create);
      assert.equal(result, legacyMember);
    });

    it('creates the member with the trimmed email and reads it back', async function () {
      tokenData.type = 'signup';
      const createdMember = { id: 'member_2', email: 'jamie@example.com' };
      MemberBREADService.prototype.read.onFirstCall().resolves(null);
      MemberBREADService.prototype.read.onSecondCall().resolves(null);
      MemberBREADService.prototype.read.onThirdCall().resolves(createdMember);
      MemberRepository.prototype.create.resolves(createdMember);

      const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

      assert.equal(MemberRepository.prototype.create.firstCall.args[0].email, 'jamie@example.com');
      sinon.assert.calledWithExactly(
        MemberBREADService.prototype.read.thirdCall,
        { email: 'jamie@example.com' },
        { metafieldsFor: null },
      );
      assert.equal(result, createdMember);
    });

    it('changes the email to the trimmed one and reads it back', async function () {
      tokenData.type = 'updateEmail';
      tokenData.oldEmail = 'old@example.com';
      const member = { id: 'member_1', email: 'old@example.com' };
      const changedMember = { id: 'member_1', email: 'jamie@example.com' };
      MemberBREADService.prototype.read.onFirstCall().resolves(member);
      MemberBREADService.prototype.read.onSecondCall().resolves(changedMember);

      const result = await membersAPI.getMemberDataFromMagicLinkToken('magic-token');

      sinon.assert.calledOnceWithExactly(
        MemberRepository.prototype.update,
        { email: 'jamie@example.com' },
        { id: 'member_1' },
      );
      sinon.assert.calledWithExactly(
        MemberBREADService.prototype.read.secondCall,
        { email: 'jamie@example.com' },
        { metafieldsFor: null },
      );
      assert.equal(result, changedMember);
    });

    it('signs nobody in when the token has no email', async function () {
      tokenData.email = undefined;

      assert.equal(await membersAPI.getMemberDataFromMagicLinkToken('magic-token'), null);
      sinon.assert.notCalled(MemberBREADService.prototype.read);
    });
  });

  it('disables email for matching member on handleEmailSuppressed', async function () {
    MemberRepository.prototype.get.resolves({ id: 'member_1' });
    MemberRepository.prototype.update.resolves();

    await membersAPI.handleEmailSuppressed({
      emailAddress: 'jamie@example.com',
      emailId: 'email_1',
      reason: 'bounce',
      timestamp: new Date('2026-01-01T00:00:00.000Z'),
    });

    sinon.assert.calledOnceWithExactly(MemberRepository.prototype.get, {
      email: 'jamie@example.com',
    });
    sinon.assert.calledOnceWithExactly(
      MemberRepository.prototype.update,
      { email_disabled: true },
      { id: 'member_1' },
    );
  });

  it('does nothing on handleEmailSuppressed when no member matches', async function () {
    MemberRepository.prototype.get.resolves(null);

    await membersAPI.handleEmailSuppressed({
      emailAddress: 'missing@example.com',
      emailId: null,
      reason: 'spam',
      timestamp: new Date('2026-01-01T00:00:00.000Z'),
    });

    sinon.assert.calledOnceWithExactly(MemberRepository.prototype.get, {
      email: 'missing@example.com',
    });
    sinon.assert.notCalled(MemberRepository.prototype.update);
  });
});
