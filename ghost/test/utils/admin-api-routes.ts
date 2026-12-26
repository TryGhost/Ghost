import path from 'node:path';

const ADMIN_API = path.join(__dirname, '../../core/server/web/api/endpoints/admin');
const { permissionKey } = require('../../core/server/api/endpoints/utils/permissions');
// `require`, not `import`: the routes file loads this package with `require`, and
// `routedMethod` only recognises handlers made by the same copy of the package.
const { routedMethod } = require('@tryghost/api-framework');

/** An API controller method, as `routedMethod` returns it for a handler made by `http()`. */
interface ControllerMethod {
  docName?: string;
  method?: string;
  permissions?: unknown;
}

/** The parts of an Express router layer this file reads. Express doesn't export a type for it. */
export interface Layer {
  handle: unknown;
  /** The part of the path the layer matched. Express sets it when `match` is called. */
  path?: string;
  regexp: RegExp & { fast_slash?: boolean };
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
    stack: Array<{ handle: unknown; method?: string }>;
  };
  match(path: string): boolean;
}

export interface MountedRouter {
  stack: Layer[];
}

export interface AdminApiRoute {
  /** The method and path, such as `GET /posts/:id` */
  route: string;
  /**
   * The controller method the route runs, such as `posts.read`. Null if the route's last
   * handler isn't an API controller method.
   */
  mounts: string | null;
  /**
   * The permission the route checks, such as `post:read`. Null if the controller method checks
   * permissions itself, or checks none.
   */
  permissionKey: string | null;
  /**
   * The finer scope an app needs as well as the permission, such as `post:read_stats`. Null
   * for most routes.
   */
  finerScope: string | null;
}

/** A real path for a route: `/posts/:id` becomes `/posts/5ddc9141c35e7700383b2937`. */
export const examplePath = (routePath: string) =>
  routePath.replace(/:id\b/g, '5ddc9141c35e7700383b2937').replace(/:[a-z_]+/gi, 'example');

/** Whether a layer's handler is a nested router. */
export const isRouter = (handle: unknown): handle is MountedRouter =>
  typeof handle === 'function' && Array.isArray((handle as { stack?: unknown }).stack);

/**
 * The path a nested router or a middleware was mounted at, or `''` if it was mounted without
 * one.
 *
 * Express doesn't keep the path, only the regular expression it built from the path. This turns
 * the expression back into the path, and throws if the result doesn't match the layer, so a
 * change in how Express builds the expression fails loudly.
 */
export function mountPathOf(layer: Layer): string {
  if (layer.regexp.fast_slash) {
    return '';
  }
  const mountPath = layer.regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\(.)/g, '$1');
  if (!layer.match(mountPath) || layer.path !== mountPath) {
    throw new Error(`Can't read the path a layer is mounted at from ${layer.regexp}`);
  }
  return mountPath;
}

function permissionKeyOf(method: ControllerMethod | undefined): string | null {
  const { docName, permissions } = method ?? {};
  if (!method?.method || !docName) {
    return null;
  }
  if (permissions === true) {
    return permissionKey({ docName, method: method.method });
  }
  if (permissions && typeof permissions === 'object') {
    // `permissions` can name a different docName or method to check, as the API pipeline reads it
    return permissionKey({ docName, method: method.method, ...permissions });
  }
  return null;
}

function finerScopeOf(method: ControllerMethod | undefined): string | null {
  const { permissions } = method ?? {};
  const finerScope =
    permissions && typeof permissions === 'object'
      ? (permissions as { finerScope?: unknown }).finerScope
      : undefined;
  return typeof finerScope === 'string' ? finerScope : null;
}

/** Lists the routes of `router` and of every router nested in it, under `prefix`. */
function walk(router: MountedRouter, prefix: string): AdminApiRoute[] {
  return router.stack.flatMap((layer): AdminApiRoute[] => {
    if (isRouter(layer.handle)) {
      return walk(layer.handle, `${prefix}${mountPathOf(layer)}`);
    }
    const { route } = layer;
    if (!route) {
      return [];
    }
    // A route mounted with `all()` runs ahead of the routes it matches, as middleware does
    const verbs = Object.keys(route.methods).filter((verb) => verb !== '_all');
    return verbs.flatMap((verb) => {
      const own = route.stack.filter((each) => each.method === verb);
      const method: ControllerMethod | undefined = routedMethod(own.at(-1)?.handle);
      return [route.path].flat().map((routePath) => ({
        // Express matches a path with or without a trailing slash, so list it without one
        route: `${verb.toUpperCase()} ${`${prefix}${routePath}`.replace(/(.)\/$/, '$1')}`,
        mounts: method?.docName && method.method ? `${method.docName}.${method.method}` : null,
        permissionKey: permissionKeyOf(method),
        finerScope: finerScopeOf(method),
      }));
    });
  });
}

/** The Admin API's router. Built once and reused: the routes file makes a new one on every call. */
let mounted: MountedRouter | undefined;
export function adminApiRouter(): MountedRouter {
  // `require`, not `import`, so the handlers are the same objects the server code exports
  mounted ??= require(path.join(ADMIN_API, 'routes.js'))() as MountedRouter;
  return mounted;
}

/**
 * Lists every route in the Admin API, with the controller method it runs and the permission
 * that method checks.
 *
 * Tests use this to check rules that must hold for every route, such as "each route listed for
 * apps checks the scope it is listed under". It reads the routes from the router itself, so a
 * new route is covered without anyone adding the route to a test.
 */
export function adminApiRoutes(router: MountedRouter = adminApiRouter()): AdminApiRoute[] {
  return walk(router, '');
}
