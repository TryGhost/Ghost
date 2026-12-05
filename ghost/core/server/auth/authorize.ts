import type { NextFunction, Request, Response } from 'express';
import errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import type { AuthenticatedRequest } from './principal';

type AuthorizeRequest = Request & AuthenticatedRequest & { member?: unknown };

const messages = {
  authorizationFailed: 'Authorization failed',
  missingContentMemberOrIntegration:
    'Unable to determine the authenticated member or integration. Check the supplied Content API Key and ensure cookies are being passed through if member auth is failing.',
};

export function authorizeContentApi(req: AuthorizeRequest, res: Response, next: NextFunction) {
  const hasApiKey = req.api_key && req.api_key.id;
  const hasMember = req.member;
  if (hasApiKey) {
    return next();
  }
  if (hasMember) {
    return next();
  }
  return next(
    new errors.NoPermissionError({
      message: tpl(messages.authorizationFailed),
      context: tpl(messages.missingContentMemberOrIntegration),
    }),
  );
}
