import assert from 'node:assert/strict';
import type { RequestHandler } from 'express';

import {
  adminApiRoutes,
  mountPathOf,
  type AdminApiRoute,
  type MountedRouter,
} from '../../utils/admin-api-routes';

const express = require('../../../core/shared/express');
// Required, not imported, so it is the copy the utility reads a handler's method with
const { http, pipeline } = require('@tryghost/api-framework');

const named = (name: string): RequestHandler =>
  Object.defineProperty((_req: unknown, _res: unknown, next: () => void) => next(), 'name', {
    value: name,
  }) as RequestHandler;

const api = pipeline(
  {
    docName: 'widgets',
    browse: { permissions: true, query: () => [] },
    read: {
      permissions: { docName: 'gadgets', method: 'inspect', finerScope: 'gadget:peek' },
      query: () => ({}),
    },
    count: { permissions: false, query: () => 0 },
    check: { permissions: () => undefined, query: () => true },
  },
  {},
);
const [first, auth, limiter, flag, raw] = ['first', 'auth', 'limiter', 'flag', 'raw'].map(named);

/** A router with a route mounted each way Ghost's routes file mounts one. */
function mounted() {
  const router = express.Router('test');
  router.use(first);
  router.get('/widgets', auth, http(api.browse));
  router.route('/widgets/:id').get(http(api.read)).put(limiter, raw);
  router.post(['/widgets/count/', '/widgets/total'], [auth, [limiter]], http(api.count));
  const child = express.Router('child');
  router.all(['/Nested.path', '/Nested.path/*'], auth);
  router.use('/Nested.path', child);
  child.get('/', http(api.check));
  child.use(flag);
  child.delete('/:id', http(api.browse));
  return { router: router as MountedRouter, child };
}

/** The route `adminApiRoutes()` lists for `route`, such as `GET /widgets`. */
function listed(
  route: string,
  routes: AdminApiRoute[] = adminApiRoutes(mounted().router),
): AdminApiRoute {
  const found = routes.find((each) => each.route === route);
  assert.ok(found, `adminApiRoutes() doesn't list ${route}. Check how it walks the router.`);
  return found;
}

// adminApiRoutes() lists every Admin API route with the permission it checks.
// Tests of what an app can call read that list, so a route the list misses is never checked.
// These tests mount a route each way Ghost does and check that it is listed.
describe('adminApiRoutes()', function () {
  it('lists a route mounted with router.get()', function () {
    assert.equal(listed('GET /widgets').mounts, 'widgets.browse');
  });

  it('lists each method of a route mounted with router.route()', function () {
    assert.equal(listed('GET /widgets/:id').mounts, 'widgets.read');
    assert.equal(listed('PUT /widgets/:id').mounts, null);
  });

  it('lists each path of a route mounted with several paths, without its trailing slash', function () {
    assert.equal(listed('POST /widgets/count').mounts, 'widgets.count');
    assert.equal(listed('POST /widgets/total').mounts, 'widgets.count');
  });

  it('lists a route on a nested router under its full path', function () {
    assert.equal(listed('GET /Nested.path').mounts, 'widgets.check');
    assert.equal(listed('DELETE /Nested.path/:id').mounts, 'widgets.browse');
  });

  it('lists no route that isn’t mounted', function () {
    assert.deepEqual(
      adminApiRoutes(mounted().router)
        .map(({ route }) => route)
        .sort(),
      [
        'DELETE /Nested.path/:id',
        'GET /Nested.path',
        'GET /widgets',
        'GET /widgets/:id',
        'POST /widgets/count',
        'POST /widgets/total',
        'PUT /widgets/:id',
      ],
    );
  });

  it('gives the permission key and finer scope a route checks', function () {
    const browse = listed('GET /widgets');
    assert.equal(browse.permissionKey, 'widget:browse');
    assert.equal(browse.finerScope, null);

    // A method's `permissions` can name another docName and method, and a finer scope
    const read = listed('GET /widgets/:id');
    assert.equal(read.permissionKey, 'gadget:inspect');
    assert.equal(read.finerScope, 'gadget:peek');
  });

  it('gives no permission key for a method that checks none, or checks its own', function () {
    assert.equal(listed('POST /widgets/count').permissionKey, null);
    assert.equal(listed('GET /Nested.path').permissionKey, null);
  });

  it('gives no controller method or permission key for a route outside the API pipeline', function () {
    const outside = listed('PUT /widgets/:id');
    assert.equal(outside.mounts, null);
    assert.equal(outside.permissionKey, null);
  });

  it('lists no route mounted with router.all(), which runs ahead of other routes', function () {
    const router = express.Router('test');
    router.all('/widgets', auth, http(api.browse));
    assert.deepEqual(adminApiRoutes(router as MountedRouter), []);
  });

  it('lists the routes of the router the Admin API mounts', function () {
    const routes = adminApiRoutes();
    assert.ok(
      routes.length > 250,
      `adminApiRoutes() found only ${routes.length} routes. Check how it walks the Admin API's router.`,
    );

    const read = listed('GET /posts/:id', routes);
    assert.equal(read.mounts, 'posts.read');
    assert.equal(read.permissionKey, 'post:read');

    const stats = listed('GET /stats/posts/:id/stats', routes);
    assert.equal(stats.permissionKey, 'post:read');
    assert.equal(stats.finerScope, 'post:read_stats');

    // The session controller's methods are single functions, which check no permission
    const signIn = listed('POST /session', routes);
    assert.equal(signIn.mounts, 'session.add');
    assert.equal(signIn.permissionKey, null);

    // A route on the apps router, which is nested
    const installation = listed('GET /apps/installations/:id', routes);
    assert.equal(installation.mounts, 'app_installations.read');
    assert.equal(installation.permissionKey, 'app_installation:read');
  });
});

// mountPathOf() gives the path a router or middleware was mounted at with router.use().
// adminApiRoutes() needs it to give a nested router's routes their full path.
describe('mountPathOf()', function () {
  it('gives the path a router was mounted at', function () {
    const { router, child } = mounted();
    const layer = router.stack.find(({ handle }) => handle === child);
    assert.ok(layer);
    assert.equal(mountPathOf(layer), '/Nested.path');
  });

  it('gives an empty path for middleware mounted without one', function () {
    const { router } = mounted();
    const layer = router.stack.find(({ handle }) => handle === first);
    assert.ok(layer);
    assert.equal(mountPathOf(layer), '');
  });
});
