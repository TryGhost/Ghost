import assert from 'node:assert/strict';
import fc from 'fast-check';
import schema from '../../../core/server/data/schema/schema';
import {
  APP_PERMISSION_KEYS,
  type Column,
  primaryKey,
  hiddenColumns,
  hiddenLeafTables,
  includesFor,
  LISTED_ROUTES,
  readRequestFor,
  readsFor,
  removeAppTokens,
  scopesFor,
  appTokens,
  captureStatements,
  readsIn,
  type TableName,
} from '../../utils/app-reads';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

const RUNS = Number(process.env.APP_NONINTERFERENCE_RUNS ?? 40);
const SEED = process.env.APP_NONINTERFERENCE_SEED
  ? Number(process.env.APP_NONINTERFERENCE_SEED)
  : undefined;

// Routes a property can call any number of times without changing what the next call reads
const READ_ROUTES = LISTED_ROUTES.filter(
  ({ route }) => route.startsWith('GET ') || route === 'POST /stats/posts-member-counts',
);
const BROWSE_ROUTES = READ_ROUTES.filter(({ route }) =>
  ['GET /posts', 'GET /pages'].includes(route),
);

interface Request {
  scope: string | null;
  route: string;
  scopes: string[];
  include: string[];
  limit?: 'all' | 2;
  filter?: Key;
  order?: { key: Key; direction: 'asc' | 'desc' };
}

/** A key a post filter or order names, and the column it reads. */
interface Key {
  key: string;
  table: TableName;
  column: string;
}

// The relations a post filter can join, as the posts model names them, and their tables
const FILTER_RELATIONS: [prefix: string, table: TableName][] = [
  ['', 'posts'],
  ['', 'posts_meta'],
  ['tags.', 'tags'],
  ['authors.', 'users'],
  ['post_revisions.', 'post_revisions'],
];

// Every column of a post and of each relation it can be filtered or ordered on, from the schema
const KEYS: Key[] = FILTER_RELATIONS.flatMap(([prefix, table]) =>
  Object.keys(schema[table])
    .filter((column) => !column.startsWith('@@'))
    .map((column) => ({ key: `${prefix}${column}`, table, column })),
);
// Orders that read another table without naming it
const DERIVED_ORDERS: Key[] = [
  { key: 'sentiment', table: 'members_feedback', column: 'score' },
  { key: 'email.open_rate', table: 'emails', column: 'opened_count' },
];

function requests({ filters }: { filters: boolean }): fc.Arbitrary<Request> {
  const routes = filters ? BROWSE_ROUTES : READ_ROUTES;
  return fc
    .record({
      listed: fc.constantFrom(...routes),
      extra: fc.subarray([...APP_PERMISSION_KEYS]),
      limit: fc.option(fc.constantFrom('all' as const, 2 as const), { nil: undefined }),
      filter: filters
        ? fc.option(fc.constantFrom(...KEYS), { nil: undefined })
        : fc.constant(undefined),
      order: filters
        ? fc.option(
            fc.record({
              key: fc.constantFrom(
                ...KEYS.filter(({ key }) => !key.includes('.')),
                ...DERIVED_ORDERS,
              ),
              direction: fc.constantFrom('asc' as const, 'desc' as const),
            }),
            { nil: undefined },
          )
        : fc.constant(undefined),
    })
    .chain(({ listed, extra, limit, filter, order }) =>
      fc.subarray([...includesFor(listed.route)]).map((include) => ({
        scope: listed.scope,
        route: listed.route,
        scopes: [...new Set([...scopesFor(listed.scope, listed.route), ...extra])].sort(),
        include,
        limit,
        filter,
        order,
      })),
    );
}

type Mutation =
  | {
      kind: 'set';
      table: TableName;
      column: string;
      to: 'flip' | 'null' | 'shift' | 'text' | 'value';
      value?: string | number;
    }
  | { kind: 'delete rows'; table: TableName };

