import express from 'express';
import { randomBytes } from 'node:crypto';
import type { Knex } from 'knex';
import { z } from 'zod';
import { isValidAppId } from '@tryghost/app-contracts';
import { batch, definitions, read, write, type Target } from './fields';
import { secrets, subscriptions, type Keys } from './installation';
import { check, grants, objectId, unpack, type Actor } from './policy';
import { resources } from './schema';
import { isActiveStaffStatus } from '../../../core/shared/staff-status';
import type { AuthenticatedRequest } from '../../../core/server/auth/principal';

const models = require('../../../core/server/models');
const { canThis } = require('../../../core/server/auth/permissions');
const { findActiveStaffUser } = require('../../../core/server/auth/staff-users');
const { userView } = require('../../../core/server/auth/principal');

type ReadPosts = (url: string, authorization: string) => Promise<{ posts: { id: string }[] }>;
const {
  appTokenAuthentication,
}: typeof import('../../../core/server/auth/app-token') = require('../../../core/server/auth/app-token');

// Separate test-only listener for proposed routes. Better Auth validates real frame
// tokens. Only the harness can issue stand-ins for the two future backend grants.
export function api(db: Knex, keys: Keys, readPosts: ReadPosts) {
  const app = express();
  const issued = new Map<string, Actor>();
  function backend(installation: string, asStaff?: string) {
    const token = randomBytes(32).toString('hex');
    issued.set(
      token,
      asStaff
        ? { kind: 'exchange', installation, user: asStaff }
        : { kind: 'backend', installation },
    );
    return token;
  }
  app.disable('etag');
  app.use(express.json({ limit: '1mb' }));
  app.use(appTokenAuthentication());
  app.use(async (req, res, next) => {
    try {
      const principal = (req as AuthenticatedRequest).auth;
      const actor: Actor | undefined =
        principal?.kind === 'app' && principal.actingFor
          ? { kind: 'frame', installation: principal.app.id, user: principal.actingFor.id }
          : issued.get(req.get('Authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1] ?? '');
      check(actor, 401, 'AUTH_REQUIRED');
      check(['GET', 'PUT', 'DELETE'].includes(req.method), 405, 'METHOD');
      const [root, appId, area, key, ...tail] = req.path.replace(/\/$/, '').slice(1).split('/');
      if (root === 'posts' && req.query.include === 'apps' && req.method === 'GET') {
        // Model the join after Ghost's existing frame-token response projection.
        check(actor.kind === 'frame' && !area && !tail.length, 403, 'FRAME_REQUIRED');
        const url = appId ? 'posts/' + objectId.parse(appId) + '/' : 'posts/?limit=100';
        const response = await readPosts(url, req.get('Authorization')!);
        const posts = await includeApps(db, actor, response.posts, !appId);
        return res.set('Cache-Control', 'private, no-store').json({ ...response, posts });
      }
      check(root === 'apps' && isValidAppId(appId) && !tail.length, 404, 'UNKNOWN_ROUTE');
      const writing = req.method !== 'GET';
      if (writing) {
        check(actor.kind !== 'frame', 403, 'BACKEND_REQUIRED');
      }
      if (req.method === 'DELETE') {
        check(area === 'secrets', 405, 'METHOD');
      }
      if (req.method === 'PUT') {
        check(req.body !== undefined, 422, 'BODY_REQUIRED');
      }
      const condition = req.get('If-Match');
      const staff = actor.kind === 'exchange' ? await findActiveStaffUser(actor.user) : null;
      check(actor.kind !== 'exchange' || staff, 403, 'STAFF_REQUIRED');
      if (area === 'posts' || area === 'pages') {
        // Refuse an unauthorised request before probing whether a record exists.
        // Lock and recheck current approval inside the transaction as well.
        const current = await grants(db)
          .where({ 'p.installation': actor.installation, 'a.current_app_id': appId })
          .first();
        check(current, 403, 'INSTALLATION_REQUIRED');
        const { scopes } = unpack(current);
        check(scopes.includes('post:read'), 403, 'READ_REQUIRED');
        if (actor.kind !== 'backend') {
          const acting =
            actor.kind === 'frame'
              ? principal
              : {
                  kind: 'app',
                  method: 'oauth_authorization_code',
                  app: { id: actor.installation },
                  actingFor: userView(staff),
                  scopes,
                };
          const context = { principal: acting, user: actor.user };
          await canThis(context).read.post(objectId.parse(key));
        }
      }
      const result: { data: unknown; tag?: string } = await db.transaction(async (trx) => {
        let target: Target | undefined;
        // Content locks precede installation locks, as they do during delete capture.
        if (area === 'posts' || area === 'pages') {
          const id = objectId.parse(key);
          const [post] = await models.Post.lockForUpdate([id], {
            transacting: trx,
            columns: ['id', 'type'],
          });
          check(post?.type === (area === 'posts' ? 'post' : 'page'), 404, 'NOT_FOUND');
          target = { resource: 'posts', id };
        } else if (area === 'users' && key === 'me') {
          check(actor.kind !== 'backend', 403, 'STAFF_REQUIRED');
          const user = await trx('users').where({ id: actor.user }).forUpdate().first('status');
          check(isActiveStaffStatus(user?.status), 403, 'STAFF_REQUIRED');
          target = { resource: 'users', id: actor.user };
        } else if (area === 'site' && !key) {
          target = { resource: 'site', id: 'site' };
        }
        // Coarse lock for the prototype. Also serializes a definition migration
        // against value writes and protects the singleton's first insert.
        const row = await grants(trx)
          .where({ 'p.installation': actor.installation, 'a.current_app_id': appId })
          .forUpdate()
          .first();
        check(row, 403, 'INSTALLATION_REQUIRED');
        const g = unpack(row);
        if (area === 'secrets') {
          check(actor.kind === 'backend', 403, 'OWN_BACKEND_REQUIRED');
          return { data: await secrets(trx, g, keys, req.method, key, req.body) };
        }
        if (area === 'subscriptions' && !key) {
          check(actor.kind === 'backend', 403, 'OWN_BACKEND_REQUIRED');
          return await subscriptions(trx, g, writing ? req.body : undefined, condition);
        }
        if (area === 'metafields') {
          check(actor.kind === 'backend', 403, 'OWN_BACKEND_REQUIRED');
          const resource = z.enum(resources).parse(key);
          if (resource === 'posts') {
            check(g.scopes.includes('post:read'), 403, 'READ_REQUIRED');
          }
          return { data: await definitions(trx, g, resource, writing ? req.body : undefined) };
        }
        check(target, 404, 'UNKNOWN_ROUTE');
        if (target.resource === 'posts') {
          check(g.scopes.includes('post:read'), 403, 'READ_REQUIRED');
        }
        return writing
          ? await write(trx, g, target, req.body, condition)
          : await read(trx, g, target, actor.kind === 'frame');
      });
      if (result.tag) {
        res.set('ETag', result.tag);
      }
      res.set('Cache-Control', 'private, no-store').json(result.data);
    } catch (error) {
      next(error);
    }
  });
  const errors: express.ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof z.ZodError) {
      return res.status(422).json({ code: 'INVALID_INPUT' });
    }
    const status = err.status ?? err.statusCode ?? 500;
    if (status === 500) {
      require('@tryghost/logging').error('Unexpected error in the app data spike');
    }

    return res.status(status).json({ code: status === 500 ? 'INTERNAL' : err.code });
  };
  app.use(errors);
  return { app, backend };
}

// Attach to rows already authorised and projected by a Ghost post read. Never
// accept the ids from an untrusted request body or use a staff response here.
export async function includeApps(
  db: Knex,
  actor: Actor,
  posts: { id: string }[],
  collection: boolean,
) {
  return db.transaction(async (trx) => {
    const row = await grants(trx).where('p.installation', actor.installation).first();
    check(row, 403, 'INSTALLATION_REQUIRED');
    const g = unpack(row);
    check(
      g.scopes.includes('post:read') && (!collection || g.scopes.includes('post:browse')),
      403,
      'READ_REQUIRED',
    );
    const data = await batch(
      trx,
      g,
      'posts',
      posts.map((p) => p.id),
      actor.kind === 'frame',
    );
    return posts.map((post) => ({ ...post, apps: { [g.app]: data.get(post.id)?.data } }));
  });
}
