import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import errors from '@tryghost/errors';
import { http } from '@tryghost/api-framework';
import auth from '../../../../auth';
import type { Authenticate } from '../../../../auth/authenticate';
import { scopeRefusal } from '../../../../auth/policy/authorize';
import { CALLER_KINDS, callerKindOf, type CallerKind } from '../../../../auth/policy/caller-kinds';
import type { Capability } from '../../../../auth/policy/capabilities';
import { scopesNeeded } from '../../../../auth/policy/scopes';
import type { AuthenticatedRequest, Principal } from '../../../../auth/principal';
import { hasBody, parseJsonBody } from '../../../shared/middleware/parse-json-body';

const express = require('../../../../../shared/express');
const shared = require('../../../shared');
const apiMw = require('../../middleware');
const { standardCheckOf } = require('../../../../api/endpoints/utils/permissions');

// Parsing waits until the caller is known and allowed, so only staff and integrations get the
// large limit that post content needs. JSON only, which a cross-site form can't send
const parseAuthenticatedBody = parseJsonBody({ limit: '50mb' });
const parseAnonymousBody = parseJsonBody({ limit: '100kb' });

/**
 * Upload routes take multipart only, which their upload middleware parses. An
 * empty request passes on to upload validation, which reports the missing file
 */
const requireMultipartBody: RequestHandler = function requireMultipartBody(req, res, next) {
  if (!hasBody(req) || req.is('multipart/form-data')) {
    return next();
  }
  return next(
    new errors.UnsupportedMediaTypeError({
      message: 'Request body must be sent with a Content-Type of multipart/form-data.',
    }),
  );
};

const messages = {
  authorizationFailed: 'Authorization failed',
  missingAdminUserOrIntegration:
    'Unable to determine the authenticated user or integration. Check that cookies are being passed through if using session authentication.',
};

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
type Method = (typeof METHODS)[number];

/** A controller method as `http()` takes it: the function, carrying its own configuration */
export type Handler = Parameters<typeof http>[0];

export interface RouteOptions {
  /** The controller method the route ends in, which `route()` wraps in `http()` */
  handler: Handler;
  /**
   * The permission key calling the route needs. Omitted for a method that runs the standard
   * permission check, as the route then needs the permission that check asks for. Written for a
   * method that doesn't: callers that are held to a list of keys are checked against the key
   * here, and the method goes on checking staff users its own way. It can't be a scope an app
   * can be approved for, as no standard check would hold the app to its staff user's role.
   */
  permission?: Capability;
  /** Written for a route that needs no caller, in place of a permission */
  access?: 'public' | 'anonymous';
  /** The credential is the token in the URL */
  urlToken?: boolean;
  /**
   * The upload middleware that parses and validates the route's body, which is then multipart
   * only. It runs after `middleware`.
   */
  upload?: RequestHandler[];
  /** The route's own middleware, which runs once the caller is allowed */
  middleware?: RequestHandler[];
}

/**
 * What calling a route requires. `public` requires nothing: anyone may call the route, whatever
 * credential the request carries. `anonymous` is a route for someone who hasn't signed in yet,
 * such as sign-in, setup and password reset: it reads no credential, and refuses an app. Anything
 * else is the permission key the caller needs, with the finer scope when there is one.
 *
 * `staffCheck` says who holds a staff user to the permission: the `standard` permission check,
 * against the user's role, or the `controller` itself, for a permission the route writes.
 */
export type Access =
  | 'public'
  | 'anonymous'
  | { permission: Capability; finerScope?: string; staffCheck: 'standard' | 'controller' };

export interface Declaration {
  method: Method;
  path: string;
  access: Access;
  urlToken: boolean;
  upload: boolean;
}

export type Route = (spec: string, options: RouteOptions) => void;

/** The chains that authenticate a request, each leaving its principal on `req.auth` */
export type Authenticators = Pick<
  Authenticate,
  'authenticateAdminApi' | 'authenticateAdminApiWithUrl'
>;

function parseSpec(spec: string): { method: Method; path: string } {
  const [, method, path] = /^([A-Z]+) (\/\S*)$/.exec(spec) ?? [];
  if (!METHODS.includes(method as Method)) {
    throw new errors.IncorrectUsageError({
      message: `Route "${spec}" must be written as a method and a path, like "GET /posts/:id".`,
    });
  }
  return { method: method as Method, path };
}

const PERMISSION_KEY = /^[a-z_]+:[a-z_]+$/;