/** A change to data the request's scopes keep from an app. */
function mutationFor(column: Column): fc.Arbitrary<Mutation> {
  const { table, column: name } = column;
  const options: fc.Arbitrary<Mutation>[] = [];
  if (column.isIn) {
    options.push(
      fc
        .constantFrom(...column.isIn)
        .map((value) => ({ kind: 'set', table, column: name, to: 'value', value })),
    );
  } else if (column.type === 'boolean') {
    options.push(fc.constant({ kind: 'set', table, column: name, to: 'flip' }));
  } else if (column.type === 'integer' || column.type === 'bigInteger') {
    options.push(
      fc
        .integer({ min: 1, max: 1000 })
        .map((value) => ({ kind: 'set', table, column: name, to: 'shift', value })),
    );
  } else if (column.type === 'dateTime') {
    options.push(
      fc
        .date({ min: new Date('2000-01-01'), max: new Date('2030-01-01'), noInvalidDate: true })
        .map((date) => ({
          kind: 'set',
          table,
          column: name,
          to: 'value',
          value: date.toISOString().slice(0, 19).replace('T', ' '),
        })),
    );
  } else {
    options.push(
      fc
        .stringMatching(/^[a-z]{1,6}$/)
        .map((value) => ({ kind: 'set', table, column: name, to: 'text', value })),
    );
  }
  if (column.nullable) {
    options.push(fc.constant({ kind: 'set', table, column: name, to: 'null' }));
  }
  return fc.oneof(...options);
}

/** The tables each route reads with every scope and include, filled in before the properties run. */
const READ_BY_ROUTE = new Map<string, Set<string>>();

function mutationsFor(request: Request): fc.Arbitrary<Mutation[]> {
  const hidden = hiddenColumns(request.scopes);
  const leaves = hiddenLeafTables(request.scopes);
  // Data the route reads is where a leak can come from, but the schema's other columns stay in
  // the draw so a read nobody expected is still tried
  const read = READ_BY_ROUTE.get(request.route) ?? new Set();
  const near = hidden.filter(({ table }) => read.has(table));
  const any = fc.oneof(
    { weight: 3, arbitrary: fc.constantFrom(...(near.length ? near : hidden)).chain(mutationFor) },
    { weight: 1, arbitrary: fc.constantFrom(...hidden).chain(mutationFor) },
    {
      weight: 1,
      arbitrary: fc
        .constantFrom(...leaves)
        .map((table): Mutation => ({ kind: 'delete rows', table })),
    },
  );
  // A filter or order on a hidden column shows only when that column changes, which a uniform
  // draw over hundreds of columns rarely hits
  const named = [request.filter, request.order?.key].flatMap((key) =>
    key ? hidden.filter(({ table, column }) => table === key.table && column === key.column) : [],
  );
  if (!named.length) {
    return fc.array(any, { minLength: 1, maxLength: 3 });
  }
  return fc
    .tuple(fc.constantFrom(...named).chain(mutationFor), fc.array(any, { maxLength: 2 }))
    .map(([first, rest]) => [first, ...rest]);
}

let backups = 0;

/**
 * Applies a mutation and returns what puts the data back. The staff user the app acts as is
 * spared: whether they are active decides whether the app's token works, so an app may learn it.
 */
async function apply(
  knex: any,
  mutation: Mutation,
  actingUserId: string,
): Promise<() => Promise<void>> {
  backups += 1;
  const backup = `noninterference_backup_${backups}`;
  const { table } = mutation;
  if (mutation.kind === 'delete rows') {
    await knex.raw('create table ?? as select * from ??', [backup, table]);
    await knex(table).del();
    return async () => {
      await knex.raw('insert into ?? select * from ??', [table, backup]);
      await knex.schema.dropTable(backup);
    };
  }
  const { column } = mutation;
  const key = primaryKey(table) as string;
  await knex.raw('create table ?? as select ??, ?? from ??', [backup, key, column, table]);
  const maxlength =
    (schema[table] as Record<string, { maxlength?: number }>)[column]?.maxlength ?? 65535;
  const to = {
    flip: knex.raw('not ??', [column]),
    null: null,
    shift: knex.raw('?? + ?', [column, mutation.value]),
    text: knex.raw('left(concat(?, ??), ?)', [mutation.value, key, maxlength]),
    value: mutation.value,
  }[mutation.to];
  await knex(table)
    .modify((query: any) => table === 'users' && query.whereNot('id', actingUserId))
    .update({ [column]: to });
  return async () => {
    await knex.raw('update ?? join ?? as backup on ??.?? = backup.?? set ??.?? = backup.??', [
      table,
      backup,
      table,
      key,
      key,
      table,
      column,
      column,
    ]);
    await knex.schema.dropTable(backup);
  };
}

