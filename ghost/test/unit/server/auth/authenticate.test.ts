import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import auth from '../../../../core/server/auth';

// The engine is fixed when the authentication chains load, so this runs only in a process
// configured for the legacy engine, which is the default
describe.skipIf(auth.isBetterAuth)('Admin API authentication under the legacy engine', function () {
  const errorFor = (authorization?: string) => {
    let error: unknown = 'not called';
    auth.authenticate.authenticateAppToken(
      { headers: authorization ? { authorization } : {} } as Request,
      {} as Response,
      (err?: unknown) => {
        error = err;
      },
    );
    return error as { statusCode?: number; code?: string } | undefined;
  };

  // The legacy engine issues apps no tokens, so none can be valid
  it('refuses any app token as APP_NOT_ALLOWED, ahead of every route', function () {
    for (const authorization of ['Bearer ghost_app_abc', 'bearer  GHOST_APP_x y']) {
      const error = errorFor(authorization);
      assert.equal(error?.statusCode, 403, authorization);
      assert.equal(error?.code, 'APP_NOT_ALLOWED', authorization);
    }
  });

  it('leaves a request without an app token to the route’s own authentication', function () {
    for (const authorization of [undefined, 'Ghost abc', 'Bearer ghost_pat_abc']) {
      assert.equal(errorFor(authorization), undefined);
    }
  });
});
