import {
  APP_ROUTES,
  SLOT_APP_ROUTES,
  UNSCOPED_APP_ROUTES,
  isRoute,
  type AppSlot,
} from '@tryghost/app-contracts';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { appTokenAuthentication, appTokenOf } from '../../../../auth/app-token';
import type { AuthenticatedRequest } from '../../../../auth/principal';
import { appNotAllowed } from '../../../../auth/policy/app-refusals';
import { scopeRefusal } from '../../../../auth/policy/authorize';
import type { Capability } from '../../../../auth/policy/capabilities';

const SCOPED_ROUTES = Object.entries(APP_ROUTES) as [Capability, readonly string[]][];
const SLOT_ROUTES = Object.entries(SLOT_APP_ROUTES) as [AppSlot, readonly string[]][];

/** The slot whose app alone can call a request's route, if it's one of a slot's routes. */
function slotFor(request: { method: string; pathname: string }): AppSlot | undefined {
  return SLOT_ROUTES.find(([, routes]) => isRoute(request, ...routes))?.[0];
}

/**
 * The scope an app needs for a request: `null` for a route any app can call, and `undefined`
 * for a route no app can call.
 */
function scopeFor(request: { method: string; pathname: string }) {
  if (isRoute(request, ...UNSCOPED_APP_ROUTES)) {
    return null;
  }
  return SCOPED_ROUTES.find(([, routes]) => isRoute(request, ...routes))?.[0];
}

export interface AppRequestGateDeps {
  /** App token authentication. Absent on the `legacy` engine, which issues apps no tokens. */
  authenticateAppToken?: RequestHandler;
}

/**
 * The Admin API's gate for requests that carry an app token.
 *
 * Admin attaches an app token to every call an app makes. The gate refuses the request unless
 * its route is listed for apps in `APP_ROUTES` or `UNSCOPED_APP_ROUTES`, and the app was
 * approved for the scope the route is listed under, or the route is listed for a slot in
 * `SLOT_APP_ROUTES` and the app fills that slot.
 *
 * The gate runs before every route. A route that needs no sign-in, such as the sign-in route,
 * never sees an app's request, so the request can't count against the publisher's rate limits.
 * The API pipeline's permission check still runs after the gate.
 */
export function createAppRequestGate({ authenticateAppToken }: AppRequestGateDeps): RequestHandler {
  return function gateAppRequests(req: Request, res: Response, next: NextFunction) {
    if (!appTokenOf(req.headers.authorization)) {
      return next();
    }
    const request = { method: req.method, pathname: req.path };
    const slot = slotFor(request);
    if (slot && authenticateAppToken) {
      return authenticateAppToken(req, res, (err?: unknown) => {
        if (err) {
          return next(err);
        }
        const { auth } = req as Request & AuthenticatedRequest;
        return next(auth?.kind === 'app' && auth.app.slot === slot ? undefined : appNotAllowed());
      });
    }
    const scope = scopeFor(request);
    if (scope === undefined || !authenticateAppToken) {
      return next(appNotAllowed());
    }
    authenticateAppToken(req, res, (err?: unknown) => {
      if (err || scope === null) {
        return next(err);
      }
      const { auth } = req as Request & AuthenticatedRequest;
      return next(auth?.kind === 'app' ? scopeRefusal(auth, scope) : appNotAllowed());
    });
  };
}

// Chosen once at load, as in `auth/authenticate.ts`
const isBetterAuth: boolean = require('../../../../auth').isBetterAuth;

export const gateAppRequests = createAppRequestGate({
  authenticateAppToken: isBetterAuth ? appTokenAuthentication() : undefined,
});
