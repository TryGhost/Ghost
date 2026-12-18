import assert from 'node:assert/strict';
import sinon from 'sinon';
import { UnauthorizedError, ValidationError } from '@tryghost/errors';

// @ts-expect-error This module lacks type definitions.
import models = require('../../../../core/server/models');
// @ts-expect-error This module lacks type definitions.
import sessionController from '../../../../core/server/api/endpoints/session';
import type sessionMiddlewareType from '../../../../core/server/auth/session';

// require(), not import: the stubs must patch the instance the controller loads
const sessionServiceMiddleware: typeof sessionMiddlewareType =
  require('../../../../core/server/auth/session').default;
const spamPrevention = require('../../../../core/server/web/shared/middleware/api/spam-prevention');
const api = require('../../../../core/server/api/endpoints');

/**
 * Stubs the userLogin limiter's resetRequest, resolving or rejecting with
 * `error`, and the userLoginEmail limiter's, which always resolves.
 */
const stubLoginReset = (error?: Error) => {
  const resetRequest = error ? sinon.stub().rejects(error) : sinon.stub().resolves();
  sinon.stub(spamPrevention, 'userLogin').returns({ resetRequest });
  const emailResetRequest = sinon.stub().resolves();
  sinon.stub(spamPrevention, 'userLoginEmail').returns({ resetRequest: emailResetRequest });
  return Object.assign(resetRequest, { emailResetRequest });
};

type TestRequest = {
  user?: unknown;
  skipVerification?: boolean;
};

type SessionMiddleware = (
  req: unknown,
  res: unknown,
  next: (error?: unknown) => unknown,
) => unknown;

