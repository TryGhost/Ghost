import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createAppTokenAuthentication,
  type AppTokenDeps,
} from '../../../../../../core/server/auth/app-token';
import type { AuthenticatedRequest } from '../../../../../../core/server/auth/principal';
import { createAppRequestGate } from '../../../../../../core/server/web/api/endpoints/admin/gate-app-requests';

const POST_ID = '5ddc9141c35e7700383b2937';

const user = {
  id: 'user-id',
  get: (attribute: string) =>
    ({ email: 'owner@example.com', name: 'Owner', status: 'active' })[attribute],
  relations: { roles: { models: [{ id: 'role-id', get: () => 'Owner' }] } },
};

/** App token authentication for an app approved for `scopes`, counting each token it reads */
function authentication(scopes: string[]) {
  const reads: string[] = [];
  const deps: AppTokenDeps = {
    isAppsEnabled: () => true,
    async validate(token) {
      reads.push(token);
      if (token !== 'ghost_app_valid') {
        return null;
      }
      return {
        installationId: 'installation-id',
        userId: 'user-id',
        session: {
          id: 'session-id',
          expiresAt: new Date(Date.now() + 60_000),
          origin: 'http://127.0.0.1:2369',
        },
      };
    },
    findInstallation: async (id) => ({ id, status: 'active', scopes }),
    findActiveUser: async () => user,
  };
  return { authenticateAppToken: createAppTokenAuthentication(deps), reads };
}

type Outcome = { req: Request & AuthenticatedRequest; error: any };

/** What the gate does with a request: the error it passes on, or none */
function gate(
  authenticateAppToken: ReturnType<typeof authentication>['authenticateAppToken'] | undefined,
  {
    method = 'GET',
    path,
    authorization,
  }: { method?: string; path: string; authorization?: string },
): Promise<Outcome> {
  const req = {
    method,
    path,
    headers: authorization ? { authorization } : {},
  } as Request & AuthenticatedRequest;
  return new Promise((resolve) => {
    createAppRequestGate({ authenticateAppToken })(req, {} as Response, (error?: unknown) =>
      resolve({ req, error }),
    );
  });
}

/** Whether an error is the given refusal, by the fields an app sees */
function assertRefused(error: any, refusal: Record<string, unknown>, what?: string) {
  const seen = Object.fromEntries(Object.keys(refusal).map((key) => [key, error?.[key]]));
  assert.deepEqual(seen, refusal, what);
}

const notAllowed = {
  statusCode: 403,
  code: 'APP_NOT_ALLOWED',
  message: 'Apps are not allowed to access this endpoint',
};

describe('The Admin API’s gate for app requests', function () {
  it('passes on a request without an app token untouched', async function () {
    const { authenticateAppToken, reads } = authentication([]);

    for (const authorization of [undefined, 'Ghost abc', 'Bearer ghost_pat_abc']) {
      const { req, error } = await gate(authenticateAppToken, { path: '/db/', authorization });
      assert.equal(error, undefined, authorization);
      assert.equal(req.auth, undefined, authorization);
    }
    assert.deepEqual(reads, []);
  });

  it('refuses a route not listed for apps as APP_NOT_ALLOWED, without reading the token', async function () {
    const { authenticateAppToken, reads } = authentication(['post:browse', 'post:edit']);

    for (const [method, path] of [
      ['POST', '/session/'],
      ['GET', '/posts/export/'],
      ['PUT', `/emails/${POST_ID}/retry/`],
      ['POST', `/posts/${POST_ID}/copy/`],
      ['GET', '/no-such-route/'],
    ]) {
      const { req, error } = await gate(authenticateAppToken, {
        method,
        path,
        authorization: 'Bearer ghost_app_valid',
      });
      assertRefused(error, notAllowed, `${method} ${path}`);
      assert.equal(req.auth, undefined);
    }
    assert.deepEqual(reads, []);
  });

  it('refuses HEAD as APP_NOT_ALLOWED, as no listed route is a HEAD', async function () {
    const { authenticateAppToken, reads } = authentication(['post:browse']);

    const { error } = await gate(authenticateAppToken, {
      method: 'HEAD',
      path: '/posts/',
      authorization: 'Bearer ghost_app_valid',
    });

    assertRefused(error, notAllowed);
    assert.deepEqual(reads, []);
  });

  it('refuses every app token as APP_NOT_ALLOWED on the legacy engine', async function () {
    for (const path of ['/posts/', '/site/']) {
      const { error } = await gate(undefined, { path, authorization: 'Bearer ghost_app_valid' });
      assertRefused(error, notAllowed, path);
    }
  });

  it('answers an invalid token on a listed route with 401 APP_TOKEN_INVALID', async function () {
    const { authenticateAppToken } = authentication(['post:browse']);

    for (const authorization of ['Bearer ghost_app_made_up', 'bearer  GHOST_APP_x y']) {
      const { req, error } = await gate(authenticateAppToken, { path: '/posts/', authorization });
      assertRefused(error, { statusCode: 401, code: 'APP_TOKEN_INVALID' });
      assert.equal(req.auth, undefined);
    }
  });

  it('refuses a listed route as APP_SCOPE_REQUIRED when the app lacks the route’s scope', async function () {
    const { authenticateAppToken } = authentication(['post:browse', 'post:read']);

    for (const [path, scope] of [
      ['/tags/', 'tag:browse'],
      [`/stats/posts/${POST_ID}/stats/`, 'post:read_stats'],
    ]) {
      const { error } = await gate(authenticateAppToken, {
        path,
        authorization: 'Bearer ghost_app_valid',
      });
      assertRefused(
        error,
        {
          statusCode: 403,
          code: 'APP_SCOPE_REQUIRED',
          message: `This app was not approved for the ${scope} scope`,
        },
        path,
      );
    }
  });

  it('passes on a listed route the app has the scope for, authenticated as the app', async function () {
    const { authenticateAppToken } = authentication(['post:browse', 'post:read_stats']);

    for (const [method, path] of [
      ['GET', '/posts/'],
      ['GET', `/stats/posts/${POST_ID}/stats/`],
      // Any app can call GET /site, whatever its scopes
      ['GET', '/site/'],
    ]) {
      const { req, error } = await gate(authenticateAppToken, {
        method,
        path,
        authorization: 'Bearer ghost_app_valid',
      });
      assert.equal(error, undefined, `${method} ${path}`);
      assert.equal(req.auth?.kind, 'app');
      assert.equal(req.user, user);
    }
  });
});
