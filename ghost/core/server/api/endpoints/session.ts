import type { Frame } from '@tryghost/api-framework';
import type { NextFunction, Request, Response } from 'express';
import * as errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import type { SpamPrevention } from '../../web/shared/middleware/api/spam-prevention';
import urlUtils from '../../../shared/url-utils';
import { getBetterAuth } from '../../../legacy-registry/better-auth';

const models = require('../../models');
const auth = require('../../auth');
const api = require('./index');
const spamPrevention: SpamPrevention = require('../../web/shared/middleware/api/spam-prevention');

// Chosen once at load, as in auth/authenticate.ts
const isBetterAuth = auth.isBetterAuth;

type BetterAuthSession = ReturnType<
  typeof import('../../auth/better-auth/session-controller').createSessionController
>;

// Better Auth loads only under its engine
let betterAuthSession: BetterAuthSession | undefined;
function getBetterAuthSession(): BetterAuthSession {
  if (!betterAuthSession) {
    const { createSessionController } = require('../../auth/better-auth/session-controller');

    betterAuthSession = createSessionController({
      getAuth: () => getBetterAuth().api,
      getOriginOfRequest: auth.session.getOriginOfRequest,
      getAdminOrigin: () => urlUtils.getAdminOrigin(),
      resetUserLogin: (req: Request) => spamPrevention.userLogin().resetRequest(req),
    }) as BetterAuthSession;
  }
  return betterAuthSession;
}

const messages = {
  accessDenied: 'Access Denied.',
};

type SessionFrame = Frame<{ data: { username?: string; password?: string; token?: string } }>;

type SessionRequest = Request & { user?: unknown; skipVerification?: boolean };

type SessionMiddleware = (req: SessionRequest, res: Response, next: NextFunction) => unknown;

// Its methods are single functions, which the pipeline runs with none of its stages, only the
// refusal of apps on methods that check no standard permission
const controller = {
  docName: 'session',

  add(frame: SessionFrame): Promise<SessionMiddleware> {
    const object = frame.data;

    if (!object || !object.username || !object.password) {
      return Promise.reject(
        new errors.UnauthorizedError({
          message: tpl(messages.accessDenied),
        }),
      );
    }

    if (isBetterAuth) {
      const credentials = {
        email: object.username,
        password: object.password,
        token: typeof object.token === 'string' ? object.token : undefined,
      };
      return Promise.resolve(function betterAuthSignInMw(
        req: Request,
        res: Response,
        next: NextFunction,
      ) {
        getBetterAuthSession().signIn(req, res, next, credentials);
      });
    }

    let skipVerification = false;

    return models.User.getByEmail(object.username)
      .then((user: { hasLoggedIn(): boolean } | null) => {
        if (user && !user.hasLoggedIn()) {
          skipVerification = true;
        }

        return models.User.check({
          email: object.username,
          password: object.password,
        });
      })
      .then((user: unknown) => {
        return Promise.resolve(function sessionMiddleware(
          req: SessionRequest,
          res: Response,
          next: NextFunction,
        ) {
          return spamPrevention
            .userLogin()
            .resetRequest(req)
            .then(() => {
              req.user = user;
              req.skipVerification = skipVerification;

              auth.session.createSession(req, res, next);
            }, next);
        });
      })
      .catch(async (err: Error & { errorType?: string }) => {
        if (!errors.utils.isGhostError(err)) {
          throw new errors.UnauthorizedError({
            message: tpl(messages.accessDenied),
            err,
          });
        }

        if (err.errorType === 'PasswordResetRequiredError') {
          await api.authentication.generateResetToken(
            {
              password_reset: [
                {
                  email: object.username,
                },
              ],
            },
            frame.options.context,
          );
        }

        throw err;
      });
  },
  delete(): Promise<SessionMiddleware> {
    if (isBetterAuth) {
      return Promise.resolve(function betterAuthSignOutMw(
        req: Request,
        res: Response,
        next: NextFunction,
      ) {
        getBetterAuthSession().signOut(req, res, next);
      });
    }

    return Promise.resolve(function logoutSessionMw(
      req: Request,
      res: Response,
      next: NextFunction,
    ) {
      auth.session.logout(req, res, next);
    });
  },
  sendVerification(): Promise<SessionMiddleware> {
    if (isBetterAuth) {
      return Promise.resolve(function betterAuthSendVerificationMw(
        req: Request,
        res: Response,
        next: NextFunction,
      ) {
        getBetterAuthSession().sendVerification(req, res, next);
      });
    }

    return Promise.resolve(function sendAuthCodeMw(
      req: Request,
      res: Response,
      next: NextFunction,
    ) {
      auth.session.sendAuthCode(req, res, next);
    });
  },
  verify(): Promise<SessionMiddleware> {
    if (isBetterAuth) {
      return Promise.resolve(function betterAuthVerifyMw(
        req: Request,
        res: Response,
        next: NextFunction,
      ) {
        getBetterAuthSession().verify(req, res, next);
      });
    }

    return Promise.resolve(function verifyAuthCodeMw(
      req: Request,
      res: Response,
      next: NextFunction,
    ) {
      auth.session.verifyAuthCode(req, res, next);
    });
  },
};

// module.exports (not export): api/endpoints/index.js loads controllers via require().
module.exports = controller;