describe('Session controller', function () {
  afterEach(function () {
    sinon.restore();
  });

  it('exports an add method', function () {
    assert.equal(typeof sessionController.add, 'function');
  });
  it('exports an delete method', function () {
    assert.equal(typeof sessionController.delete, 'function');
  });

  describe('#add', function () {
    it('throws an UnauthorizedError if the object is missing a username and password', function () {
      return sessionController.add({}).then(
        () => {
          assert.fail('session.add did not throw');
        },
        (err: unknown) => {
          assert.equal(err instanceof UnauthorizedError, true);
        },
      );
    });

    it('it checks the username and password and throws UnauthorizedError if it fails', function () {
      sinon.stub(models.User, 'check').rejects(new Error());

      return sessionController
        .add(
          {
            username: 'freddy@vodafone.com',
            password: 'qu33nRul35',
          },
          {},
        )
        .then(
          () => {
            assert.fail('session.add did not throw');
          },
          (err: unknown) => {
            assert.equal(err instanceof UnauthorizedError, true);
          },
        );
    });

    it('it returns a function that resets the login limiter for the request, sets req.user and calls createSession if the check works', function () {
      const fakeReq: TestRequest = {};
      const resetRequest = stubLoginReset();
      const fakeRes = {};
      const fakeNext = () => {};
      const fakeUser = models.User.forge({});
      sinon.stub(models.User, 'check').resolves(fakeUser);
      sinon.stub(models.User, 'getByEmail').resolves(fakeUser);

      const createSessionStub = sinon.stub(sessionServiceMiddleware, 'createSession');

      return sessionController
        .add({
          data: {
            username: 'freddy@vodafone.com',
            password: 'qu33nRul35',
          },
        })
        .then((fn: SessionMiddleware) => {
          return fn(fakeReq, fakeRes, fakeNext);
        })
        .then(function () {
          sinon.assert.calledOnceWithExactly(resetRequest, fakeReq);
          sinon.assert.calledOnceWithExactly(resetRequest.emailResetRequest, fakeReq);

          const createSessionStubCall = createSessionStub.getCall(0);
          assert.equal(fakeReq.user, fakeUser);
          assert.equal(createSessionStubCall.args[0], fakeReq);
          assert.equal(createSessionStubCall.args[1], fakeRes);
          assert.equal(createSessionStubCall.args[2], fakeNext);
        });
    });

    it('emails a locked user a reset link without changing the sign-in failure', async function () {
      const lockedUser = models.User.forge({ status: 'locked', email: 'locked@example.com' });
      sinon.stub(models.User, 'getByEmail').resolves(lockedUser);
      const credentialsError = new ValidationError({
        message: 'Your email or password is incorrect.',
      });
      sinon.stub(models.User, 'check').rejects(credentialsError);
      // Held pending so the test fails if sign-in waits for the reset email
      let releaseReset = () => {};
      const resetPending = new Promise<void>((resolve) => {
        releaseReset = resolve;
      });
      const generateResetToken = sinon
        .stub(api.authentication, 'generateResetToken')
        .returns(resetPending);

      try {
        await assert.rejects(
          sessionController.add({
            data: { username: 'locked@example.com', password: 'wrong password' },
            options: { context: {} },
          }),
          (err: unknown) => err === credentialsError,
        );

        sinon.assert.calledOnceWithMatch(generateResetToken, {
          password_reset: [{ email: 'locked@example.com' }],
        });
      } finally {
        releaseReset();
      }
    });

    it('it returns a function that resets the login limiter for the request and calls next if reset errors', function () {
      const resetError = new Error();
      const fakeReq: TestRequest = {};
      const resetRequest = stubLoginReset(resetError);
      const fakeRes = {};
      const fakeNext = sinon.stub();
      const fakeUser = models.User.forge({});
      sinon.stub(models.User, 'check').resolves(fakeUser);
      sinon.stub(models.User, 'getByEmail').resolves(fakeUser);

      sinon.stub(sessionServiceMiddleware, 'createSession');

      return sessionController
        .add({
          data: {
            username: 'freddy@vodafone.com',
            password: 'qu33nRul35',
          },
        })
        .then((fn: SessionMiddleware) => {
          return fn(fakeReq, fakeRes, fakeNext);
        })
        .then(function () {
          sinon.assert.calledOnceWithExactly(resetRequest, fakeReq);
          sinon.assert.calledOnce(fakeNext);
          assert.equal(fakeNext.args[0][0], resetError);
        });
    });

    it('it creates a verified session when the user has not logged in before', function () {
      const fakeReq: TestRequest = {};
      const resetRequest = stubLoginReset();
      const fakeRes = {};
      const fakeNext = () => {};
      const fakeUser = models.User.forge({});
      sinon.stub(models.User, 'check').resolves(fakeUser);
      sinon.stub(models.User, 'getByEmail').resolves(fakeUser);

      const createSessionStub = sinon.stub(sessionServiceMiddleware, 'createSession');

      return sessionController
        .add({
          data: {
            username: 'freddy@vodafone.com',
            password: 'qu33nRul35',
          },
        })
        .then((fn: SessionMiddleware) => {
          return fn(fakeReq, fakeRes, fakeNext);
        })
        .then(function () {
          sinon.assert.calledOnceWithExactly(resetRequest, fakeReq);

          const createSessionStubCall = createSessionStub.getCall(0);
          assert.equal(fakeReq.user, fakeUser);
          assert.equal(createSessionStubCall.args[0], fakeReq);
          assert.equal(createSessionStubCall.args[1], fakeRes);
          assert.equal(createSessionStubCall.args[2], fakeNext);

          assert.equal(fakeReq.skipVerification, true);
        });
    });

    it('it creates a non-verified session when the user has logged in before', function () {
      const fakeReq: TestRequest = {};
      const resetRequest = stubLoginReset();
      const fakeRes = {};
      const fakeNext = () => {};
      const fakeUser = models.User.forge({ last_seen: new Date() });
      sinon.stub(models.User, 'check').resolves(fakeUser);
      sinon.stub(models.User, 'getByEmail').resolves(fakeUser);

      const createSessionStub = sinon.stub(sessionServiceMiddleware, 'createSession');

      return sessionController
        .add({
          data: {
            username: 'freddy@vodafone.com',
            password: 'qu33nRul35',
          },
        })
        .then((fn: SessionMiddleware) => {
          return fn(fakeReq, fakeRes, fakeNext);
        })
        .then(function () {
          sinon.assert.calledOnceWithExactly(resetRequest, fakeReq);

          const createSessionStubCall = createSessionStub.getCall(0);
          assert.equal(fakeReq.user, fakeUser);
          assert.equal(createSessionStubCall.args[0], fakeReq);
          assert.equal(createSessionStubCall.args[1], fakeRes);
          assert.equal(createSessionStubCall.args[2], fakeNext);

          assert.equal(fakeReq.skipVerification, false);
        });
    });
  });

  describe('#delete', function () {
    it('returns a function that calls destroySession', function () {
      const fakeReq = {};
      const fakeRes = {};
      const fakeNext = () => {};
      const logoutSessionStub = sinon.stub(sessionServiceMiddleware, 'logout');

      return sessionController
        .delete()
        .then((fn: SessionMiddleware) => {
          return fn(fakeReq, fakeRes, fakeNext);
        })
        .then(function () {
          const destroySessionStubCall = logoutSessionStub.getCall(0);
          assert.equal(destroySessionStubCall.args[0], fakeReq);
          assert.equal(destroySessionStubCall.args[1], fakeRes);
          assert.equal(destroySessionStubCall.args[2], fakeNext);
        });
    });
  });
});
