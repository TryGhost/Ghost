import assert from 'node:assert/strict';

import type { Router } from 'express';

import {
  INTEGRATION_KEY_SCOPES,
  STAFF_SESSION_ONLY,
} from '../../../../../../core/server/auth/policy/method-scopes';
import { scopesNeeded } from '../../../../../../core/server/auth/policy/scopes';

import {
  accessRefusal,
  type Declaration,
} from '../../../../../../core/server/web/api/endpoints/admin/declared-routes';
import {
  app,
  integration,
  session,
  staffToken,
  type Caller,
} from '../../../../../utils/admin-api-callers';

// @ts-expect-error This module lacks type definitions.
import apiRoutes from '../../../../../../core/server/web/api/endpoints/admin/routes';

describe('the Admin API’s routes', function () {
  const declarations: Declaration[] = apiRoutes.declarations();
  // The last route declared for a spec: sign-out has two, and a request carrying a credential
  // reaches the second
  const declared = (spec: string) => {
    const found = declarations.findLast(({ method, path }) => `${method} ${path}` === spec);
    assert.ok(found, `${spec} is not a route`);
    return found;
  };
  const refusalOf = (spec: string, caller: Caller) => {
    const { code, message } = (accessRefusal(declared(spec), caller.principal) ?? {}) as {
      code?: string;
      message?: string;
    };
    return code ?? message;
  };

  // A route can only register by declaring, so the list holds every route the router serves
  it('all register, each stating what calling it requires', function () {
    const layers = (apiRoutes() as Router).stack as unknown as {
      route?: { path: string; methods: Record<string, boolean> };
    }[];
    const served = layers.flatMap(({ route }) =>
      route ? Object.keys(route.methods).map((verb) => `${verb.toUpperCase()} ${route.path}`) : [],
    );

    assert.ok(served.length > 0);
    assert.deepEqual(
      served,
      declarations.map(({ method, path }) => `${method} ${path}`),
    );
  });

  // Deleting all content, transferring ownership and resetting authentication
  it('keep three routes to a staff user’s own session', function () {
    const sessionOnly = declarations
      .filter((declaration) => accessRefusal(declaration, staffToken.principal))
      .map(({ method, path }) => `${method} ${path}`);

    assert.deepEqual(sessionOnly, ['PUT /users/owner', 'DELETE /db', 'POST /authentication/reset']);
    for (const spec of sessionOnly) {
      assert.equal(
        refusalOf(spec, staffToken),
        'Staff tokens are not allowed to access this endpoint',
      );
      assert.equal(refusalOf(spec, app(['post:browse'])), 'APP_NOT_ALLOWED');
      assert.equal(
        refusalOf(spec, integration),
        'API tokens do not have permission to access this endpoint',
      );
      assert.equal(refusalOf(spec, session), undefined);
    }
  });

  it('leave a staff token the other methods of those paths', function () {
    for (const spec of ['POST /db', 'GET /db', 'GET /users/:id', 'GET /posts']) {
      assert.equal(refusalOf(spec, staffToken), undefined, spec);
    }
  });

  it('let an integration key call the routes integrations are built on', function () {
    for (const spec of [
      'GET /posts',
      'POST /posts',
      'PUT /pages/:id',
      'DELETE /tags/:id',
      'GET /members',
      'POST /images/upload',
      'POST /webhooks',
      'POST /db',
      'GET /settings',
      'GET /users',
      'POST /invites',
      'PUT /schedules/:resource/:id',
    ]) {
      assert.equal(refusalOf(spec, integration), undefined, spec);
    }
  });

  it('refuse an integration key every other route', function () {
    for (const spec of [
      'DELETE /db',
      'PUT /settings',
      'PUT /users/:id',
      'DELETE /users/:id',
      'GET /integrations',
      'POST /integrations',
      'GET /invites',
      'DELETE /session',
      'GET /apps/installations',
    ]) {
      assert.equal(
        refusalOf(spec, integration),
        'API tokens do not have permission to access this endpoint',
        spec,
      );
    }
  });

  // Sign-in, sign-out by cookie alone, setup, invitations and password reset, where an app's
  // request would otherwise count against the publisher's rate limits
  it('refuse an app every route for someone who hasn’t signed in', function () {
    const anonymous = declarations.filter(({ access }) => access === 'anonymous');

    assert.deepEqual(
      anonymous.map(({ method, path }) => `${method} ${path}`),
      [
        'POST /session',
        'DELETE /session',
        'POST /session/verify',
        'PUT /session/verify',
        'POST /authentication/password_reset',
        'PUT /authentication/password_reset',
        'POST /authentication/invitation',
        'GET /authentication/invitation',
        'POST /authentication/setup',
        'GET /authentication/setup',
      ],
    );
    for (const declaration of anonymous) {
      assert.equal(
        (accessRefusal(declaration, app(['post:browse']).principal) as { code?: string }).code,
        'APP_NOT_ALLOWED',
      );
      assert.equal(accessRefusal(declaration, undefined), undefined);
    }
  });

  // What it returns is what Ghost shows anyone who isn't signed in
  it('let any app call only the site’s public config', function () {
    assert.deepEqual(
      declarations
        .filter(({ access }) => access === 'public')
        .map(({ method, path }) => `${method} ${path}`),
      ['GET /site'],
    );
    assert.equal(refusalOf('GET /site', app([])), undefined);
  });

  it('let an app with a scope call the routes that need it, and no others', function () {
    assert.equal(refusalOf('GET /posts/:id', app(['post:read'])), undefined);
    assert.equal(refusalOf('GET /posts', app(['post:read'])), 'APP_SCOPE_REQUIRED');
    for (const spec of [
      'POST /posts/:id/copy',
      'PUT /posts/bulk',
      'GET /members',
      'POST /images/upload',
    ]) {
      assert.equal(
        refusalOf(spec, app(['post:browse', 'post:read', 'post:add', 'post:edit'])),
        'APP_NOT_ALLOWED',
        spec,
      );
    }
  });

  // A key left in a method's scopes after its last route has gone would let that method's
  // principals reach the next route to use it, unseen
  it('need every permission key the scopes of a method name', function () {
    const needed = new Set(
      declarations.flatMap(({ access }) =>
        typeof access === 'string' ? [] : scopesNeeded(access.permission, access.finerScope),
      ),
    );

    assert.deepEqual(
      [...STAFF_SESSION_ONLY].filter((key) => !needed.has(key)),
      [],
    );
    // The integration scopes hold one key no route needs, for a check a route's call makes on its
    // way: `GET /roles?permissions=assign` needs `role:browse`, and the roles serializer then
    // asks `role:assign` of each role it lists. Any other key here was left behind by a route
    // that has gone, or needs its own reason written beside it in method-scopes.ts.
    assert.deepEqual(
      [...INTEGRATION_KEY_SCOPES].filter((key) => !needed.has(key)),
      ['role:assign'],
    );
  });
});
