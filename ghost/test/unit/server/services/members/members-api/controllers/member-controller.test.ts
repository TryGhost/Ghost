import assert from 'node:assert/strict';
import sinon from 'sinon';
// @ts-expect-error This module lacks type definitions.
import MemberController from '../../../../../../../core/server/services/members/members-api/controllers/member-controller';
import { createMeter } from '../../../../../../../core/server/lib/tracing/create-meter';
import { createTracer } from '../../../../../../../core/server/lib/tracing/create-tracer';
import { membersTracking } from '../../../../../../../core/server/services/members/tracking';
import { stripeRefusalOf } from '../../../../../../../core/server/services/stripe/stripe-refusals';

const shipNothing = { transport: { metric: async () => null }, logging: { error() {} } };
const tracking = membersTracking({
  tracer: createTracer(shipNothing),
  meter: createMeter(shipNothing),
  stripeRefusalOf,
});

describe('MemberController', function () {
  describe('updateSubscription', function () {
    it('Updates a subscriptions plan via the member repository if the Tier is active', async function () {
      const tokenService = {
        decodeToken: sinon.fake.resolves({ sub: 'fake@email.com' }),
      };
      const StripePrice = {
        findOne: sinon.fake.returns({
          id: 'plan_id',
          stripe_price_id: 'stripe_price_id',
          get: () => {
            return 'stripe_price_id';
          },
        }),
      };

      const memberRepository = {
        getByToken: sinon.fake.resolves({ get: () => 'fake@email.com' }),
        updateSubscription: sinon
          .mock('updateSubscription')
          .once()
          .withArgs({
            email: 'fake@email.com',
            subscription: {
              subscription_id: 'subscription_id',
              price: 'stripe_price_id',
            },
          }),
      };

      const tier = {
        id: 'whatever',
        status: 'active',
      };

      const price = {
        id: 'stripe_price_id',
      };

      const tiersService = {
        api: {
          read: sinon.fake.resolves(tier),
        },
      };

      const paymentsService = {
        getPriceForTierCadence: sinon.fake.resolves(price),
      };

      const productRepository = {
        get: sinon.fake.resolves({
          get() {
            return true;
          },
        }),
      };

      const controller = new MemberController({
        tracking,
        memberRepository,
        productRepository,
        tiersService,
        paymentsService,
        StripePrice,
        tokenService,
      });

      const req = {
        body: {
          identity: 'token',
          tierId: 'tier_id',
          cadence: 'yearly',
        },
        params: {
          id: 'subscription_id',
        },
      };
      const res = {
        writeHead() {},
        end() {},
      };

      await controller.updateSubscription(req, res);

      memberRepository.updateSubscription.verify();
    });

    describe('a change of plan', function () {
      /** A controller changing plan to an active tier, whose repository answers with `pendingPayment`. */
      function changingPlan(pendingPayment: object | null) {
        return new MemberController({
          tracking,
          memberRepository: {
            getByToken: sinon.fake.resolves({ get: () => 'fake@email.com' }),
            updateSubscription: sinon.fake.resolves(pendingPayment),
          },
          tiersService: { api: { read: sinon.fake.resolves({ id: 'tier_id', status: 'active' }) } },
          paymentsService: {
            getPriceForTierCadence: sinon.fake.resolves({ id: 'stripe_price_id' }),
          },
        });
      }

      /** What the controller answers the member's change of plan with. */
      async function answerTo(controller: InstanceType<typeof MemberController>) {
        const res = { writeHead: sinon.fake(), end: sinon.fake() };
        await controller.updateSubscription(
          {
            body: { identity: 'token', tierId: 'tier_id', cadence: 'month' },
            params: { id: 'subscription_id' },
          },
          res,
        );
        return { status: res.writeHead.getCall(0).args[0], body: res.end.getCall(0).args[0] };
      }

      it('answers with no content once the plan has changed', async function () {
        assert.deepEqual(await answerTo(changingPlan(null)), { status: 204, body: undefined });
      });

      it('answers with the payment the change waits on, for the member to complete', async function () {
        const pendingPayment = {
          status: 'requires_action',
          clientSecret: 'pi_123_secret_456',
          publicKey: 'pk_test_123',
        };

        const { status, body } = await answerTo(changingPlan(pendingPayment));

        assert.equal(status, 200);
        assert.deepEqual(JSON.parse(body), { pendingPayment });
      });
    });

    it('Does not update a subscription when no member is stored under the token address', async function () {
      // getByToken returns null when only the database collation matches the token's address
      const memberRepository = {
        getByToken: sinon.fake.resolves(null),
        updateSubscription: sinon.mock('updateSubscription').never(),
      };

      const controller = new MemberController({
        tracking,
        memberRepository,
      });

      const req = {
        body: {
          identity: 'token',
          cancel_at_period_end: true,
        },
        params: {
          id: 'subscription_id',
        },
      };
      const res = {
        writeHead: sinon.fake(),
        end: sinon.fake(),
      };

      await controller.updateSubscription(req, res);

      memberRepository.updateSubscription.verify();
      sinon.assert.calledOnce(res.writeHead);
      sinon.assert.calledWith(res.writeHead, 400);
    });

    it('Does not update a subscription plan via tierId/cadence branch if the Tier is not active', async function () {
      const tokenService = {
        decodeToken: sinon.fake.resolves({ sub: 'fake@email.com' }),
      };

      const memberRepository = {
        getByToken: sinon.fake.resolves({ get: () => 'fake@email.com' }),
        updateSubscription: sinon.mock('updateSubscription').never(),
      };

      const tier = {
        id: 'whatever',
        status: 'archived',
      };

      const tiersService = {
        api: {
          read: sinon.fake.resolves(tier),
        },
      };

      const controller = new MemberController({
        tracking,
        memberRepository,
        tiersService,
        tokenService,
      });

      const req = {
        body: {
          identity: 'token',
          tierId: 'tier_id',
          cadence: 'yearly',
        },
        params: {
          id: 'subscription_id',
        },
      };
      const res = {
        writeHead: sinon.fake(),
        end: sinon.fake(),
      };

      await controller.updateSubscription(req, res);

      memberRepository.updateSubscription.verify();
      sinon.assert.calledOnceWithExactly(res.writeHead, 403);
      sinon.assert.calledOnceWithExactly(res.end, 'Tier is archived.');
    });

    it('Does not update a subscription plan via tierId/cadence branch if the Tier is not found', async function () {
      const tokenService = {
        decodeToken: sinon.fake.resolves({ sub: 'fake@email.com' }),
      };

      const memberRepository = {
        getByToken: sinon.fake.resolves({ get: () => 'fake@email.com' }),
        updateSubscription: sinon.mock('updateSubscription').never(),
      };

      const tiersService = {
        api: {
          read: sinon.fake.resolves(undefined),
        },
      };

      const controller = new MemberController({
        tracking,
        memberRepository,
        tiersService,
        tokenService,
      });

      const req = {
        body: {
          identity: 'token',
          tierId: 'tier_id',
          cadence: 'yearly',
        },
        params: {
          id: 'subscription_id',
        },
      };
      const res = {
        writeHead: sinon.fake(),
        end: sinon.fake(),
      };

      await controller.updateSubscription(req, res);

      memberRepository.updateSubscription.verify();
      sinon.assert.calledOnceWithExactly(res.writeHead, 404);
      sinon.assert.calledOnceWithExactly(res.end, 'Not Found.');
    });

    it('Does not a subscriptions plan via the member repository if the Tier is not active', async function () {
      const tokenService = {
        decodeToken: sinon.fake.resolves({ sub: 'fake@email.com' }),
      };
      const StripePrice = {
        findOne: sinon.fake.returns({
          id: 'plan_id',
          stripe_price_id: 'stripe_price_id',
          get: () => {
            return 'stripe_price_id';
          },
        }),
      };

      const memberRepository = {
        getByToken: sinon.fake.resolves({ get: () => 'fake@email.com' }),
        updateSubscription: sinon.mock('updateSubscription').never(),
      };

      const productRepository = {
        get: sinon.fake.resolves({
          get() {
            return false;
          },
        }),
      };

      const controller = new MemberController({
        tracking,
        memberRepository,
        productRepository,
        StripePrice,
        tokenService,
      });

      const req = {
        body: {
          identity: 'token',
          priceId: 'plan_name',
        },
        params: {
          id: 'subscription_id',
        },
      };
      const res = {
        writeHead() {},
        end() {},
      };

      await controller.updateSubscription(req, res);

      memberRepository.updateSubscription.verify();
    });

    it('Updates a subscriptions cancel_at_period_end via the member repository', async function () {
      const tokenService = {
        decodeToken: sinon.fake.resolves({ sub: 'fake@email.com' }),
      };
      const stripePlansService = {
        getPlan: sinon.fake.returns({ id: 'plan_id' }),
      };

      const memberRepository = {
        getByToken: sinon.fake.resolves({ get: () => 'fake@email.com' }),
        updateSubscription: sinon
          .mock('updateSubscription')
          .once()
          .withArgs({
            email: 'fake@email.com',
            subscription: {
              subscription_id: 'subscription_id',
              cancellationReason: 'For reasonable reasons',
              cancel_at_period_end: true,
            },
          }),
      };

      const controller = new MemberController({
        tracking,
        memberRepository,
        stripePlansService,
        tokenService,
      });

      const req = {
        body: {
          identity: 'token',
          cancel_at_period_end: true,
          cancellation_reason: 'For reasonable reasons',
        },
        params: {
          id: 'subscription_id',
        },
      };
      const res = {
        writeHead() {},
        end() {},
      };

      await controller.updateSubscription(req, res);

      memberRepository.updateSubscription.verify();
    });

    describe('smart_cancel', function () {
      it('Updates a paid subscriptions cancel_at_period_end via the member repository', async function () {
        const tokenService = {
          decodeToken: sinon.fake.resolves({ sub: 'fake@email.com' }),
        };
        const stripePlansService = {
          getPlan: sinon.fake.returns({ id: 'plan_id' }),
        };

        const memberRepository = {
          getByToken: sinon.fake.resolves({ get: () => 'fake@email.com' }),
          updateSubscription: sinon
            .mock('updateSubscription')
            .once()
            .withArgs({
              email: 'fake@email.com',
              subscription: {
                subscription_id: 'subscription_id',
                cancellationReason: 'For reasonable reasons',
                cancel_at_period_end: true,
              },
            }),
          getSubscription: sinon.fake.resolves({
            status: 'active',
          }),
        };

        const controller = new MemberController({
          tracking,
          memberRepository,
          stripePlansService,
          tokenService,
        });

        const req = {
          body: {
            identity: 'token',
            smart_cancel: true,
            cancellation_reason: 'For reasonable reasons',
          },
          params: {
            id: 'subscription_id',
          },
        };
        const res = {
          writeHead() {},
          end() {},
        };

        await controller.updateSubscription(req, res);

        memberRepository.updateSubscription.verify();
      });

      it('Cancels an unpaid subscription via the member repository', async function () {
        const tokenService = {
          decodeToken: sinon.fake.resolves({ sub: 'fake@email.com' }),
        };
        const stripePlansService = {
          getPlan: sinon.fake.returns({ id: 'plan_id' }),
        };

        const memberRepository = {
          getByToken: sinon.fake.resolves({ get: () => 'fake@email.com' }),
          updateSubscription: sinon.fake(),
          cancelSubscription: sinon
            .mock('cancelSubscription')
            .once()
            .withArgs({
              email: 'fake@email.com',
              subscription: {
                subscription_id: 'subscription_id',
                cancellationReason: 'For reasonable reasons',
              },
            }),
          getSubscription: sinon.fake.resolves({
            status: 'unpaid',
          }),
        };

        const controller = new MemberController({
          tracking,
          memberRepository,
          stripePlansService,
          tokenService,
        });

        const req = {
          body: {
            identity: 'token',
            smart_cancel: true,
            cancellation_reason: 'For reasonable reasons',
          },
          params: {
            id: 'subscription_id',
          },
        };
        const res = {
          writeHead() {},
          end() {},
        };

        await controller.updateSubscription(req, res);

        memberRepository.cancelSubscription.verify();
      });
    });
  });

  describe('updateEmailAddress', function () {
    const member = { id: 'member_1', get: () => 'jamie@example.com' };

    function buildController(existing: { id: string } | null, blockedEmailDomains: string[] = []) {
      const memberRepository = {
        getByToken: sinon.fake.resolves(member),
        // Finds members by the database collation, which ignores case and accents
        get: sinon.fake.resolves(existing),
      };
      const sendEmailWithMagicLink = sinon.fake.resolves(undefined);
      const controller = new MemberController({
        tracking,
        memberRepository,
        sendEmailWithMagicLink,
        settingsCache: { get: () => blockedEmailDomains },
      });
      const res = { writeHead: sinon.fake(), end: sinon.fake() };
      return { controller, memberRepository, sendEmailWithMagicLink, res };
    }

    it('sends no confirmation link for an address another member holds under another spelling', async function () {
      const { controller, memberRepository, sendEmailWithMagicLink, res } = buildController({
        id: 'member_2',
      });

      await controller.updateEmailAddress(
        { body: { identity: 'token', email: 'jámie-other@example.com' } },
        res,
      );

      sinon.assert.calledOnceWithExactly(memberRepository.get, {
        email: 'jámie-other@example.com',
      });
      sinon.assert.notCalled(sendEmailWithMagicLink);
      sinon.assert.calledOnceWithExactly(res.writeHead, 201);
    });

    it('sends the confirmation link for an address no member holds', async function () {
      const { controller, sendEmailWithMagicLink, res } = buildController(null);

      await controller.updateEmailAddress(
        { body: { identity: 'token', email: 'jamie-new@example.com' } },
        res,
      );

      sinon.assert.calledOnce(sendEmailWithMagicLink);
      const args = sendEmailWithMagicLink.firstCall.args[0];
      sinon.assert.match(args, {
        email: 'jamie-new@example.com',
        tokenData: { oldEmail: 'jamie@example.com' },
        requestedType: 'updateEmail',
      });
      sinon.assert.calledOnceWithExactly(res.writeHead, 201);
    });

    it('sends the confirmation link when the member changes the case of their own address', async function () {
      const { controller, sendEmailWithMagicLink, res } = buildController({ id: 'member_1' });

      await controller.updateEmailAddress(
        { body: { identity: 'token', email: 'Jamie@Example.com' } },
        res,
      );

      sinon.assert.calledOnce(sendEmailWithMagicLink);
      sinon.assert.calledOnceWithExactly(res.writeHead, 201);
    });

    // The em space passes the email check, but sending trims it.
    it('sends the confirmation link for the trimmed email', async function () {
      const { controller, memberRepository, sendEmailWithMagicLink, res } = buildController(null);

      await controller.updateEmailAddress(
        { body: { identity: 'token', email: '\u2003jamie-new@example.com' } },
        res,
      );

      sinon.assert.calledOnceWithExactly(memberRepository.get, { email: 'jamie-new@example.com' });
      sinon.assert.calledOnce(sendEmailWithMagicLink);
      assert.equal(sendEmailWithMagicLink.firstCall.args[0].email, 'jamie-new@example.com');
      sinon.assert.calledOnceWithExactly(res.writeHead, 201);
    });

    it('checks the blocked domains against the trimmed email', async function () {
      const { controller, sendEmailWithMagicLink, res } = buildController(null, ['blocked.com']);

      await assert.rejects(
        () =>
          controller.updateEmailAddress(
            { body: { identity: 'token', email: '\u2003new@blocked.com\u2003' } },
            res,
          ),
        { message: 'Memberships from this email domain are currently restricted.' },
      );
      sinon.assert.notCalled(sendEmailWithMagicLink);
    });
  });
});
