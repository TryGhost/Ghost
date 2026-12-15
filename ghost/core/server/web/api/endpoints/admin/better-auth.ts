import { text, type NextFunction, type Request, type Response, type Router } from 'express';
import { toNodeHandler } from 'better-auth/node';
import errors from '@tryghost/errors';
import type { GhostAuth } from '../../../../../../shared/better-auth';
import { setClientIPHeader } from '../../../../auth/better-auth/client-ip';

const express = require('../../../../../shared/express');

// Native routes carry credentials, tokens and WebAuthn assertions, all a few KB
export const BODY_SIZE_LIMIT = 64 * 1024;

/**
 * Better Auth's Node handler reads the body with no size limit, so read it
 * here first. better-call takes the string from `req.body` once the stream is
 * consumed, unchanged whatever its content type.
 */
function readBody(limit: number) {
  const parse = text({ type: () => true, limit });
  return function readBetterAuthBody(req: Request, res: Response, next: NextFunction) {
    parse(req, res, (err?: { type?: string }) => {
      if (err?.type === 'entity.too.large') {
        return next(
          new errors.RequestEntityTooLargeError({ message: 'Request body is too large.' }),
        );
      }
      // An empty string would reach Better Auth as an empty JSON body, which fails to parse
      if (req.body === '') {
        req.body = undefined;
      }
      next(err);
    });
  };
}

/**
 * Better Auth's Node adapter builds the request URL from the raw
 * `X-Forwarded-Proto`, which proxies in a chain each append to
 * (`https,http`), and no URL parses from that. It gets the protocol `trust
 * proxy` resolved instead, as `setClientIPHeader` does for the IP.
 */
function setForwardedProto(req: Request, _res: Response, next: NextFunction) {
  req.headers['x-forwarded-proto'] = req.protocol;
  next();
}

/**
 * Better Auth's handler for Express 4, which ignores a rejected promise and
 * would leave the request hanging; the error handler answers it instead.
 */
function handle(auth: GhostAuth) {
  const handler = toNodeHandler(auth);
  return function betterAuthHandler(req: Request, res: Response, next: NextFunction) {
    handler(req, res).catch(next);
  };
}

/** Serves Better Auth's native routes under `/auth/*`, which Better Auth rate limits itself. */
export function betterAuthRouter(auth: GhostAuth): Router {
  const router: Router = express.Router('admin api better auth');
  router.all(
    '/auth/*',
    setClientIPHeader,
    setForwardedProto,
    readBody(BODY_SIZE_LIMIT),
    handle(auth),
  );
  return router;
}
