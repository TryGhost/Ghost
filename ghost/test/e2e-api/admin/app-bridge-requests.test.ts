import assert from 'node:assert/strict';
import type { AppPermissionKey } from '@tryghost/app-contracts';
import {
  emails,
  newsletters,
  pages,
  posts,
} from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import { generateTestAppKeys, type TestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { appRequests } from '../../utils/app-requests';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Post = Record<string, unknown> & { id: string; count?: Record<string, number> };

// The fields of each relation that Ghost returns with a post whatever scopes the app has
const IDENTIFYING = ['id', 'name', 'slug'];
const ALWAYS_RETURNED: Record<string, string[]> = {
  tags: IDENTIFYING,
  primary_tag: IDENTIFYING,
  authors: IDENTIFYING,
  primary_author: IDENTIFYING,
  tiers: IDENTIFYING,
  newsletter: IDENTIFYING,
  email: ['id', 'post_id', 'status'],
};

// The fields post:read_stats adds to a post's email and newsletter
const ADDED_BY_STATS: Record<string, string[]> = {
  email: Object.keys(emails.emailDelivery.shape),
  newsletter: ['count'],
};

/**
 * Returns the fields of a post or page that the app scopes in these tests don't cover: its stats,
 * unless the app has `post:read_stats`, and any relation field that isn't in `ALWAYS_RETURNED`
 * or, with `post:read_stats`, in `ADDED_BY_STATS`.
 */
function uncovered(post: Post, { stats = false } = {}): string[] {
  const found = ['email_segment', ...(stats ? [] : ['count', 'sentiment'])].filter(
    (key) => key in post,
  );
  for (const [relation, always] of Object.entries(ALWAYS_RETURNED)) {
    const allowed = [...always, ...((stats && ADDED_BY_STATS[relation]) || [])];
    for (const related of [post[relation] ?? []].flat() as Array<Record<string, unknown>>) {
      found.push(
        ...Object.keys(related)
          .filter((key) => !allowed.includes(key))
          .map((key) => `${relation}.${key}`),
      );
    }
  }
  for (const author of revisionAuthors(post)) {
    found.push(
      ...Object.keys(author)
        .filter((key) => !IDENTIFYING.includes(key))
        .map((key) => `post_revisions.author.${key}`),
    );
  }
  return found;
}

/** The authors of a post's revisions, for the revisions that have one. */
function revisionAuthors(post: Post) {
  const revisions = (post.post_revisions ?? []) as Array<{ author?: Record<string, unknown> }>;
  return revisions.flatMap(({ author }) => (author ? [author] : []));
}

/**
 * Admin's bridge sends an app's request as the app wrote it, and Ghost's server holds the answer
 * to the app's scopes. Each test sends requests through the bridge's check and on to the Admin
 * API with an app's token, and fails when an answer holds something the app has no scope for.
 */
describe.skipIf(!isBetterAuth)('What an app gets through Admin’s bridge', function () {
  type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & { [key: string]: any };
  let agent: Agent;
  let keys: TestAppKeys;
  const knex = () => models.Base.knex;
  const owner = () => fixtureManager.get('users', 0);

  /** Sends requests as Admin does for an app approved for `scopes`, acting for the Owner. */
  async function appWith(scopes: AppPermissionKey[]) {
    const installationId = await insertTestInstallation(knex(), { scopes, keys });
    const { token } = await issueTestAppToken(knex(), {
      installationId,
      userId: owner().id,
      clientScopes: scopes,
    });
    const { bridged } = appRequests(agent, token, scopes);
    return (method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) =>
      bridged({ method, path, body });
  }

  /**
   * What Ghost answers an app that reads and writes posts and pages, and has the `extra` scopes,
   * when it lists them, adds one, edits it and reads it, naming every include or none.
   */
  async function answersTo(include: 'every include' | 'no include', extra: AppPermissionKey[]) {
    const send = await appWith(['post:browse', 'post:read', 'post:add', 'post:edit', ...extra]);
    const answers: Array<{ label: string; resource: 'posts' | 'pages'; items: Post[] }> = [];

    for (const [resource, contract] of [
      ['posts', posts],
      ['pages', pages],
    ] as const) {
      const query = include === 'every include' ? `?include=${contract.INCLUDES}` : '';
      const list = `/${resource}/?limit=all${query.replace('?', '&')}`;
      const ask = async (method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) => {
        const label = `${method} ${path}`;
        const answer = await send(method, path, body);
        assert.ok(
          'status' in answer && answer.status < 300,
          `${label}: ${JSON.stringify(answer).slice(0, 600)}`,
        );
        const items: Post[] = answer.body[resource];
        answers.push({ label, resource, items });
        return items;
      };

      const listed = await ask('GET', list);
      assert.ok(
        resource === 'pages' || listed.some((post) => post.email),
        `GET ${list} lists a post that was sent as an email`,
      );
      const [made] = await ask('POST', `/${resource}/${query}`, {
        [resource]: [{ title: 'From an app' }],
      });
      await ask('PUT', `/${resource}/${made!.id}/${query}`, {
        [resource]: [{ updated_at: made!.updated_at }],
      });
      await ask('GET', `/${resource}/${made!.id}/${query}`);
    }
    return answers;
  }

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'newsletters', 'members', 'members:emails');
    keys = await generateTestAppKeys();
    agent.clearCookies();
  });

  afterEach(async function () {
    await knex()('oauth_access_tokens').del();
    await knex()('oauth_clients').del();
    await knex()('app_installation_manifests').del();
    await knex()('app_installations').del();
    await knex()('user_sessions').del();
  });

  it('sends an include the app’s scopes don’t cover, and Ghost answers with only what they cover', async function () {
    const answers = await answersTo('every include', []);
    for (const { label, items } of answers) {
      for (const post of items) {
        assert.deepEqual(uncovered(post), [], label);
        assert.ok('authors' in post && 'tags' in post && 'post_revisions' in post, label);
      }
    }
    assert.ok(answers.some(({ items }) => items.some((post) => revisionAuthors(post).length > 0)));

    // The same requests give an app with post:read_stats the stats they include
    const contracts = { posts, pages };
    for (const { label, resource, items } of await answersTo('every include', [
      'post:read_stats',
    ])) {
      for (const post of items) {
        assert.deepEqual(uncovered(post, { stats: true }), [], label);
        const missing = contracts[resource].INCLUDES.filter((include) =>
          include === 'sentiment'
            ? !('sentiment' in post)
            : include.startsWith('count.') && !(include.slice(6) in (post.count ?? {})),
        );
        assert.deepEqual(missing, [], label);
      }
    }
  });

  it("sends an include of a newsletter's member counts, which Ghost answers only with post:read_stats", async function () {
    const path = `/newsletters/?include=${newsletters.INCLUDES}`;
    for (const [extra, expected] of [
      [[], ['posts']],
      [['post:read_stats'], ['active_members', 'members', 'posts']],
    ] as const) {
      const send = await appWith(['newsletter:browse', ...extra]);
      const answered = await send('GET', path);

      assert.ok('status' in answered && answered.status === 200, JSON.stringify(answered));
      assert.ok(answered.body.newsletters.length > 0);
      for (const newsletter of answered.body.newsletters) {
        assert.deepEqual(Object.keys(newsletter.count).sort(), expected);
      }
    }
  });

  // Ghost's default includes hold a post's click count and a page's signup counts, on a write as
  // on a read
  it('answers a request that names no include with Ghost’s default includes, and their stats only with post:read_stats', async function () {
    const relations = {
      posts: ['tags', 'authors', 'tiers', 'email', 'newsletter'],
      pages: ['tags', 'authors', 'tiers'],
    };
    // Ghost adds the two feedback counts, as 0, wherever a post has counts
    const counts = {
      posts: ['clicks', 'negative_feedback', 'positive_feedback'],
      pages: ['negative_feedback', 'paid_conversions', 'positive_feedback', 'signups'],
    };

    for (const { label, resource, items } of await answersTo('no include', [])) {
      for (const post of items) {
        assert.deepEqual(uncovered(post), [], label);
        assert.deepEqual(
          relations[resource].filter((relation) => !(relation in post)),
          [],
          label,
        );
      }
    }
    for (const { label, resource, items } of await answersTo('no include', ['post:read_stats'])) {
      for (const post of items) {
        assert.deepEqual(uncovered(post, { stats: true }), [], label);
        assert.deepEqual(Object.keys(post.count ?? {}).sort(), counts[resource], label);
        assert.ok(!('sentiment' in post), label);
      }
    }
  });

  // Ghost doesn't refuse a sort by a field the app can't read yet, so the bridge does
  it('refuses a list of posts sorted by their stats without post:read_stats, and sends it with', async function () {
    const path = '/posts/?order=sentiment%20desc';
    const withoutStats = await appWith(['post:browse']);
    const withStats = await appWith(['post:browse', 'post:read_stats']);

    assert.deepEqual(await withoutStats('GET', path), { refused: 'blocked' });
    // With `fields`, Ghost loads none of its default includes to sort by
    for (const sorted of [
      path,
      '/posts/?fields=id,title&order=sentiment%20desc',
      '/pages/?fields=id,title&order=sentiment%20desc',
    ]) {
      const answered = await withStats('GET', sorted);
      assert.ok(
        'status' in answered && answered.status === 200,
        `GET ${sorted}: ${JSON.stringify(answered).slice(0, 600)}`,
      );
    }
  });

  // Ghost ignores `fields` on a write, so the answer holds Ghost's default includes. The app
  // reads posts too, as a write answers an app that doesn't with little more than an id.
  it('answers a write with nothing the app has no scope for, whatever fields it asks for', async function () {
    const send = await appWith(['post:read', 'post:add', 'post:edit']);

    for (const resource of ['posts', 'pages'] as const) {
      for (const query of ['', '?fields=id', '?fields=id,title&formats=lexical']) {
        const made = await send('POST', `/${resource}/${query}`, {
          [resource]: [{ title: 'From an app' }],
        });
        assert.ok('status' in made && made.status === 201, `POST /${resource}/${query}`);
        assert.deepEqual(uncovered(made.body[resource][0]), [], `POST /${resource}/${query}`);

        const { id, updated_at: updatedAt } = made.body[resource][0];
        const edited = await send('PUT', `/${resource}/${id}/${query}`, {
          [resource]: [{ updated_at: updatedAt }],
        });
        assert.ok('status' in edited && edited.status === 200, `PUT /${resource}/:id/${query}`);
        assert.deepEqual(uncovered(edited.body[resource][0]), [], `PUT /${resource}/:id/${query}`);
      }
    }
  });

  it('sends on a write that names a newsletter, for Ghost to refuse an app without the scope', async function () {
    const send = await appWith(['post:add', 'post:edit', 'post:set_status']);
    const made = await send('POST', '/posts/', { posts: [{ title: 'From an app' }] });
    assert.ok('status' in made && made.status === 201);
    const { id, updated_at: updatedAt } = made.body.posts[0];

    const refused = await send(
      'PUT',
      `/posts/${id}/?newsletter=${fixtureManager.get('newsletters', 0).slug}`,
      { posts: [{ updated_at: updatedAt, status: 'published' }] },
    );

    assert.ok('status' in refused && refused.status === 403);
    assert.equal(refused.body.errors[0].code, 'APP_SCOPE_REQUIRED');
  });

  // Ghost leaves its default includes out of a read that asks for `fields`
  it('answers a read with the fields it asks for, and nothing else', async function () {
    const send = await appWith(['post:browse', 'post:read']);
    const postId = fixtureManager.get('posts', 0).id;

    for (const path of ['/posts/', `/posts/${postId}/`, '/pages/']) {
      const resource = path.startsWith('/posts') ? 'posts' : 'pages';
      for (const fields of ['id,title', 'id', 'title,slug']) {
        const answered = await send('GET', `${path}?fields=${fields}`);
        const label = `GET ${path}?fields=${fields}`;
        assert.ok(
          'status' in answered && answered.status === 200,
          `${label}: ${JSON.stringify(answered).slice(0, 600)}`,
        );
        const asked = fields.split(',');
        for (const post of answered.body[resource] as Post[]) {
          // The fields asked for, and the id Ghost adds to a read of one post
          const unasked = Object.keys(post).filter((key) => !asked.includes(key) && key !== 'id');
          assert.deepEqual(unasked, [], label);
        }
      }
    }
  });
});
