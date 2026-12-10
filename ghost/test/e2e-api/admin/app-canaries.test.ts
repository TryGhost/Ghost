import assert from 'node:assert/strict';
import {
  APP_PERMISSION_KEYS,
  appTokens,
  AUTHORITY,
  DATA_COLUMNS,
  includesFor,
  LISTED_ROUTES,
  primaryKey,
  firstListedBy,
  readRequestFor,
  readsFor,
  reloadTiers,
  removeAppTokens,
  scopesFor,
  seedRelations,
} from '../../utils/app-reads';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

// A marker names its column by its index in SEEDED: in text as `cnry<index>r`, in a number as
// 91000000 plus the index, and in a time as that many seconds after 1971-01-01
const TEXT = /cnry(\d+)r/g;
const NUMBER = /\b91(\d{6})\b/g;
const TIME = /1971-01-01T(\d\d):(\d\d):(\d\d)/g;
const TIME_ZERO = Date.UTC(1971, 0, 1);

// Columns the canary found it couldn't seed without breaking Ghost's own checks
const unseeded = new Set<string>();

function markersIn(text: string): number[] {
  return [
    ...[...text.matchAll(TEXT)].map(([, index]) => Number(index)),
    ...[...text.matchAll(NUMBER)].map(([, index]) => Number(index)),
    ...[...text.matchAll(TIME)].map(([, h, m, s]) => Number(h) * 3600 + Number(m) * 60 + Number(s)),
  ];
}

// Every text, number and time column but those a post reader may read: a post's own content is
// parsed and routed by Ghost, so a marker there breaks the post rather than tests whether it
// leaks. Columns too short for a marker, or limited to a list of values, can't hold one.
const SEEDED = DATA_COLUMNS.filter(
  ({ table, column, type, maxlength, isIn }) =>
    ((type === 'string' || type === 'text') && (maxlength === undefined || maxlength >= 12)) ||
    type === 'integer' ||
    type === 'bigInteger' ||
    type === 'dateTime',
).filter(({ table, column, isIn }) => !isIn && !readsFor(['post:browse']).canRead(table, column));