function declare(spec: string, options: RouteOptions): Declaration {
  const { method, path } = parseSpec(spec);
  const invalid = (reason: string) =>
    new errors.IncorrectUsageError({ message: `Route "${spec}" ${reason}` });

  if (typeof options.handler !== 'function') {
    throw invalid('has no handler.');
  }
  if (!['public', 'anonymous', undefined].includes(options.access)) {
    throw invalid(`has an unknown access "${String(options.access)}".`);
  }

  const urlToken = options.urlToken ?? false;
  const upload = options.upload !== undefined;
  // The permission the handler's standard check asks for, when it runs one
  const derived: { permission: Capability; finerScope?: string } | undefined = standardCheckOf(
    options.handler,
  );

  if (options.access) {
    const set = Object.entries({ permission: options.permission, urlToken, upload }).find(
      ([, value]) => value,
    )?.[0];
    if (set) {
      throw invalid(`is ${options.access}, so "${set}" can't apply to it.`);
    }
    if (derived) {
      throw invalid(
        `checks ${derived.permission}, so it can't be declared "${options.access}": no caller with no credential holds the permission. Leave "access" out.`,
      );
    }
    return { method, path, access: options.access, urlToken, upload };
  }

  if (derived) {
    if (options.permission !== undefined) {
      throw invalid(
        `checks ${derived.permission}, so it can't also write the permission "${options.permission}". Leave "permission" out.`,
      );
    }
    // Throws for a finer scope that doesn't exist, so a typo stops Ghost booting
    scopesNeeded(derived.permission, derived.finerScope);
    return { method, path, access: { ...derived, staffCheck: 'standard' }, urlToken, upload };
  }
  if (options.permission === undefined) {
    throw invalid(
      'must say what calling it requires: its handler runs no standard permission check to take a permission from. Write a "permission", or declare access "public" or "anonymous".',
    );
  }
  if (!PERMISSION_KEY.test(options.permission)) {
    throw invalid(`has a permission "${options.permission}" that isn't written as "type:action".`);
  }
  if (CALLER_KINDS.app.mayHold(options.permission)) {
    throw invalid(
      `writes the permission "${options.permission}", which is a scope an app can be approved for. Its handler runs no standard permission check, so nothing would hold an app with the scope to what its staff user's role allows.`,
    );
  }
  return {
    method,
    path,
    access: { permission: options.permission, staffCheck: 'controller' },
    urlToken,
    upload,
  };
}

/**
 * Whether callers of `kind` can reach the route `declaration` describes. An app that can must
 * also have been approved for each scope the route needs.
 */
export function reaches(kind: CallerKind, { access }: Declaration): boolean {
  if (access === 'public') {
    return true;
  }
  if (access === 'anonymous') {
    return CALLER_KINDS[kind].mayCallAnonymous;
  }
  return scopesNeeded(access.permission, access.finerScope).every(CALLER_KINDS[kind].mayHold);
}

/**
 * Decides whether `principal`, the caller authentication found, may call the route
 * `declaration` describes, from the declaration and what each kind of caller may hold: returns
 * the refusal, or undefined when the caller may go on. The staff user's role, and the row and
 * field checks, are the pipeline's to decide once the request is read.
 *
 * `godMode` lets an integration key call any route, for development.
 */
export function accessRefusal(
  declaration: Declaration,
  principal: Principal | undefined,
  { godMode = false }: { godMode?: boolean } = {},
): Error | undefined {
  const { access } = declaration;
  const kind = callerKindOf(principal);
  // A route that needs no caller reads no credential, so the only caller known there is an app,
  // whose token is read ahead of every route
  if (typeof access === 'string') {
    return kind && !reaches(kind, declaration) ? CALLER_KINDS[kind].refusal() : undefined;
  }

  // Until scopes are enforced (PLA-639), an app needs a user to act for
  if (!kind || (principal?.kind === 'app' && principal.actingFor === null)) {
    return new errors.NoPermissionError({
      message: messages.authorizationFailed,
      context: messages.missingAdminUserOrIntegration,
    });
  }

  if (!reaches(kind, declaration) && !(kind === 'integrationKey' && godMode)) {
    return CALLER_KINDS[kind].refusal();
  }
  return principal?.kind === 'app'
    ? scopeRefusal(principal, access.permission, access.finerScope)
    : undefined;
}

function checkAccess(declaration: Declaration): RequestHandler {
  return function checkRouteAccess(req: Request, res: Response, next: NextFunction) {
    const godMode = Boolean(req.query.god_mode) && process.env.NODE_ENV === 'development';
    next(accessRefusal(declaration, (req as Request & AuthenticatedRequest).auth, { godMode }));
  };
}

function chainFor(
  declaration: Declaration,
  options: RouteOptions,
  authenticate: Authenticators,
): RequestHandler[] {
  const serve = [...(options.middleware ?? []), ...(options.upload ?? []), http(options.handler)];
  // A route that needs no caller reads no credential
  if (typeof declaration.access === 'string') {
    return [checkAccess(declaration), parseAnonymousBody, ...serve];
  }
  return [
    ...(declaration.urlToken
      ? authenticate.authenticateAdminApiWithUrl
      : authenticate.authenticateAdminApi),
    checkAccess(declaration),
    declaration.upload ? requireMultipartBody : parseAuthenticatedBody,
    apiMw.updateUserLastSeen,
    shared.middleware.urlRedirects.adminSSLAndHostRedirect,
    shared.middleware.prettyUrls,
    ...serve,
  ];
}

/**
 * Builds the Admin API's router from routes that each state what calling them requires. `define`
 * receives `route`, which refuses to register a route that doesn't say, so Ghost can't boot with
 * one. Each request is authenticated and checked against its route's declaration before any of
 * the route's own middleware runs or its body is read.
 */
export function declareRoutes(
  define: (route: Route) => void,
  authenticate: Authenticators = auth.authenticate,
): {
  router: Router;
  declarations: Declaration[];
} {
  const router: Router = express.Router('admin api');
  const declarations: Declaration[] = [];

  // Runs for every request, and answers the preflight ones, which match no route
  router.use(apiMw.cors);

  define((spec, options) => {
    const declaration = declare(spec, options);
    const verb = declaration.method.toLowerCase() as Lowercase<Method>;
    router[verb](declaration.path, ...chainFor(declaration, options, authenticate));
    declarations.push(declaration);
  });

  return { router, declarations };
}
