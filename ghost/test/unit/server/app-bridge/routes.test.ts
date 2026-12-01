import assert from 'node:assert/strict';

import { APP_PERMISSION_KEYS, isAppPermissionKey } from '@tryghost/app-contracts';
import { APP_ROUTES, isRoute, scopesOpening } from '@tryghost/app-contracts/bridge';

import { adminApiRouter, adminApiRoutes, examplePath } from '../../../utils/admin-api-routes';

const ROUTES: Record<string, readonly string[]> = APP_ROUTES;

// Routes Ghost's server opens under a scope that the bridge doesn't send yet. The next change in
// this issue lists them in APP_ROUTES and removes this.
const NOT_SENT_YET: Record<string, readonly string[]> = {
  'post:add': ['POST /pages/:id/copy', 'POST /posts/:id/copy'],
  'post:edit': ['PUT /pages/bulk', 'PUT /posts/bulk'],
  'post:read_stats': [
    'GET /feedback/:id',
    'GET /stats/posts/:id/stats',
    'POST /stats/posts-member-counts',
    'POST /stats/posts-visitor-counts',
  ],
  'user:browse': ['GET /search-index/users'],
};

// On Ghost's server a scope opens every route whose permission check is the scope's key, and a
// finer scope every route that names it, with the route's permission needed as well. The
// app contracts hold the reviewed list of those routes, so that list has to be exactly the
// routes Ghost opens, but those named above.
describe('The routes an app’s scopes open', function () {
  const routes = adminApiRoutes();

  for (const scope of APP_PERMISSION_KEYS) {
    it(`opens exactly the reviewed routes for ${scope}`, function () {
      const opened = routes
        .filter(({ permissionKey, finerScope }) => (finerScope ?? permissionKey) === scope)
        .map(({ route }) => route)
        .filter((route) => !NOT_SENT_YET[scope]?.includes(route))
        .sort();

      assert.deepEqual(
        opened,
        [...(ROUTES[scope] ?? [])].sort(),
        `The routes Ghost opens to an app approved for ${scope} aren't the ones APP_ROUTES lists in contracts/app-contracts/src/bridge/app-routes.ts. Review the change as the comment there says before updating the list: a route apps shouldn't reach with its key alone names a finer scope beside its permission, or gets a permission of its own.`,
      );
    });
  }

  // The bridge reads `:id` only as an object ID, so a route Ghost mounts ahead of a listed `:id`
  // route, such as `GET /posts/export`, doesn't reach the bridge as the listed route. A new
  // route that would fails here until it is reviewed.
  it('leaves no other route reached as a listed one, but those the server refuses to apps', function () {
    const listed = new Set(Object.values(ROUTES).flat());
    const reachedAsListed = routes
      .filter(({ route }) => !listed.has(route))
      .filter(({ route }) => {
        const [method = '', path = ''] = route.split(' ');
        return scopesOpening(`${examplePath(path)}/`, method as 'GET').length > 0;
      });

    assert.deepEqual(reachedAsListed.map(({ route }) => route).sort(), []);
    for (const { route, permissionKey, finerScope } of reachedAsListed) {
      const opener = finerScope ?? permissionKey;
      assert.ok(
        opener !== null && !isAppPermissionKey(opener),
        `${route} reaches the bridge as a route it lists, and Ghost's server lets an app approved for ${opener} call it`,
      );
    }
  });

  it('lists routes for no key that isn’t a scope', function () {
    assert.deepEqual(Object.keys(ROUTES).sort(), [...APP_PERMISSION_KEYS].sort());
  });

  // The bridge tells which route a request is for by reading the path itself, so it must read
  // it as Ghost's router does: in any case, with or without a trailing slash.
  describe('are read by the bridge as Ghost’s router reads them', function () {
    const layers = adminApiRouter().stack;

    for (const entry of Object.values(ROUTES).flat()) {
      it(`${entry} is the route Ghost’s router picks, and the bridge reads it as that`, function () {
        const [method = '', path = ''] = entry.split(' ');
        const example = examplePath(path);
        const upper = path.replace(/\/[^:/]+/g, (fixed) => fixed.toUpperCase());
        for (const requested of [example, `${example}/`, examplePath(upper)]) {
          const route = layers.find(
            (layer) => layer.route?.methods[method.toLowerCase()] && layer.match(requested),
          )?.route;
          assert.ok(route, `${method} ${requested} matches no route the Admin API mounts`);
          // The parameter names may differ, but the shape must be the same.
          assert.equal(
            String(route.path).replace(/:[a-z_]+/gi, ':'),
            path.replace(/:[a-z]+/g, ':'),
            `${method} ${requested} is routed by ${method} ${String(route.path)}`,
          );
          assert.ok(isRoute({ method, pathname: requested }, entry), `${method} ${requested}`);
        }
      });
    }
  });
});