// Tables Ghost checks as it reads them: the acting staff user's permissions, and each tier, which
// it refuses to return with a currency that isn't a currency code. A free tier holds no prices,
// currency or trial days, so only paid tiers hold markers.
const CHECKED_ON_READ = new Set([...AUTHORITY, 'products']);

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
    await seedRelations(knex(), {
      id: postId,
      newsletterId: fixtureManager.get('newsletters', 0).id,
    });

    // A post with a revision, so a revision's author is read too
    const all = await tokenFor([...APP_PERMISSION_KEYS]);
    const { body: read } = await agent.get(`posts/${postId}/`).header('Authorization', all);
    const revised = await agent
      .put(`posts/${postId}/?save_revision=true`)
      .header('Authorization', all)
      .body({ posts: [{ title: 'Revised', updated_at: read.posts[0].updated_at }] });
    assert.equal(revised.statusCode, 200, JSON.stringify(revised.body));

    unseeded.clear();
    for (const [index, { table, column, type, maxlength }] of SEEDED.entries()) {
      const key = primaryKey(table) as string;
      const marker =
        type === 'dateTime'
          ? new Date(TIME_ZERO + index * 1000)
          : type === 'integer' || type === 'bigInteger'
            ? 91000000 + index
            : knex().raw('left(concat(?, ??), ?)', [`cnry${index}r`, key, maxlength ?? 65535]);
      if (!CHECKED_ON_READ.has(table)) {
        await knex()(table).update({ [column]: marker });
        continue;
      }
      // A marker in one of these columns can leave the app able to read nothing, so those
      // columns keep their values
      const rows = await knex()(table).select(key, column);
      await knex()(table)
        .modify((query: any) => table === 'products' && query.where({ type: 'paid' }))
        .update({ [column]: marker });
      reloadTiers();
      const answers = await Promise.all(
        ['posts/?limit=1', 'users/?limit=1', 'tiers/'].map((path) =>
          agent.get(path).header('Authorization', all),
        ),
      );
      if (answers.some(({ statusCode }: { statusCode: number }) => statusCode >= 300)) {
        for (const row of rows) {
          await knex()(table)
            .where(key, row[key])
            .update({ [column]: row[column] });
        }
        unseeded.add(`${table}.${column}`);
      }
    }
    reloadTiers();
  });

  let written = 0;

  /** A create, an edit or a delete, with a body the route accepts. */
  async function writeRequestFor(
    route: string,
  ): Promise<{ method: 'post' | 'put' | 'delete'; path: string; body?: object }> {
    const [method = '', path = ''] = route.split(' ');
    if (method === 'DELETE') {
      // Something the app's list route can show, made to be deleted
      const resource = path.split('/')[1] as string;
      const create = await writeRequestFor(`POST /${resource}`);
      const { body }: { body: Record<string, { id: string }[]> } = await agent
        .post(create.path)
        .header('Authorization', await tokenFor([...APP_PERMISSION_KEYS]))
        .body(create.body);
      return { method: 'delete', path: `${resource}/${body[resource]?.[0]?.id}/` };
    }
    const resource = path.split('/')[1] as 'posts' | 'pages' | 'tags';
    written += 1;
    const name = `Written by an app ${written}`;
    if (method === 'POST') {
      const body = resource === 'tags' ? { tags: [{ name }] } : { [resource]: [{ title: name }] };
      return { method: 'post' as const, path: `${resource}/`, body };
    }
    const type = resource === 'pages' ? 'page' : 'post';
    if (path.endsWith('/bulk')) {
      const { id } = await knex()('posts').where({ type }).orderBy('id').first('id');
      return {
        method: 'put' as const,
        path: `${resource}/bulk/?filter=${encodeURIComponent(`id:'${id}'`)}`,
        body: { bulk: { action: 'feature' } },
      };
    }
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

  it('finds no marker from a hidden column in any response', async function () {
    const leaks = new Map<string, Set<string>>();
    const seen = new Set<string>();
    const failures: string[] = [];
    for (const { scope, route } of LISTED_ROUTES) {
      const needed = scopesFor(scope, route);
      for (const scopes of [needed, [...new Set([...needed, ...APP_PERMISSION_KEYS])]]) {
        const { canRead } = readsFor(scopes);
        for (const include of [[], includesFor(route)]) {
          const request =
            (await readRequestFor(knex(), route, firstListed)) ?? (await writeRequestFor(route));
          const joint = request.path.includes('?') ? '&' : '?';
          const path = include.length ? `${request.path}${joint}include=${include}` : request.path;
          let call = agent[request.method](path).header('Authorization', await tokenFor(scopes));
          if (request.body) {
            call = call.body(request.body);
          }
          const response = await call;
          const asked = `${route}${include.length ? ' with every include' : ''} as an app with ${scopes.join(' ')}`;
          if (response.statusCode >= 300) {
            failures.push(`${asked} answered ${response.statusCode}`);
          }
          const text = JSON.stringify(response.headers) + JSON.stringify(response.body ?? '');
          for (const index of markersIn(text)) {
            const seeded = SEEDED[index];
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
    for (const column of [
      'tags.description',
      'newsletters.sender_email',
      'products.description',
      'products.monthly_price',
      'tags.created_at',
      // Only the tiers routes return a tier's benefits
      'benefits.name',
    ]) {
      assert(seen.has(column), `No response held ${column}`);
    }
    // eslint-disable-next-line no-console -- what the canary couldn't check belongs in its output
    console.log(`Columns left without a marker: ${[...unseeded].join(', ')}`);
    const report = [...leaks].map(
      ([asked, columns]) => `${asked} holds ${[...columns].join(', ')}`,
    );
    assert.deepEqual([...failures, ...report], []);
  }, 30_000);
});
