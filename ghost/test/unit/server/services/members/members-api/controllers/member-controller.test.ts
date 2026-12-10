import assert from 'node:assert/strict';
import sinon from 'sinon';
// @ts-expect-error This module lacks type definitions.
import MemberController from '../../../../../../../core/server/services/members/members-api/controllers/member-controller';
import { createTracer } from '../../../../../../../core/server/lib/tracing/create-tracer';
import { membersTracking } from '../../../../../../../core/server/services/members/tracking';

const tracking = membersTracking({
  tracer: createTracer({ transport: { metric: async () => null }, logging: { error() {} } }),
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

    it('returns a non-cacheable payment action for an opted-in plan change', async function () {
      const payment = {
        status: 'requires_action',
        clientSecret: 'fixture_secret',
        publicKey: 'pk_test_fixture',
        priceId: 'price_next',
      };
      const updateSubscription = sinon.stub().resolves(payment);
      const controller = new MemberController({
        tracking,
        memberRepository: { updateSubscription },
        tokenService: { decodeToken: sinon.fake.resolves({ sub: 'member@example.com' }) },
        tiersService: { api: { read: sinon.fake.resolves({ status: 'active' }) } },
        paymentsService: { getPriceForTierCadence: sinon.fake.resolves({ id: 'price_next' }) },
      });
      const res = { writeHead: sinon.spy(), end: sinon.spy() };

      await controller.updateSubscription(
        {
          body: {
            identity: 'fixture',
            tierId: 'tier_next',
            cadence: 'month',
            handle_payment: true,
          },
          params: { id: 'sub_fixture' },
        },
        res,
      );

      sinon.assert.calledOnceWithExactly(updateSubscription, {
        email: 'member@example.com',
        subscription: {
          subscription_id: 'sub_fixture',
          price: 'price_next',
          paymentBehavior: 'pending_if_incomplete',
        },
      });
      sinon.assert.calledOnceWithExactly(res.writeHead, 200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      assert.deepEqual(JSON.parse(res.end.firstCall.args[0]), payment);
    });

    it('Does not update a subscription plan via tierId/cadence branch if the Tier is not active', async function () {
      const tokenService = {
        decodeToken: sinon.fake.resolves({ sub: 'fake@email.com' }),
      };

      const memberRepository = {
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
});
