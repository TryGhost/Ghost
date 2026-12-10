import assert from 'node:assert/strict';

import { APP_ROUTES, SLOT_APP_ROUTES, UNSCOPED_APP_ROUTES, isRoute } from '@tryghost/app-contracts';

import {
  adminApiRouter,
  adminApiRoutes,
  examplePath,
  isRouter,
  type AdminApiRoute,
  type MountedRouter,
} from '../../../../../utils/admin-api-routes';

const {
  APP_UNCHECKED_ALLOWLIST,
  APP_SLOT_UNCHECKED_ALLOWLIST,
} = require('../../../../../../core/server/api/endpoints/utils/permissions');

/** Who a listed route is for: apps with a scope, the app filling a slot, or any app. */
type ListedFor = { scope: string } | { slot: string } | null;

const LISTED: [listedFor: ListedFor, route: string][] = [
  ...Object.entries(APP_ROUTES).flatMap(([scope, routes]) =>
    routes.map((route): [ListedFor, string] => [{ scope }, route]),
  ),
  ...UNSCOPED_APP_ROUTES.map((route): [ListedFor, string] => [null, route]),
  ...Object.entries(SLOT_APP_ROUTES).flatMap(([slot, routes]) =>
    routes.map((route): [ListedFor, string] => [{ slot }, route]),
  ),
];

const LIST_FILE = 'contracts/app-contracts/src/app-routes.ts';

// A route with its parameters unnamed, as `GET /posts/:`
const shapeOf = (route: string) => route.replace(/:[a-z_]+/gi, ':');

// A path for the route as written, with a trailing slash, and with its fixed segments in
// upper case
const spellings = (path: string) => {
  const example = examplePath(path);
  const upper = path.replace(/\/[^:/]+/g, (fixed) => fixed.toUpperCase());
  return [example, `${example}/`, examplePath(upper)];
};

// Ghost's gate lets an app call only the routes in APP_ROUTES and UNSCOPED_APP_ROUTES, and only
// with the scope each route is listed under, and the routes in SLOT_APP_ROUTES only for the app
// filling that slot. These tests fail when the lists and the routes
// Ghost mounts disagree.
/**
 * The path of the route Ghost's router runs for a request, looking inside the routers mounted on
 * it, such as the one for `/apps`, as Express does. Middleware layers are skipped.
 */
function routedPath(router: MountedRouter, method: string, requested: string): string | undefined {
  for (const layer of router.stack) {
    if (!layer.match(requested)) {
      continue;
    }
    if (layer.route?.methods[method.toLowerCase()]) {
      return String(layer.route.path);
    }
    if (!layer.route && isRouter(layer.handle) && layer.path) {
      const inner = routedPath(layer.handle, method, requested.slice(layer.path.length) || '/');
      if (inner) {
        return `${layer.path}${inner}`;
      }
    }
  }
  return undefined;
}

describe('The routes listed for apps', function () {
  const routes = adminApiRoutes();
  const router = adminApiRouter();

  /** The mounted route a listed route names */
  const mountedRoute = (listed: string): AdminApiRoute | undefined =>
    routes.find(({ route }) => shapeOf(route) === shapeOf(listed));

  for (const [listedFor, listed] of LISTED) {
    const [method = '', path = ''] = listed.split(' ');

    describe(listed, function () {
      it('is a route the Admin API mounts', function () {
        assert.ok(
          mountedRoute(listed),
          `The Admin API mounts no ${listed}. Fix the route in ${LIST_FILE}.`,
        );
      });

      it('is the route Ghost’s router picks for a request to it, in any case, with or without a trailing slash', function () {
        for (const requested of spellings(path)) {
          const routed = routedPath(router, method, requested);
          assert.ok(routed, `${method} ${requested} matches no route the Admin API mounts.`);
          assert.equal(
            shapeOf(routed.toLowerCase()),
            shapeOf(path),
            `Ghost routes ${method} ${requested} to ${method} ${routed}, not ${listed}.`,
          );
        }
      });

      it('is matched by isRoute() for a request to it, in any case, with or without a trailing slash', function () {
        for (const requested of spellings(path)) {
          assert.ok(
            isRoute({ method, pathname: requested }, listed),
            `isRoute() doesn't match ${method} ${requested} to ${listed}, but Ghost's router does.`,
          );
        }
      });

      if (listedFor && 'scope' in listedFor) {
        const { scope } = listedFor;
        it(`checks ${scope}, the scope the route is listed under`, function () {
          const mounted = mountedRoute(listed);
          assert.equal(
            mounted?.finerScope ?? mounted?.permissionKey,
            scope,
            `${listed} checks ${mounted?.finerScope ?? mounted?.permissionKey}, but ${LIST_FILE} lists the route under ${scope}. List the route under the scope its controller checks.`,
          );
        });
      } else if (listedFor) {
        const { slot } = listedFor;
        it(`runs a method only the ${slot} slot's app may call unchecked`, function () {
          const mounted = mountedRoute(listed);
          assert.ok(
            mounted?.mounts && APP_SLOT_UNCHECKED_ALLOWLIST.get(slot)?.has(mounted.mounts),
            `${listed} runs ${mounted?.mounts}, which isn't in APP_SLOT_UNCHECKED_ALLOWLIST for ${slot}.`,
          );
        });
      } else {
        it('runs a method any app may call unchecked', function () {
          const mounted = mountedRoute(listed);
          assert.ok(
            mounted?.mounts && APP_UNCHECKED_ALLOWLIST.has(mounted.mounts),
            `${listed} runs ${mounted?.mounts}, which isn't in APP_UNCHECKED_ALLOWLIST. Only a method any app may call belongs in UNSCOPED_APP_ROUTES.`,
          );
        });
      }

      it('matches no other route the Admin API mounts', function () {
        const others = routes
          .filter(({ route }) => shapeOf(route) !== shapeOf(listed))
          .filter(({ route }) => {
            const [otherMethod = '', otherPath = ''] = route.split(' ');
            return isRoute({ method: otherMethod, pathname: examplePath(otherPath) }, listed);
          })
          .map(({ route }) => route);
        assert.deepEqual(others, [], `${listed} also matches other routes. Narrow the route.`);
      });
    });
  }
});
