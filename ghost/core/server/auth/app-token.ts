import errors from '@tryghost/errors';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import {
  applyPrincipal,
  sessionView,
  userView,
  type AuthenticatedRequest,
  type Principal,
  type User,
} from './principal';
import { findActiveStaffUser } from './staff-users';
import { APP_TOKEN_PREFIX } from './app-token-prefix';
import type { ValidatedAppToken } from './better-auth/app-tokens';
import type { InstallationAccess } from '../services/app-installations';
import type { ValidatedExternalToken } from '../../../shared/better-auth';

/**
 * The app token in an `Authorization` header. Any Bearer credential that looks like an app
 * token, in any case or spacing, is claimed: a malformed one is refused here rather than left to
 * the key check and the cookie. The scheme is case-insensitive; a valid token is
 * `Bearer ghost_app_…` with one space and nothing after it.
 */
export function appTokenOf(header: string | undefined): { token: string } | 'malformed' | null {
  const bearer = /^bearer\s+(.*)$/is.exec(header ?? '');
  if (!bearer || !bearer[1].trimStart().toLowerCase().startsWith(APP_TOKEN_PREFIX)) {
    return null;
  }
  const valid = new RegExp(`^bearer (${APP_TOKEN_PREFIX}\\S+)$`, 'i').exec(header ?? '');
  return valid?.[1].startsWith(APP_TOKEN_PREFIX) ? { token: valid[1] } : 'malformed';
}

export interface AppTokenDeps {
  /** The `apps` flag, read per request: Better Auth's plugins are fixed at boot */
  isAppsEnabled(): boolean;
  /** Null unless the token is active and its staff session is verified and unexpired */
  validate(token: string): Promise<ValidatedAppToken | null>;
  /** The installation's status and approved scopes; null only when there's none */
  findInstallation(id: string): Promise<InstallationAccess | null>;
  /** An active staff user by id, with roles, or null */
  findActiveUser(id: string): Promise<User | null>;
  /** PROTOTYPE: the `oauthExternalClients` flag, read per request */
  isExternalClientsEnabled?(): boolean;
  /** PROTOTYPE: null unless the token is an external client's, with consent and a usable session */
  validateExternal?(token: string): Promise<ValidatedExternalToken | null>;
}

function refused(message: string) {
  return new errors.UnauthorizedError({ message, code: 'APP_TOKEN_INVALID' });
}

/**
 * Admin API authentication for app tokens, which `gateAppRequests` runs ahead of every route.
 * It acts only on `Authorization: Bearer ghost_app_…`; every other request passes untouched. A
 * token that is refused for any reason is an error here, never a fall back to the staff cookie.
 *
 * The installation, the user and the staff session are read on every call, and the scopes
 * come from the installation's approved manifest, so a suspension, an uninstall or an
 * OAuth client out of step with its installation grants nothing.
 */
export function createAppTokenAuthentication(deps: AppTokenDeps): RequestHandler {
  /** PROTOTYPE: an external OAuth client acting for the staff user who connected it */
  async function externalPrincipalFor(
    validated: ValidatedExternalToken,
  ): Promise<{ principal: Principal; user: User }> {
    const user = await deps.findActiveUser(validated.userId);
    if (!user) {
      throw refused('The staff user behind the app token is not active.');
    }
    return {
      principal: {
        kind: 'app',
        method: 'oauth_authorization_code',
        app: { id: validated.clientId },
        actingFor: userView(user),
        session: sessionView({ ...validated.session, userId: validated.userId, verified: true }),
        scopes: validated.scopes,
      },
      user,
    };
  }

  async function principalFor(token: string): Promise<{ principal: Principal; user: User }> {
    if (deps.isExternalClientsEnabled?.() && deps.validateExternal) {
      const external = await deps.validateExternal(token);
      if (external) {
        return externalPrincipalFor(external);
      }
    }
    if (!deps.isAppsEnabled()) {
      throw refused('Apps are not enabled on this site.');
    }
    const validated = await deps.validate(token);
    if (!validated) {
      throw refused('The app token is invalid or has expired.');
    }
    const [installation, user] = await Promise.all([
      deps.findInstallation(validated.installationId),
      deps.findActiveUser(validated.userId),
    ]);
    if (installation?.status !== 'active') {
      throw refused('The app is not active.');
    }
    if (!user) {
      throw refused('The staff user behind the app token is not active.');
    }
    return {
      principal: {
        kind: 'app',
        method: 'app_user_token',
        app: { id: installation.id },
        actingFor: userView(user),
        session: sessionView({
          ...validated.session,
          userId: validated.userId,
          verified: true,
        }),
        scopes: [...installation.scopes],
      },
      user,
    };
  }

  return async function authenticateAppToken(req: Request, _res: Response, next: NextFunction) {
    const claimed = appTokenOf(req.headers?.authorization);
    if (!claimed) {
      return next();
    }
    try {
      if (claimed === 'malformed') {
        throw refused('The app token is malformed.');
      }
      const { principal, user } = await principalFor(claimed.token);
      applyPrincipal(req as Request & AuthenticatedRequest, principal, { user });
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * The middleware as `gateAppRequests` runs it under the `better-auth` engine. Every dependency is
 * read per call: the app installations service and Better Auth are built by boot.
 */
export function appTokenAuthentication(): RequestHandler {
  return createAppTokenAuthentication({
    isAppsEnabled: () => require('../../shared/labs').isSet('apps'),
    validate: (token) => require('./better-auth/app-tokens').default().validate(token),
    findInstallation: (id) =>
      require('../services/app-installations').default.service.readAccess(id),
    findActiveUser: findActiveStaffUser,
    isExternalClientsEnabled: () => require('../../shared/labs').isSet('oauthExternalClients'),
    validateExternal: (token) =>
      require('./better-auth/app-tokens').validateExternalClientToken(token),
  });
}

/** Skips `handler` for a request an app token already authenticated. */
export function unlessAppToken(handler: RequestHandler): RequestHandler {
  return function skipForAppToken(req: Request, res: Response, next: NextFunction) {
    if ((req as Request & AuthenticatedRequest).auth?.kind === 'app') {
      return next();
    }
    return handler(req, res, next);
  };
}
