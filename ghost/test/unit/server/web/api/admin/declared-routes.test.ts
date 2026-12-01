import assert from 'node:assert/strict';
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import sinon from 'sinon';
import request from 'supertest';

import type { AuthenticatedRequest } from '../../../../../../core/server/auth/principal';
import {
  accessRefusal,
  declareRoutes,
  type Declaration,
  type Handler,
  type Route,
  type RouteOptions,
} from '../../../../../../core/server/web/api/endpoints/admin/declared-routes';
import {
  anonymous,
  app,
  authenticateAs,
  integration,
  session,
  staffToken,
  type Caller,
} from '../../../../../utils/admin-api-callers';

// Required, not imported, so it is the copy Ghost's permissions look a method's check up in
const { pipeline } = require('@tryghost/api-framework');

const controller = pipeline(
  {
    docName: 'posts',
    browse: { permissions: true, query: () => ({ ran: 'browse' }) },
    exportCSV: {
      permissions: { method: 'browse', finerScope: 'post:export' },
      query: () => ({ ran: 'exportCSV' }),
    },
    postStats: {
      permissions: { method: 'read', finerScope: 'post:read_stats' },
      query: () => ({ ran: 'postStats' }),
    },
    importCSV: {
      permissions: { docName: 'content_imports', method: 'import_content' },
      query: () => ({ ran: 'importCSV' }),
    },
    upload: { permissions: false, query: () => ({ ran: 'upload' }) },
    ownCheck: { permissions: async () => {}, query: () => ({ ran: 'ownCheck' }) },
    bare: () => ({ ran: 'bare' }),
  },
  { permissions: { handle: async () => {} } },
) as unknown as Record<string, Handler>;
const outside = (() => Promise.resolve({ ran: 'outside' })) as unknown as Handler;

const declarationOf = (spec: string, options: RouteOptions): Declaration =>
  declareRoutes((route) => route(spec, options)).declarations[0];

const refusalOf = (error: Error | undefined) => {
  const { statusCode, errorType, code, message } = (error ?? {}) as Record<string, unknown>;
  return error && { statusCode, errorType, code, message };
};

const APP_NOT_ALLOWED = {
  statusCode: 403,
  errorType: 'NoPermissionError',
  code: 'APP_NOT_ALLOWED',
  message: 'Apps are not allowed to access this endpoint',
};
const scopeRequired = (scope: string) => ({
  statusCode: 403,
  errorType: 'NoPermissionError',
  code: 'APP_SCOPE_REQUIRED',
  message: `This app was not approved for the ${scope} scope`,
});
const AUTHORIZATION_FAILED = {
  statusCode: 403,
  errorType: 'NoPermissionError',
  code: null,
  message: 'Authorization failed',
};
const STAFF_TOKEN_BLOCKED = {
  statusCode: 403,
  errorType: 'NoPermissionError',
  code: null,
  message: 'Staff tokens are not allowed to access this endpoint',
};
const API_TOKEN_BLOCKED = {
  statusCode: 403,
  errorType: 'NoPermissionError',
  code: null,
  message: 'API tokens do not have permission to access this endpoint',
};