describe.skipIf(!isBetterAuth)(
  'What an app learns does not depend on data its scopes hide',
  function () {
    let agent: Agent;
    const knex = () => models.Base.knex;
    const tokenFor = appTokens(knex, () => fixtureManager.get('users', 0).id);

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
      // One post holds every relation: an email, a newsletter, tiers, tags and a revision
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

      const every = [...APP_PERMISSION_KEYS];
      for (const { route } of READ_ROUTES) {
        const http = await build({
          scope: null,
          route,
          scopes: every,
          include: [...includesFor(route)],
        });
        const statements = await captureStatements(knex(), () => observe(http));
        READ_BY_ROUTE.set(route, new Set(statements.flatMap((sql) => [...readsIn(sql).tables])));
      }
    });

    afterAll(async function () {
      await removeAppTokens(knex());
    });

    /** The HTTP request for a generated request, built from the data as it is before any change. */
    async function build(request: Request) {
      const read = await readRequestFor(knex(), request.route);
      assert(read, `${request.route} is not a read`);
      const query = new URLSearchParams();
      if (request.include.length) {
        query.set('include', request.include.join(','));
      }
      if (request.limit) {
        query.set('limit', String(request.limit));
      }
      if (request.filter) {
        query.set('filter', await filterFor(request.filter));
      }
      if (request.order) {
        query.set('order', `${request.order.key.key} ${request.order.direction}`);
      }
      const path = query.size ? `${read.path}?${query}` : read.path;
      return { ...read, path, token: await tokenFor(request.scopes) };
    }

    async function observe({ method, path, body: sent, token }: Awaited<ReturnType<typeof build>>) {
      let call = agent[method](path).header('Authorization', token);
      if (sent) {
        call = call.body(sent);
      }
      const response = await call;
      // Each error carries a new id
      const body = canonical(response.body).replace(/"id":"[0-9a-f-]{36}"/g, '"id":"<error>"');
      return { path, status: response.statusCode, body };
    }

    /** A filter that matches the rows holding a value the key has now. */
    async function filterFor({ key, table, column }: Key) {
      const row = await knex()(table)
        .whereNotNull(column)
        .modify(
          (query: any) =>
            table === 'users' && query.whereNot('id', fixtureManager.get('users', 0).id),
        )
        .orderBy('id')
        .first(column);
      const value = row?.[column];
      if (value === undefined || value === null) {
        return `${key}:null`;
      }
      if (typeof value === 'number' || typeof value === 'boolean') {
        return `${key}:${value}`;
      }
      const text =
        value instanceof Date
          ? value.toISOString().slice(0, 19).replace('T', ' ')
          : String(value).slice(0, 12);
      return `${key}:~'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
    }

    async function property(request: Request, mutations: Mutation[]) {
      const http = await build(request);
      const before = await observe(http);
      const again = await observe(http);
      if (again.body !== before.body) {
        assert.fail(
          `${before.path} answers differently with nothing changed:\n${firstDifference(before.body, again.body)}`,
        );
      }
      const restores: (() => Promise<void>)[] = [];
      try {
        for (const mutation of mutations) {
          restores.push(await apply(knex(), mutation, fixtureManager.get('users', 0).id));
        }
        const after = await observe(http);
        assert.equal(
          after.status,
          before.status,
          `${before.path} answered ${before.status}, then ${after.status}: ${after.body.slice(0, 300)}`,
        );
        if (after.body !== before.body) {
          assert.fail(
            `${before.path} changed with hidden data:\n${firstDifference(before.body, after.body)}`,
          );
        }
      } finally {
        for (const restore of restores.reverse()) {
          await restore();
        }
      }
    }

    function check(filters: boolean) {
      return fc.assert(
        fc.asyncProperty(
          requests({ filters }).chain((request) =>
            mutationsFor(request).map((mutations) => ({ request, mutations })),
          ),
          ({ request, mutations }) => property(request, mutations),
        ),
        { numRuns: RUNS, seed: SEED },
      );
    }

    it('returns the same response, totals and order whatever the hidden data', async function () {
      await check(false);
    }, 600_000);

    // No check refuses a filter or an order on a field an app can't read yet, so this property
    // fails within a few dozen runs. It runs only when asked, until that check exists.
    it.runIf(process.env.APP_NONINTERFERENCE_FILTERS)(
      'returns the same posts for a filter or an order whatever the hidden data',
      async function () {
        await check(true);
      },
      600_000,
    );

    // Shrunk counterexamples from the property above. Each fails until the filter and sort check
    // refuses it; then drop `.fails`.
    const posts = {
      scope: 'post:browse',
      route: 'GET /posts',
      scopes: ['post:browse'],
      include: [],
    };
    it.fails('filters posts by a staff user’s email address', async function () {
      await property(
        { ...posts, filter: { key: 'authors.email', table: 'users', column: 'email' } },
        [{ kind: 'set', table: 'users', column: 'email', to: 'text', value: 'a' }],
      );
    });
    it.fails('filters posts by a tag’s fields without tag:browse', async function () {
      await property(
        { ...posts, filter: { key: 'tags.og_title', table: 'tags', column: 'og_title' } },
        [{ kind: 'set', table: 'tags', column: 'og_title', to: 'text', value: 'a' }],
      );
    });
    it.fails('orders posts by who their email went to', async function () {
      await property(
        {
          ...posts,
          order: {
            key: {
              key: 'email_recipient_filter',
              table: 'posts',
              column: 'email_recipient_filter',
            },
            direction: 'asc',
          },
        },
        [{ kind: 'set', table: 'posts', column: 'email_recipient_filter', to: 'text', value: 'a' }],
      );
    });

    it.fails('orders posts by their members’ feedback without post:read_stats', async function () {
      await property({ ...posts, order: { key: DERIVED_ORDERS[0] as Key, direction: 'desc' } }, [
        { kind: 'delete rows', table: 'members_feedback' },
      ]);
    });

    // A real leak in what an app receives, without any filter or order: the search index lists
    // staff by when they were last updated, which isn't part of a public author. It stays failing
    // until the order no longer reads a hidden column.
    it('lists staff in the search index in the order they were last updated', async function () {
      await property(
        {
          scope: 'user:browse',
          route: 'GET /search-index/users',
          scopes: ['user:browse'],
          include: [],
        },
        [{ kind: 'set', table: 'users', column: 'updated_at', to: 'null' }],
      );
    });

    it('tells apart two responses that differ in hidden data', async function () {
      const request: Request = {
        scope: 'post:browse',
        route: 'GET /posts',
        scopes: ['post:browse'],
        include: [],
      };
      const exposed = readsFor(['post:browse']).canRead('posts', 'title');
      assert(exposed);
      await assert.rejects(() =>
        property(request, [
          { kind: 'set', table: 'posts', column: 'title', to: 'text', value: 'changed' },
        ]),
      );
    });
  },
);

/**
 * A response as JSON with each object's keys sorted. Ghost loads a post's relations in no fixed
 * order, so the same request can return them in a different key order. Arrays keep their order.
 */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, field) =>
    field && typeof field === 'object' && !Array.isArray(field)
      ? Object.fromEntries(Object.entries(field).sort(([a], [b]) => a.localeCompare(b)))
      : field,
  );
}

function firstDifference(before: string, after: string) {
  let index = 0;
  while (index < before.length && before[index] === after[index]) {
    index += 1;
  }
  const from = Math.max(0, index - 120);
  return `before: …${before.slice(from, index + 120)}…\nafter:  …${after.slice(from, index + 120)}…`;
}
