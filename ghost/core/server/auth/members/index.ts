import type { Request, Response } from 'express';
import { expressjwt as jwt } from 'express-jwt';
import { UnauthorizedError } from '@tryghost/errors';
import membersService from '../../services/members';
import config from '../../../shared/config';
// labs is untyped JavaScript
const labs = require('../../../shared/labs') as { isSet(flag: string): boolean };

type Next = (err?: unknown, ...rest: unknown[]) => void;

let UNO_MEMBERINO: ReturnType<typeof jwt> | undefined;

async function createMiddleware() {
  const { protocol, host } = new URL(config.get('url'));
  const siteOrigin = `${protocol}//${host}`;

  const membersConfig = await membersService.api.getPublicConfig();
  return jwt({
    credentialsRequired: false,
    requestProperty: 'member',
    audience: siteOrigin,
    issuer: membersConfig.issuer,
    algorithms: ['RS512'],
    secret: (req, token) => membersConfig.getVerificationKey(token?.header.kid),
    getToken(req) {
      const authorization = req.get('authorization');
      if (!authorization) {
        // express-jwt treats any falsy token as none
        return undefined;
      }

      const [scheme, credentials] = authorization.split(/\s+/);

      if (scheme !== 'GhostMembers') {
        return undefined;
      }

      return credentials;
    },
  });
}

function getGhostMembersCredentials(req: Request): string | null {
  const authorization = req.get('authorization');
  if (!authorization) {
    return null;
  }
  const [scheme, credentials] = authorization.split(/\s+/);
  // Schemes are case-insensitive (RFC 9110), so a mis-cased one isn't read as a guest
  return scheme.toLowerCase() === 'ghostmembers' ? (credentials ?? '') : null;
}

/**
 * Under `contentApiMemberReads`, a `GhostMembers` header carries a content token
 * from `GET /members/api/session/content-token/`. The member is looked up on
 * every request, so their current status gates the response, and a token from a
 * session signed out everywhere is refused. Routes gated on tiers add them with
 * loadMemberTiers. A bad token is always a 401, never
 * a guest response. The token only accompanies a Content API key: without one,
 * no member is attached and the request is refused like any unkeyed request.
 */
async function authenticateMemberContentToken(req: Request, res: Response, next: Next) {
  // A cache may only reuse a response for requests with the same credentials
  res.vary('Authorization');

  const token = getGhostMembersCredentials(req);
  if (token === null) {
    return next();
  }

  // Also for the 401, so no cache keeps either answer
  res.set('Cache-Control', 'private, no-store');
  if (!(req as Request & { api_key?: unknown }).api_key) {
    return next();
  }
  try {
    const member = await membersService.api.getMemberDataFromContentToken(token);
    Object.assign(req, { member });
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Under `contentApiMemberReads`, loads the tiers of the member a content token
 * reads as, for the routes whose content is gated on them. Other routes only
 * check the token, so they skip this load.
 */
export async function loadMemberTiers(req: Request, res: Response, next: Next) {
  const member = (req as Request & { member?: { id: string; products?: unknown } }).member;
  if (!labs.isSet('contentApiMemberReads') || !member) {
    return next();
  }
  try {
    member.products = await membersService.api.getMemberTiers(member.id);
    return next();
  } catch (err) {
    return next(err);
  }
}

export async function authenticateMembersToken(req: Request, res: Response, next: Next) {
  if (labs.isSet('contentApiMemberReads')) {
    return authenticateMemberContentToken(req, res, next);
  }

  if (!UNO_MEMBERINO) {
    UNO_MEMBERINO = await createMiddleware();
  }
  try {
    const middleware = UNO_MEMBERINO;

    middleware(req, res, function (err?: unknown, ...rest: unknown[]) {
      if (err && (err as Error).name === 'UnauthorizedError') {
        return next(new UnauthorizedError({ err: err as Error }), ...rest);
      }
      return next(err, ...rest);
    });
  } catch (err) {
    next(err);
  }
}