describe('declared Admin API routes', function () {
  afterEach(function () {
    sinon.restore();
  });

  describe('a route’s declaration', function () {
    it('takes its permission from the standard check its handler runs', function () {
      assert.deepEqual(declarationOf('GET /posts', { handler: controller.browse }), {
        method: 'GET',
        path: '/posts',
        access: { permission: 'post:browse', staffCheck: 'standard' },
        urlToken: false,
        upload: false,
      });
    });

    it('takes the names and the finer scope the handler’s permissions give in their place', function () {
      assert.deepEqual(
        declarationOf('POST /posts/upload', { handler: controller.importCSV }).access,
        {
          permission: 'content_import:import_content',
          staffCheck: 'standard',
        },
      );
      assert.deepEqual(
        declarationOf('GET /posts/export', { handler: controller.exportCSV }).access,
        {
          permission: 'post:browse',
          finerScope: 'post:export',
          staffCheck: 'standard',
        },
      );
    });

    for (const name of ['upload', 'ownCheck', 'bare']) {
      it(`takes the permission the route writes when its handler runs no standard check: ${name}`, function () {
        assert.deepEqual(
          declarationOf('POST /images', { handler: controller[name], permission: 'image:upload' })
            .access,
          { permission: 'image:upload', staffCheck: 'controller' },
        );
      });
    }

    it('takes the permission the route writes when its handler is outside the pipeline', function () {
      assert.deepEqual(
        declarationOf('POST /images', { handler: outside, permission: 'image:upload' }).access,
        { permission: 'image:upload', staffCheck: 'controller' },
      );
    });

    it('is public or anonymous only when the route says so', function () {
      assert.equal(
        declarationOf('GET /site', { handler: controller.upload, access: 'public' }).access,
        'public',
      );
      assert.equal(
        declarationOf('POST /session', { handler: controller.upload, access: 'anonymous' }).access,
        'anonymous',
      );
    });

    it('records the route’s other options, in the order the routes were declared', function () {
      const { declarations } = declareRoutes((route) => {
        route('PUT /posts/:id', { handler: controller.browse, upload: [] });
        route('PUT /schedules/:id', { handler: controller.browse, urlToken: true });
      });

      assert.deepEqual(
        declarations.map(({ access: _access, ...rest }) => rest),
        [
          { method: 'PUT', path: '/posts/:id', urlToken: false, upload: true },
          { method: 'PUT', path: '/schedules/:id', urlToken: true, upload: false },
        ],
      );
    });
  });

  describe('registration', function () {
    const assertRejected = (spec: string, options: Partial<RouteOptions>, message: RegExp) => {
      assert.throws(
        () => declareRoutes((route) => route(spec, options as RouteOptions)),
        (err: Error & { errorType?: string }) => {
          assert.equal(err.errorType, 'IncorrectUsageError');
          assert.match(err.message, message);
          return true;
        },
      );
    };

    for (const name of ['upload', 'ownCheck', 'bare']) {
      it(`refuses a route that says nothing whose handler runs no standard check: ${name}`, function () {
        assertRejected(
          'POST /things',
          { handler: controller[name] },
          /must say what calling it requires/,
        );
      });
    }

    it('refuses a route that says nothing whose handler is outside the pipeline', function () {
      assertRejected('POST /things', { handler: outside }, /must say what calling it requires/);
    });

    it('refuses a written permission on a route whose handler checks a permission', function () {
      assertRejected(
        'GET /posts',
        { handler: controller.browse, permission: 'post:read' },
        /checks post:browse, so it can't also write the permission "post:read"/,
      );
    });

    for (const permission of [
      'images',
      'image:',
      'Image:upload',
      'image:upload:extra',
      'image:*',
    ]) {
      it(`refuses a written permission that isn’t a key: "${permission}"`, function () {
        assertRejected(
          'POST /images',
          { handler: controller.upload, permission: permission as `${string}:${string}` },
          /isn't written as "type:action"/,
        );
      });
    }

    // The handler runs no standard check to hold the app to what its staff user may do
    for (const name of ['upload', 'ownCheck', 'bare']) {
      it(`refuses a written permission that is a scope an app can be approved for: ${name}`, function () {
        assertRejected(
          'GET /tags',
          { handler: controller[name], permission: 'tag:browse' },
          /writes the permission "tag:browse", which is a scope an app can be approved for/,
        );
      });
    }

    it('refuses a route whose handler names a finer scope that doesn’t exist', function () {
      const typo = pipeline(
        {
          docName: 'posts',
          browse: {
            permissions: { finerScope: 'post:no_such_scope' },
            query: () => ({}),
          },
        },
        { permissions: { handle: async () => {} } },
      ) as unknown as Record<string, Handler>;

      assertRejected('GET /posts', { handler: typo.browse }, /is not a finer scope/);
    });

    it('refuses a route with no handler', function () {
      assertRejected('GET /posts', { permission: 'post:browse' }, /has no handler/);
      assertRejected('GET /posts', { handler: controller.missing }, /has no handler/);
    });

    for (const spec of [
      '/posts',
      'GET posts',
      'get /posts',
      'GET  /posts',
      'FETCH /posts',
      'GET /a b',
    ]) {
      it(`refuses a malformed spec: "${spec}"`, function () {
        assertRejected(spec, { handler: controller.browse }, /a method and a path/);
      });
    }

    it('refuses an access it doesn’t know', function () {
      assertRejected(
        'GET /posts',
        { handler: controller.browse, access: 'private' as 'public' },
        /unknown access "private"/,
      );
    });

    for (const access of ['public', 'anonymous'] as const) {
      it(`refuses "${access}" on a route whose handler checks a permission`, function () {
        assertRejected(
          'GET /posts',
          { handler: controller.browse, access },
          new RegExp(`checks post:browse, so it can't be declared "${access}"`),
        );
      });

      for (const option of ['permission', 'urlToken', 'upload'] as const) {
        it(`refuses ${option} on a route that is ${access}`, function () {
          assertRejected(
            'GET /site',
            {
              handler: controller.upload,
              access,
              [option]: { permission: 'site:read', urlToken: true, upload: [] }[option],
            },
            new RegExp(`is ${access}, so "${option}" can't apply`),
          );
        });
      }
    }
  });

  describe('accessRefusal', function () {
    const browse = declarationOf('GET /posts', { handler: controller.browse });
    const mentions = declarationOf('GET /mentions', {
      handler: controller.upload,
      permission: 'mention:browse',
    });
    const exportCSV = declarationOf('GET /posts/export', { handler: controller.exportCSV });
    const importCSV = declarationOf('POST /posts/upload', { handler: controller.importCSV });
    const postStats = declarationOf('GET /stats/posts/:id', { handler: controller.postStats });
    const upload = declarationOf('POST /images', {
      handler: controller.upload,
      permission: 'image:upload',
    });
    const deleteAll = declarationOf('DELETE /db', {
      handler: controller.upload,
      permission: 'db:delete_all_content',
    });
    const publicRoute = declarationOf('GET /site', {
      handler: controller.upload,
      access: 'public',
    });
    const anonymousRoute = declarationOf('POST /session', {
      handler: controller.upload,
      access: 'anonymous',
    });

    // The refusal for the principal authentication resolves the caller to
    const refusal = (declaration: Declaration, caller: Caller, options?: { godMode?: boolean }) =>
      accessRefusal(declaration, caller.principal, options);

    it('lets anyone call a public route', function () {
      assert.equal(accessRefusal(publicRoute, undefined), undefined);
      for (const caller of [anonymous, session, staffToken, integration, app([])]) {
        assert.equal(refusal(publicRoute, caller), undefined);
      }
    });

    it('lets anyone but an app call an anonymous route', function () {
      assert.equal(accessRefusal(anonymousRoute, undefined), undefined);
      for (const caller of [anonymous, session, staffToken, integration]) {
        assert.equal(refusal(anonymousRoute, caller), undefined);
      }
      assert.deepEqual(refusalOf(refusal(anonymousRoute, app(['post:browse']))), APP_NOT_ALLOWED);
    });

    it('refuses a request nobody made', function () {
      assert.deepEqual(refusalOf(refusal(browse, anonymous)), AUTHORIZATION_FAILED);
      assert.deepEqual(refusalOf(refusal(upload, anonymous)), AUTHORIZATION_FAILED);
      assert.deepEqual(refusalOf(accessRefusal(browse, undefined)), AUTHORIZATION_FAILED);
      assert.deepEqual(
        refusalOf(accessRefusal(browse, { kind: 'internal' })),
        AUTHORIZATION_FAILED,
      );
    });

    it('refuses an app with no staff user to act for', function () {
      const userless = app(['post:browse'], { userless: true });
      assert.deepEqual(refusalOf(refusal(browse, userless)), AUTHORIZATION_FAILED);
    });

    it('lets a staff session call every route', function () {
      for (const declaration of [browse, mentions, exportCSV, importCSV, upload, deleteAll]) {
        assert.equal(refusal(declaration, session), undefined);
      }
    });

    it('lets a staff token call every route but one that needs a key kept to a staff session', function () {
      for (const declaration of [browse, mentions, exportCSV, importCSV, upload]) {
        assert.equal(refusal(declaration, staffToken), undefined);
      }
      assert.deepEqual(refusalOf(refusal(deleteAll, staffToken)), STAFF_TOKEN_BLOCKED);
    });

    it('lets an integration key call only a route whose keys integrations may hold', function () {
      for (const declaration of [browse, exportCSV, importCSV, upload]) {
        assert.equal(refusal(declaration, integration), undefined);
      }
      assert.deepEqual(refusalOf(refusal(mentions, integration)), API_TOKEN_BLOCKED);
      assert.deepEqual(refusalOf(refusal(deleteAll, integration)), API_TOKEN_BLOCKED);
    });

    it('refuses an integration key a route whose finer scope integrations may not hold', function () {
      assert.deepEqual(refusalOf(refusal(postStats, integration)), API_TOKEN_BLOCKED);
    });

    it('lets an integration key call any route in god mode', function () {
      assert.equal(refusal(mentions, integration, { godMode: true }), undefined);
      assert.equal(refusal(postStats, integration, { godMode: true }), undefined);
    });

    it('leaves every other kind of caller as it is in god mode', function () {
      assert.deepEqual(
        refusalOf(refusal(deleteAll, staffToken, { godMode: true })),
        STAFF_TOKEN_BLOCKED,
      );
      assert.deepEqual(
        refusalOf(refusal(mentions, app(['post:browse']), { godMode: true })),
        APP_NOT_ALLOWED,
      );
    });

    it('refuses an app without the scope the route’s permission names', function () {
      assert.equal(refusal(browse, app(['post:browse'])), undefined);
      assert.deepEqual(
        refusalOf(refusal(browse, app(['tag:browse']))),
        scopeRequired('post:browse'),
      );
    });

    it('refuses an app a finer scope no app can be approved for', function () {
      assert.deepEqual(refusalOf(refusal(exportCSV, app(['post:browse']))), APP_NOT_ALLOWED);
      // Whatever the installation's scopes say
      assert.deepEqual(
        refusalOf(refusal(exportCSV, app(['post:browse', 'post:export']))),
        APP_NOT_ALLOWED,
      );
    });

    it('names the finer scope or the route’s permission, whichever the app lacks', function () {
      assert.deepEqual(
        refusalOf(refusal(postStats, app(['post:read']))),
        scopeRequired('post:read_stats'),
      );
      assert.deepEqual(
        refusalOf(refusal(postStats, app(['post:read_stats']))),
        scopeRequired('post:read'),
      );
      // Listing posts doesn't stand in for reading them
      assert.deepEqual(
        refusalOf(refusal(postStats, app(['post:browse', 'post:read_stats']))),
        scopeRequired('post:read'),
      );
      assert.equal(refusal(postStats, app(['post:read', 'post:read_stats'])), undefined);
    });

    // No approval can grant a key the scope registry doesn't list
    it('refuses an app on a permission no scope names', function () {
      assert.deepEqual(refusalOf(refusal(importCSV, app(['post:browse']))), APP_NOT_ALLOWED);
      assert.deepEqual(refusalOf(refusal(upload, app(['post:browse']))), APP_NOT_ALLOWED);
      assert.deepEqual(refusalOf(refusal(deleteAll, app(['post:browse']))), APP_NOT_ALLOWED);
    });
  });

  describe('a request', function () {
    /**
     * The routes `define` declares, called by `caller`. `ran` lists the authentication and route
     * middleware each request reached, and `bodies` the body each had when the route's
     * middleware ran. An app is authenticated ahead of the router, as the Admin API does it.
     */
    const serve = (
      caller: Caller,
      define: (route: Route, own: RequestHandler, upload: RequestHandler) => void,
    ) => {
      const ran: string[] = [];
      const bodies: unknown[] = [];
      const authenticator = (name: string): RequestHandler[] => [
        (req: Request, res: Response, next: NextFunction) => {
          ran.push(name);
          authenticateAs(req as AuthenticatedRequest, caller);
          next();
        },
      ];

      const own: RequestHandler = (req, res, next) => {
        ran.push('own middleware');
        bodies.push(req.body);
        next();
      };
      const upload: RequestHandler = (req, res, next) => {
        ran.push('upload middleware');
        next();
      };
      const server = express();
      server.use((req: Request, res: Response, next: NextFunction) => {
        if (caller.principal.kind === 'app') {
          authenticateAs(req as AuthenticatedRequest, caller);
        }
        next();
      });
      server.use(
        declareRoutes((route) => define(route, own, upload), {
          authenticateAdminApi: authenticator('authenticate'),
          authenticateAdminApiWithUrl: authenticator('authenticateWithUrl'),
        }).router,
      );
      server.use(
        (err: Record<string, unknown>, req: Request, res: Response, _next: NextFunction) => {
          void _next;
          res.status(err.statusCode as number).json({
            statusCode: err.statusCode,
            errorType: err.errorType,
            code: err.code,
            message: err.message,
          });
        },
      );
      return { server, ran, bodies };
    };

    const routes = (route: Route, own: RequestHandler, upload: RequestHandler) => {
      route('POST /posts', { handler: controller.browse, middleware: [own] });
      route('POST /import', { handler: controller.browse, upload: [upload], middleware: [own] });
      route('PUT /schedules/:id', {
        handler: controller.browse,
        urlToken: true,
        middleware: [own],
      });
      route('DELETE /db', {
        handler: controller.upload,
        permission: 'db:delete_all_content',
        middleware: [own],
      });
      route('POST /session', {
        handler: controller.upload,
        access: 'anonymous',
        middleware: [own],
      });
      route('GET /posts', { handler: controller.browse, middleware: [own] });
      route('GET /mentions', {
        handler: controller.upload,
        permission: 'mention:browse',
        middleware: [own],
      });
      route('POST /images/upload', {
        handler: controller.upload,
        permission: 'image:upload',
        upload: [upload],
        middleware: [own],
      });
      route('GET /site', { handler: controller.upload, access: 'public', middleware: [own] });
    };

    it('runs the route’s middleware and handler, with the body parsed, for a caller it allows', async function () {
      const { server, ran, bodies } = serve(session, routes);

      await request(server)
        .post('/posts')
        .send({ posts: [{ title: 'Hello' }] })
        .expect(200);
      assert.deepEqual(ran, ['authenticate', 'own middleware']);
      assert.deepEqual(bodies, [{ posts: [{ title: 'Hello' }] }]);
    });

    it('refuses a request nobody made before the route’s middleware runs', async function () {
      const { server, ran } = serve(anonymous, routes);

      await request(server).post('/posts').send({}).expect(403).expect(AUTHORIZATION_FAILED);
      assert.deepEqual(ran, ['authenticate']);
    });

    it('refuses an app without the scope before the route’s middleware runs', async function () {
      const { server, ran } = serve(app(['tag:browse']), routes);

      await request(server)
        .post('/posts')
        .send({})
        .expect(403)
        .expect(scopeRequired('post:browse'));
      assert.deepEqual(ran, ['authenticate']);
    });

    it('refuses an app on an upload route no scope names before the upload is read', async function () {
      const { server, ran } = serve(app(['post:browse']), routes);

      await request(server)
        .post('/images/upload')
        .attach('file', Buffer.from('image'), 'image.png')
        .expect(403)
        .expect(APP_NOT_ALLOWED);
      assert.deepEqual(ran, ['authenticate']);
    });

    it('checks a HEAD request as the GET route that serves it', async function () {
      const refused = serve(app(['tag:browse']), routes);
      await request(refused.server).head('/posts/').expect(403);
      assert.deepEqual(refused.ran, ['authenticate']);

      const allowed = serve(app(['post:browse']), routes);
      await request(allowed.server).head('/posts/').expect(200);
      assert.deepEqual(allowed.ran, ['authenticate', 'own middleware']);
    });

    // Express matches a route in any case, with or without the trailing slash
    it('checks a request however its path is written', async function () {
      const { server, ran } = serve(staffToken, routes);

      for (const path of ['/db', '/db/', '/DB/', '/Db']) {
        await request(server).delete(path).expect(403).expect(STAFF_TOKEN_BLOCKED);
      }
      assert.deepEqual(ran, ['authenticate', 'authenticate', 'authenticate', 'authenticate']);
    });

    it('refuses a staff token a key kept to a staff session before the route’s middleware runs', async function () {
      const { server, ran } = serve(staffToken, routes);

      await request(server).delete('/db').expect(403).expect(STAFF_TOKEN_BLOCKED);
      assert.deepEqual(ran, ['authenticate']);
    });

    it('refuses an integration key on a route whose key integrations may not hold', async function () {
      const { server, ran } = serve(integration, routes);

      await request(server).get('/mentions').expect(403).expect(API_TOKEN_BLOCKED);
      await request(server).post('/posts').send({}).expect(200);
      assert.deepEqual(ran, ['authenticate', 'authenticate', 'own middleware']);
    });

    it('lets an integration key through in god mode only in development', async function () {
      const { server } = serve(integration, routes);

      await request(server).get('/mentions/?god_mode=true').expect(403).expect(API_TOKEN_BLOCKED);

      sinon.stub(process.env, 'NODE_ENV').value('development');
      await request(server).get('/mentions/?god_mode=true').expect(200);
      await request(server).get('/mentions/').expect(403).expect(API_TOKEN_BLOCKED);
    });

    // A body the parser would itself refuse: the refusal the caller gets shows which ran first
    it('refuses a caller before reading the body', async function () {
      const { server } = serve(app(['tag:browse']), routes);

      await request(server)
        .post('/posts')
        .set('Content-Type', 'application/json')
        .send('{not json')
        .expect(403)
        .expect(scopeRequired('post:browse'));
      await request(server)
        .post('/posts')
        .set('Content-Type', 'text/plain')
        .send('text')
        .expect(403)
        .expect(scopeRequired('post:browse'));
      await request(server)
        .post('/import')
        .send({ not: 'multipart' })
        .expect(403)
        .expect(scopeRequired('post:browse'));
    });

    it('takes only JSON on a route, and only multipart on an upload route', async function () {
      const { server, ran } = serve(session, routes);

      await request(server)
        .post('/posts')
        .set('Content-Type', 'text/plain')
        .send('text')
        .expect(415);
      await request(server).post('/import').send({ not: 'multipart' }).expect(415);
      assert.deepEqual(ran, ['authenticate', 'authenticate']);

      await request(server).post('/import').field('name', 'value').expect(200);
    });

    it('runs an upload route’s upload middleware after its other middleware, for multipart only', async function () {
      const { server, ran } = serve(session, routes);

      await request(server).post('/import').field('name', 'value').expect(200);
      assert.deepEqual(ran, ['authenticate', 'own middleware', 'upload middleware']);
    });

    it('authenticates a url-token route by the token in the URL', async function () {
      const { server, ran } = serve(integration, routes);

      await request(server).put('/schedules/1').expect(200);
      assert.deepEqual(ran, ['authenticateWithUrl', 'own middleware']);
    });

    it('serves a route that needs no caller without authenticating, whatever credential it carries', async function () {
      const { server, ran } = serve(anonymous, routes);

      await request(server).post('/session').send({ username: 'a' }).expect(200);
      await request(server)
        .post('/session')
        .set('Authorization', 'Ghost some.staff.token')
        .set('Cookie', 'ghost-admin-api-session=abc')
        .expect(200);
      await request(server).get('/site').set('Authorization', 'Ghost some.staff.token').expect(200);
      assert.deepEqual(ran, ['own middleware', 'own middleware', 'own middleware']);
    });

    // Only a route that asks for the Admin URL redirects in its own middleware gets them
    it('serves a public route at the path as it was written, with no redirect', async function () {
      const { server, ran } = serve(anonymous, routes);

      await request(server).get('/site').expect(200);
      await request(server).get('/SITE/').expect(200);
      assert.deepEqual(ran, ['own middleware', 'own middleware']);
    });

    it('serves a public route to an app, whatever its scopes', async function () {
      const { server, ran } = serve(app([]), routes);

      await request(server).get('/site').expect(200);
      assert.deepEqual(ran, ['own middleware']);
    });

    // The route's middleware holds the sign-in rate limiters
    it('refuses an app on an anonymous route before the route’s middleware runs', async function () {
      const { server, ran } = serve(app(['post:browse']), routes);

      await request(server)
        .post('/session')
        .send({ username: 'a' })
        .expect(403)
        .expect(APP_NOT_ALLOWED);
      assert.deepEqual(ran, []);
    });
  });
});
