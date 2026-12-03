import assert from 'node:assert/strict';

import { APP_ROUTES, UNSCOPED_APP_ROUTES, isRoute } from '@tryghost/app-contracts';

import {
  adminApiRouter,
  adminApiRoutes,
  examplePath,
  type AdminApiRoute,
} from '../../../../../utils/admin-api-routes';

const {
  APP_UNCHECKED_ALLOWLIST,
} = require('../../../../../../core/server/api/endpoints/utils/permissions');

const LISTED: [scope: string | null, route: string][] = [
  ...Object.entries(APP_ROUTES).flatMap(([scope, routes]) =>
    routes.map((route): [string, string] => [scope, route]),
  ),
  ...UNSCOPED_APP_ROUTES.map((route): [null, string] => [null, route]),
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
// with the scope each route is listed under. These tests fail when the lists and the routes
// Ghost mounts disagree.
describe('The routes listed for apps', function () {
  const routes = adminApiRoutes();
  const layers = adminApiRouter().stack;

  /** The mounted route a listed route names */
  const mountedRoute = (listed: string): AdminApiRoute | undefined =>
    routes.find(({ route }) => shapeOf(route) === shapeOf(listed));

  for (const [scope, listed] of LISTED) {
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
          const route = layers.find(
            (layer) => layer.route?.methods[method.toLowerCase()] && layer.match(requested),
          )?.route;
          assert.ok(route, `${method} ${requested} matches no route the Admin API mounts.`);
          assert.equal(
            shapeOf(String(route.path)),
            shapeOf(path),
            `Ghost routes ${method} ${requested} to ${method} ${String(route.path)}, not ${listed}.`,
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

      if (scope) {
        it(`checks ${scope}, the scope the route is listed under`, function () {
          const mounted = mountedRoute(listed);
          assert.equal(
            mounted?.finerScope ?? mounted?.permissionKey,
            scope,
            `${listed} checks ${mounted?.finerScope ?? mounted?.permissionKey}, but ${LIST_FILE} lists the route under ${scope}. List the route under the scope its controller checks.`,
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
