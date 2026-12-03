import assert from 'node:assert/strict';
import {
  APP_PERMISSION_KEYS,
  appTokens,
  DATA_COLUMNS,
  includesFor,
  LISTED_ROUTES,
  primaryKey,
  firstListedBy,
  readRequestFor,
  readsFor,
  removeAppTokens,
  scopesFor,
} from '../../utils/app-reads';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

const CANARY = /cnry(\d+)r/g;

// Every text column but those a post reader may read: a post's own content and its authors'
// public profiles are parsed and routed by Ghost, so a marker there breaks the post rather than
// tests whether it leaks. Columns too short for a marker, or limited to a list of values, can't
// hold one.
const SEEDED = DATA_COLUMNS.filter(
  ({ table, column, type, maxlength, isIn }) =>
    (type === 'string' || type === 'text') &&
    !isIn &&
    (maxlength === undefined || maxlength >= 12) &&
    !readsFor(['post:browse']).canRead(table, column),
);

// Every route an app can call is read with the scopes it needs, and again with every scope an
// app can hold, with and without every include. A marker in the response or its headers from a
// column those scopes can't read is a leak.
describe.skipIf(!isBetterAuth)('What an app reads holds nothing its scopes hide', function () {
  let agent: Agent;
  const knex = () => models.Base.knex;
  const tokenFor = appTokens(knex, () => fixtureManager.get('users', 0).id);
  const firstListed = firstListedBy(async (listPath) =>
    agent.get(listPath).header('Authorization', await tokenFor([...APP_PERMISSION_KEYS])),
  );

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init(
      'users',
      'posts',
      'newsletters',
      'members',
      'members:emails',
      'redirects',
      'clicks',
      'feedback',
    );
    const postId = fixtureManager.get('emails', 0).post_id;
    const tier = await knex()('products').where({ type: 'paid' }).first('id');
    await knex()('posts')
      .where({ id: postId })
      .update({ newsletter_id: fixtureManager.get('newsletters', 0).id, visibility: 'tiers' });
    await knex()('posts_products').insert({
      id: 'a1b2c3d4e5f6a1b2c3d4e5f6',
      post_id: postId,
      product_id: tier.id,
      sort_order: 0,
    });

    for (const [index, { table, column, maxlength }] of SEEDED.entries()) {
      const key = primaryKey(table) as string;
      await knex()(table).update({
        [column]: knex().raw('left(concat(?, ??), ?)', [`cnry${index}r`, key, maxlength ?? 65535]),
      });
    }
  });

  /** A create or an edit, with a body the route accepts. */
  async function writeRequestFor(route: string) {
    const [method = '', path = ''] = route.split(' ');
    const resource = path.split('/')[1] as 'posts' | 'pages' | 'tags';
    const name = `Written by an app ${Math.random()}`;
    if (method === 'POST') {
      const body = resource === 'tags' ? { tags: [{ name }] } : { [resource]: [{ title: name }] };
      return { method: 'post' as const, path: `${resource}/`, body };
    }
    const type = resource === 'pages' ? 'page' : 'post';
    const row =
      resource === 'tags'
        ? await knex()('tags').orderBy('id').first('id')
        : await knex()('posts').where({ type }).orderBy('id').first('id', 'updated_at');
    const record =
      resource === 'tags'
        ? { name }
        : { title: name, updated_at: new Date(row.updated_at).toISOString() };
    return {
      method: 'put' as const,
      path: `${resource}/${row.id}/`,
      body: { [resource]: [record] },
    };
  }

  afterAll(async function () {
    await removeAppTokens(knex());
  });

  it('seeds a marker in each column it checks', function () {
    const tables = new Set(SEEDED.map(({ table }) => table));
    for (const table of ['users', 'emails', 'members', 'tags', 'newsletters', 'products']) {
      assert(tables.has(table as never), table);
    }
  });

  // Fails today: an app holding only `tag:edit` receives the whole tag it edited, though no scope
  // it holds lets it read a tag. Whether an edit scope opens the record it edits is undecided.
  it('finds no marker from a hidden column in any response', async function () {
    const leaks = new Map<string, Set<string>>();
    const seen = new Set<string>();
    const failures: string[] = [];
    for (const { scope, route } of LISTED_ROUTES) {
      if (route.startsWith('DELETE ')) {
        // A delete answers 204 with no body
        continue;
      }
      const needed = scopesFor(scope, route);
      for (const scopes of [needed, [...new Set([...needed, ...APP_PERMISSION_KEYS])]]) {
        const { canRead } = readsFor(scopes);
        for (const include of [[], includesFor(route)]) {
          const request =
            (await readRequestFor(knex(), route, firstListed)) ?? (await writeRequestFor(route));
          const path = include.length ? `${request.path}?include=${include}` : request.path;
          let call = agent[request.method](path).header('Authorization', await tokenFor(scopes));
          if (request.body) {
            call = call.body(request.body);
          }
          const response = await call;
          const asked = `${route}${include.length ? ' with every include' : ''} as an app with ${scopes.join(' ')}`;
          if (response.statusCode >= 300) {
            failures.push(`${asked} answered ${response.statusCode}`);
          }
          const text = JSON.stringify(response.headers) + JSON.stringify(response.body);
          for (const [, index] of text.matchAll(CANARY)) {
            const seeded = SEEDED[Number(index)];
            const column = seeded && `${seeded.table}.${seeded.column}`;
            seen.add(column);
            if (seeded && !canRead(seeded.table, seeded.column)) {
              leaks.set(asked, (leaks.get(asked) ?? new Set()).add(column as string));
            }
          }
        }
      }
    }
    // Markers reach responses where scopes open their columns, so their absence elsewhere counts
    for (const column of ['tags.description', 'newsletters.sender_email', 'products.description']) {
      assert(seen.has(column), `No response held ${column}`);
    }
    const report = [...leaks].map(
      ([asked, columns]) => `${asked} holds ${[...columns].join(', ')}`,
    );
    assert.deepEqual([...failures, ...report], []);
  }, 300_000);
});
