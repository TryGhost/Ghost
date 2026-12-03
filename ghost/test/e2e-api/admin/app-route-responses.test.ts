import assert from 'node:assert/strict';
import { APP_ROUTES, UNSCOPED_APP_ROUTES } from '@tryghost/app-contracts';
import * as admin from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import { adminApiRoutes } from '../../utils/admin-api-routes';
import { generateTestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');
const { markdownToLexical } = require('../../utils/fixtures/data-generator');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

const LISTED: [scope: string | null, route: string][] = [
  ...Object.entries(APP_ROUTES).flatMap(([scope, routes]) =>
    routes.map((route): [string, string] => [scope, route]),
  ),
  ...UNSCOPED_APP_ROUTES.map((route): [null, string] => [null, route]),
];

/**
 * The scope each resource a post holds needs beyond the fields the post names it by. The post's
 * own scope covers those.
 */
const HELD_SCOPES: Record<string, string> = {
  tags: 'tag:read',
  primary_tag: 'tag:read',
  authors: 'user:read',
  primary_author: 'user:read',
  author: 'user:read',
  tiers: 'product:read',
  newsletter: 'newsletter:read',
};
const NAMED = new Set(['id', 'name', 'slug']);

/** The scope each field of an email needs beyond its status, which comes with the post. */
const EMAIL_SCOPES: Record<string, string> = {
  ...Object.fromEntries(
    Object.keys(admin.emails.emailDelivery.shape).map((key) => [key, 'post:read_stats']),
  ),
  ...Object.fromEntries(
    Object.keys(admin.emails.emailContent.shape).map((key) => [key, 'email:read']),
  ),
};

// What a post's email went out with, which no scope opens to an app
const EMAIL_SUBJECT = 'A subject only staff see';
const RECIPIENT_FILTER = 'label:only-staff-see-this-filter';
const ERROR_DATA = 'error data only staff see';
const LAST_SEEN = '2001-02-03T04:05:06.000Z';

// Every route an app can call answers it with only what the app's scopes cover. The test takes its
// routes from the lists apps are held to, so a route added to them is covered here too.
describe.skipIf(!isBetterAuth)('What every route listed for apps returns an app', function () {
  let agent: Agent;
  const knex = () => models.Base.knex;
  const ids: Record<string, { id: string; slug: string; uuid?: string }> = {};
  let secrets: string[];
  let staffIds: Set<string>;
  let publicAuthorKeys: Set<string>;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    const content = await agentProvider.getContentAPIAgent();
    await fixtureManager.init(
      'users',
      'posts',
      'newsletters',
      'members',
      'members:emails',
      'redirects',
      'clicks',
      'feedback',
      'api_keys',
    );
    await agent.loginAsOwner();

    // One post holds every relation: an email, a newsletter, tiers, tags and a revision
    const postId = fixtureManager.get('emails', 0).post_id;
    const { body: tiers } = await agent.get('tiers/?filter=type:paid&limit=1').expectStatus(200);
    const { body: read } = await agent.get(`posts/${postId}/`).expectStatus(200);
    await agent
      .put(`posts/${postId}/?save_revision=true`)
      .body({
        posts: [
          {
            lexical: markdownToLexical('revised'),
            visibility: 'tiers',
            tiers: [{ id: tiers.tiers[0].id }],
            updated_at: read.posts[0].updated_at,
          },
        ],
      })
      .expectStatus(200);
    await knex()('posts')
      .where({ id: postId })
      .update({
        newsletter_id: fixtureManager.get('newsletters', 0).id,
        email_recipient_filter: RECIPIENT_FILTER,
      });
    await knex()('emails').where({ post_id: postId }).update({
      subject: EMAIL_SUBJECT,
      recipient_filter: RECIPIENT_FILTER,
      error_data: ERROR_DATA,
    });
    await knex()('users').update({ last_seen: new Date(LAST_SEEN) });

    ids.posts = await knex()('posts').where({ id: postId }).first('id', 'slug', 'uuid');
    ids.pages = await knex()('posts').where({ type: 'page' }).first('id', 'slug', 'uuid');
    ids.tags = await knex()('tags').first('id', 'slug');
    ids.tiers = await knex()('products').where({ type: 'paid' }).first('id', 'slug');
    ids.newsletters = await knex()('newsletters').first('id', 'slug');
    ids.users = await knex()('users')
      .where({ id: fixtureManager.get('users', 0).id })
      .first('id', 'slug');

    const users = await knex()('users').select('id', 'email');
    staffIds = new Set(users.map((user: { id: string }) => user.id));
    secrets = [
      EMAIL_SUBJECT,
      RECIPIENT_FILTER,
      ERROR_DATA,
      LAST_SEEN,
      ...users.map((user: { email: string }) => user.email),
      ...(await knex()('members').pluck('email')),
      ...(await knex()('roles').pluck('id')),
    ];

    // A staff user's public details are those the Content API shows anyone
    await content.authenticate();
    const { body: authors } = await content
      .get('authors/?limit=all&include=count.posts')
      .expectStatus(200);
    publicAuthorKeys = new Set(authors.authors.flatMap((author: object) => Object.keys(author)));
  });

  afterAll(async function () {
    await knex()('oauth_access_tokens').del();
    await knex()('oauth_clients').del();
    await knex()('app_installation_manifests').del();
    await knex()('app_installations').del();
    await knex()('user_sessions').del();
  });

  async function tokenFor(scopes: string[]) {
    const keys = await generateTestAppKeys();
    const installationId = await insertTestInstallation(knex(), { scopes, keys });
    const { token } = await issueTestAppToken(knex(), {
      installationId,
      userId: fixtureManager.get('users', 0).id,
      clientScopes: scopes,
    });
    return `Bearer ${token}`;
  }

  /** The scopes an app needs for a route: its scope, and the permission a finer scope adds to. */
  function scopesFor(scope: string | null, route: string): string[] {
    if (!scope) {
      return [];
    }
    const shape = (each: string) => each.replace(/:[a-z_]+/gi, ':');
    const mounted = adminApiRoutes().find((each) => shape(each.route) === shape(route));
    return mounted?.finerScope && mounted.permissionKey ? [scope, mounted.permissionKey] : [scope];
  }

  /** A request for a route, made with real ids and bodies. Throws for a route it can't build. */
  async function requestFor(route: string) {
    const [method = '', path = ''] = route.split(' ');
    const cantBuild = (what: string) =>
      new Error(`The guard can't build ${what} for ${route}. Teach it to, in requestFor().`);
    // The resource a route acts on is the last fixed segment before its parameters
    let resource = '';
    const parts: string[] = [];
    for (const segment of path.split('/').slice(1)) {
      if (!segment.startsWith(':')) {
        resource = segment === 'slug' ? resource : segment;
        parts.push(segment);
      } else if (resource === 'slugs') {
        // A slug generated for a post's title, and for the post it belongs to
        parts.push({ ':type': 'post', ':name': 'a title', ':id': ids.posts.id }[segment] ?? '');
      } else if ((segment === ':id' || segment === ':slug') && ids[resource]) {
        const target = method === 'DELETE' ? await disposable(resource) : ids[resource];
        parts.push(segment === ':id' ? target.id : target.slug);
      } else {
        throw cantBuild(`a value for ${segment}`);
      }
    }
    return { method: method.toLowerCase(), path: `${parts.join('/')}/`, body: await body() };

    async function body() {
      if (method === 'GET' || method === 'DELETE') {
        return undefined;
      }
      if (route === 'POST /stats/posts-visitor-counts') {
        return { postUuids: [ids.posts.uuid] };
      }
      if (route === 'POST /stats/posts-member-counts') {
        return { postIds: [ids.posts.id] };
      }
      if (resource === 'posts' || resource === 'pages') {
        const edited = method === 'PUT' && (await knex()('posts').where({ id: parts[1] }).first());
        return {
          [resource]: [
            {
              title: 'Written by an app',
              ...(edited && { updated_at: new Date(edited.updated_at).toISOString() }),
            },
          ],
        };
      }
      if (resource === 'tags') {
        return { tags: [{ name: `Written by an app ${Math.random()}` }] };
      }
      throw cantBuild('a body');
    }
  }

  async function disposable(resource: string) {
    if (resource === 'tags') {
      return (
        await models.Tag.add(
          { name: `Deleted by an app ${Math.random()}` },
          { context: { internal: true } },
        )
      ).toJSON();
    }
    if (resource === 'posts' || resource === 'pages') {
      return (
        await models.Post.add(
          { title: 'Deleted by an app', type: resource.slice(0, -1) },
          { context: { internal: true } },
        )
      ).toJSON();
    }
    throw new Error(`The guard can't make a ${resource} to delete. Teach it to, in disposable().`);
  }

  /** Every way the response breaks what the app's scopes allow, as a path and what is wrong. */
  function problemsIn(body: unknown, scopes: string[]) {
    const problems: string[] = [];
    const text = JSON.stringify(body) ?? '';
    for (const secret of secrets) {
      if (text.includes(secret)) {
        problems.push(`holds "${secret}"`);
      }
    }
    (function walk(value: unknown, at: string, parent: string) {
      if (Array.isArray(value)) {
        value.forEach((item) => walk(item, `${at}[]`, parent));
        return;
      }
      if (typeof value !== 'object' || value === null) {
        return;
      }
      const object = value as Record<string, unknown>;
      if (typeof object.id === 'string' && staffIds.has(object.id)) {
        const extra = Object.keys(object).filter((key) => !publicAuthorKeys.has(key));
        if (extra.length) {
          problems.push(`${at} is a staff user with ${extra.join(', ')}`);
        }
      }
      for (const [key, field] of Object.entries(object)) {
        // The root holds the resource the route is for, which the route's scope covers. Below
        // it, every count but a post count is about members.
        let needed: string | undefined;
        if (parent === 'count') {
          needed = key === 'posts' ? undefined : 'post:read_stats';
        } else if (parent === 'email') {
          needed = EMAIL_SCOPES[key];
        } else if (HELD_SCOPES[parent] && at.split('.').length > 2) {
          // A count under a held resource is checked as a count
          needed = NAMED.has(key) || key === 'count' ? undefined : HELD_SCOPES[parent];
        } else if (at && key === 'sentiment') {
          needed = 'post:read_stats';
        }
        if (needed && !scopes.includes(needed)) {
          problems.push(`${at}.${key} needs ${needed}`);
        }
        walk(field, `${at}.${key}`, key);
      }
    })(body, '', '');
    return problems;
  }

  async function check(scope: string | null, route: string, include?: readonly string[]) {
    const scopes = scopesFor(scope, route);
    const request = await requestFor(route);
    const path = include ? `${request.path}?include=${include}` : request.path;
    let call = agent[request.method](path).header('Authorization', await tokenFor(scopes));
    if (request.body) {
      call = call.body(request.body);
    }
    const response = await call;
    assert(
      response.statusCode < 300,
      `${route} answered ${response.statusCode}: ${JSON.stringify(response.body)}`,
    );
    assert.deepEqual(problemsIn(response.body, scopes), [], `${route} as an app with ${scopes}`);
    return response.body;
  }

  for (const [scope, route] of LISTED) {
    it(`${route} returns an app with ${scope ?? 'no scope'} only what its scopes cover`, async function () {
      agent.clearCookies();
      await check(scope, route);
      const [method, path = ''] = route.split(' ');
      const resource = path.split('/')[1] as keyof typeof admin;
      const includes = (admin[resource] as { INCLUDES?: readonly string[] } | undefined)?.INCLUDES;
      if (method === 'GET' && includes) {
        await check(scope, route, includes);
      }
    });
  }

  it('finds a response that breaks what an app’s scopes allow', function () {
    const post = {
      id: ids.posts.id,
      tags: [{ id: 'tag-1', name: 'News', slug: 'news', description: 'All the news' }],
      email: { id: 'email-1', status: 'submitted', opened_count: 1, html: '<p>Hi</p>' },
      count: { members: 1, posts: 1 },
    };

    assert.deepEqual(problemsIn({ posts: [post] }, ['post:read']), [
      '.posts[].tags[].description needs tag:read',
      '.posts[].email.opened_count needs post:read_stats',
      '.posts[].email.html needs email:read',
      '.posts[].count.members needs post:read_stats',
    ]);
    assert.deepEqual(problemsIn({ subject: EMAIL_SUBJECT }, []), [`holds "${EMAIL_SUBJECT}"`]);
  });
});
