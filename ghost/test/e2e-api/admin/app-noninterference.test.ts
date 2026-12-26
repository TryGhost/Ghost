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
  firstListedBy,
  readRequestFor,
  readsFor,
  reloadTiers,
  removeAppTokens,
  scopesFor,
  seedRelations,
  unreadableColumns,
  appTokens,
  captureStatements,
  readsIn,
  discoverQueryKeys,
  type SendQuery,
  type QueryKey,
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
// Fixed, so a run that fails fails again; set the variable to try other cases
const SEED = Number(process.env.APP_NONINTERFERENCE_SEED ?? 4141);
// A run reads a route a few times around a change, which takes well under a second
const PROPERTY_TIMEOUT = 10_000 + RUNS * 1_000;

// Routes a property can call any number of times without changing what the next call reads
const READ_ROUTES = LISTED_ROUTES.filter(
  ({ route }) => route.startsWith('GET ') || route === 'POST /stats/posts-member-counts',
);
interface Request {
  scope: string | null;
  route: string;
  scopes: string[];
  include: string[];
  limit?: 'all' | 2;
  filter?: QueryKey;
  order?: { key: QueryKey; direction: 'asc' | 'desc' };
}

/** The filter and order keys each browse route accepts, found before a property draws one. */
const QUERY_KEYS = new Map<string, { filters: QueryKey[]; orders: QueryKey[] }>();

function requests({ filters }: { filters: boolean }): fc.Arbitrary<Request> {
  const listed = filters
    ? READ_ROUTES.filter(({ route }) => {
        const keys = QUERY_KEYS.get(route);
        return Boolean(keys?.filters.length || keys?.orders.length);
      })
    : READ_ROUTES;
  return fc
    .record({
      listed: fc.constantFrom(...listed),
      extra: fc.subarray([...APP_PERMISSION_KEYS]),
      limit: fc.option(fc.constantFrom('all' as const, 2 as const), { nil: undefined }),
    })
    .chain(({ listed: { scope, route }, extra, limit }) => {
      const keys = QUERY_KEYS.get(route);
      const scopes = [...new Set([...scopesFor(scope, route), ...extra])].sort();
      const { canRead } = readsFor(scopes);
      // Most keys read only what the scopes open, so keys that read a hidden column are drawn
      // more often
      const maybe = (values: QueryKey[]) => {
        if (!filters || !values.length) {
          return fc.constant(undefined);
        }
        const hidden = values.filter(({ reads }) =>
          reads.some(({ table, column }) => !canRead(table, column)),
        );
        const any = fc.constantFrom(...values);
        return fc.option(
          hidden.length
            ? fc.oneof(
                { weight: 3, arbitrary: fc.constantFrom(...hidden) },
                { weight: 1, arbitrary: any },
              )
            : any,
          { nil: undefined },
        );
      };
      return fc.record({
        scope: fc.constant(scope),
        route: fc.constant(route),
        scopes: fc.constant(scopes),
        include: fc.subarray([...includesFor(route)]),
        limit: fc.constant(limit),
        filter: maybe(keys?.filters ?? []),
        order: maybe(keys?.orders ?? []).chain((key) =>
          key
            ? fc
                .constantFrom('asc' as const, 'desc' as const)
                .map((direction) => ({ key, direction }))
            : fc.constant(undefined),
        ),
      });
    });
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

// Ghost refuses to read a tier whose type disagrees with its currency, prices and trial days, a
// state it never stores. So only paid tiers change, never a tier's type, and a currency only to
// another currency code.
const CURRENCIES = ['usd', 'eur', 'gbp'];
const isCurrency = ({ table, column }: Column) => table === 'products' && column === 'currency';

/** A change to data the request's scopes keep from an app. */
function mutationFor(column: Column): fc.Arbitrary<Mutation> {
  const { table, column: name } = column;
  const options: fc.Arbitrary<Mutation>[] = [];
  const values = isCurrency(column) ? CURRENCIES : column.isIn;
  if (values) {
    options.push(
      fc
        .constantFrom(...values)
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
  if (column.nullable && !isCurrency(column)) {
    options.push(fc.constant({ kind: 'set', table, column: name, to: 'null' }));
  }
  return fc.oneof(...options);
}

/** The tables each route reads with every scope and include, filled in before the properties run. */
const READ_BY_ROUTE = new Map<string, Set<string>>();

// Default orders on hidden fields, which the known gaps below pin: the staff list by when each
// staff user was last seen, and a post's tiers by their monthly price. Remove each with its test.
const KNOWN_GAP_COLUMNS = new Set(['users.last_seen', 'products.monthly_price']);

function mutationsFor(request: Request): fc.Arbitrary<Mutation[]> {
  const hidden = hiddenColumns(request.scopes).filter(
    ({ table, column }) =>
      !KNOWN_GAP_COLUMNS.has(`${table}.${column}`) && `${table}.${column}` !== 'products.type',
  );
  const leaves = hiddenLeafTables(request.scopes);
  // Data the route reads is where a leak can come from, but the schema's other columns stay in
  // the draw so a read nobody expected is still tried
  const routeReads = READ_BY_ROUTE.get(request.route) ?? new Set();
  const near = hidden.filter(({ table }) => routeReads.has(table));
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
  // draw over hundreds of columns rarely hits. A column a filter or order names counts as hidden
  // even where a list's default order may sort by it.
  const keyReads = [request.filter, request.order?.key].flatMap((key) => key?.reads ?? []);
  const named = unreadableColumns(request.scopes).filter(({ table, column }) =>
    keyReads.some((read) => read.table === table && read.column === column),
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
    reloadTiers();
    return async () => {
      await knex.raw('insert into ?? select * from ??', [table, backup]);
      await knex.schema.dropTable(backup);
      reloadTiers();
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
    .modify((query: any) => table === 'products' && query.where({ type: 'paid' }))
    .update({ [column]: to });
  reloadTiers();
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
    reloadTiers();
  };
}

describe.skipIf(!isBetterAuth)(
  'What an app learns does not depend on data its scopes hide',
  function () {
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
      await seedRelations(knex(), {
        id: fixtureManager.get('emails', 0).post_id,
        newsletterId: fixtureManager.get('newsletters', 0).id,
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

    /**
     * Finds the filter and order keys of a browse route an app can call, once per route. Routes
     * without pagination aren't lists and take neither.
     */
    async function discover(route: string) {
      if (QUERY_KEYS.has(route)) {
        return;
      }
      const { read, send } = await sendFor(route);
      const isList =
        read?.method === 'get' &&
        read.path.split('/').length === 2 &&
        (await send('limit=1')).body?.meta?.pagination;
      QUERY_KEYS.set(
        route,
        isList ? await discoverQueryKeys(send, includesFor(route)) : { filters: [], orders: [] },
      );
    }

    /** A route's request as an app holding every scope, with a query and the SQL it runs. */
    async function sendFor(route: string) {
      const read = await readRequestFor(knex(), route, firstListed);
      const token = await tokenFor([...APP_PERMISSION_KEYS]);
      const send: SendQuery = async (query) => {
        let response: any;
        const statements = await captureStatements(knex(), async () => {
          response = await agent.get(`${read?.path}?${query}`).header('Authorization', token);
        });
        return { status: response.statusCode, body: response.body, statements };
      };
      return { read, send };
    }

    afterAll(async function () {
      await removeAppTokens(knex());
    });

    /** The HTTP request for a generated request, built from the data as it is before any change. */
    async function build(request: Request) {
      const read = await readRequestFor(knex(), request.route, firstListed);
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
    async function filterFor({ key, reads: [read] }: QueryKey) {
      const { table, column } = read as { table: TableName; column: string };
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
      await unchangedBy([request], mutations);
    }

    /** Reads each request, applies the mutations, and checks every request reads the same. */
    async function unchangedBy(reads: Request[], mutations: Mutation[]) {
      const http = await Promise.all(reads.map(build));
      const before = [];
      for (const each of http) {
        const first = await observe(each);
        const again = await observe(each);
        if (again.body !== first.body) {
          assert.fail(
            `${first.path} answers differently with nothing changed:\n${firstDifference(first.body, again.body)}`,
          );
        }
        before.push(first);
      }
      const restores: (() => Promise<void>)[] = [];
      try {
        for (const mutation of mutations) {
          restores.push(await apply(knex(), mutation, fixtureManager.get('users', 0).id));
        }
        for (const [index, each] of http.entries()) {
          const was = before[index] as Awaited<ReturnType<typeof observe>>;
          const after = await observe(each);
          assert.equal(
            after.status,
            was.status,
            `${was.path} answered ${was.status}, then ${after.status}: ${after.body.slice(0, 300)}`,
          );
          if (after.body !== was.body) {
            assert.fail(
              `${was.path} changed with hidden data:\n${firstDifference(was.body, after.body)}`,
            );
          }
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

    it(
      'returns the same response, totals and order whatever the hidden data',
      async function () {
        await check(false);
      },
      PROPERTY_TIMEOUT,
    );

    // Counts and relations are what rows a reader can't see would change, so every read route is
    // read with the scopes it needs before and after every row hidden from them is gone. Routes
    // whose scopes hide the same tables share one deletion.
    it('returns every route the same with every row its scopes hide gone', async function () {
      const groups = new Map<string, Request[]>();
      for (const { scope, route } of READ_ROUTES) {
        const scopes = scopesFor(scope, route);
        const tables = hiddenLeafTables(scopes).join(' ');
        const request = { scope, route, scopes, include: [...includesFor(route)] };
        groups.set(tables, [...(groups.get(tables) ?? []), request]);
      }
      for (const [tables, grouped] of groups) {
        const filled: TableName[] = [];
        for (const table of tables.split(' ') as TableName[]) {
          if (table && (await knex()(table).first())) {
            filled.push(table);
          }
        }
        await unchangedBy(
          grouped,
          filled.map((table): Mutation => ({ kind: 'delete rows', table })),
        );
      }
    }, 30_000);

    // No check refuses a filter or an order on a field an app can't read yet, so this property
    // fails within a few dozen runs. It runs only when asked, until that check exists.
    it.runIf(process.env.APP_NONINTERFERENCE_FILTERS)(
      'returns the same posts for a filter or an order whatever the hidden data',
      async function () {
        for (const { route } of READ_ROUTES) {
          await discover(route);
        }
        await check(true);
      },
      // Finding the keys tries every name on every list route, which takes about a minute
      120_000 + PROPERTY_TIMEOUT,
    );

    const posts: Request = {
      scope: 'post:browse',
      route: 'GET /posts',
      scopes: ['post:browse'],
      include: [],
    };
    const staff: Request = {
      scope: 'user:browse',
      route: 'GET /users',
      scopes: ['user:browse'],
      include: [],
    };

    // Known gaps. Each states what Ghost should do and passes while the property still fails for
    // that request, so it fails once Ghost behaves; then change it to assert the property holds.

    // Closed by the filter and sort check in BER-4141 refusing a filter on a staff user's email
    it('returns the same posts for a filter on their authors’ email addresses', async function () {
      const filter = { key: 'authors.email', reads: [{ table: 'users', column: 'email' }] };
      await assert.rejects(
        () =>
          property({ ...posts, filter }, [
            { kind: 'set', table: 'users', column: 'email', to: 'text', value: 'a' },
          ]),
        { message: /^posts\/\?filter=authors\.email\S* changed with hidden data:/ },
      );
    });

    // Closed by the filter and sort check in BER-4141 refusing a filter on a staff user's email
    it('returns the same staff for a filter on their email addresses', async function () {
      const filter = { key: 'email', reads: [{ table: 'users', column: 'email' }] };
      await assert.rejects(
        () =>
          property({ ...staff, filter }, [
            { kind: 'set', table: 'users', column: 'email', to: 'text', value: 'a' },
          ]),
        { message: /^users\/\?filter=email\S* changed with hidden data:/ },
      );
    });

    // Closed by the filter and sort check in BER-4141 refusing a filter on a post's tags without
    // tag:read
    it('returns the same posts for a filter on their tags’ fields without tag:read', async function () {
      const filter = { key: 'tags.og_title', reads: [{ table: 'tags', column: 'og_title' }] };
      await assert.rejects(
        () =>
          property({ ...posts, filter }, [
            { kind: 'set', table: 'tags', column: 'og_title', to: 'text', value: 'a' },
          ]),
        { message: /^posts\/\?filter=tags\.og_title\S* changed with hidden data:/ },
      );
    });

    // Closed by the filter and sort check in BER-4141 refusing a sort on a field no app reads
    it('returns posts in the same order for a sort on who their email goes to', async function () {
      const key = {
        key: 'email_recipient_filter',
        reads: [{ table: 'posts', column: 'email_recipient_filter' }],
      };
      await assert.rejects(
        () =>
          property({ ...posts, order: { key, direction: 'asc' } }, [
            {
              kind: 'set',
              table: 'posts',
              column: 'email_recipient_filter',
              to: 'text',
              value: 'a',
            },
          ]),
        { message: /^posts\/\?order=email_recipient_filter\S* changed with hidden data:/ },
      );
    });

    // Closed by the filter and sort check in BER-4141 refusing a sort on a post's stats without
    // post:read_stats
    it('returns posts in the same order for a sort on their members’ feedback without post:read_stats', async function () {
      const key = { key: 'sentiment', reads: [{ table: 'members_feedback', column: 'score' }] };
      await assert.rejects(
        () =>
          property({ ...posts, order: { key, direction: 'desc' } }, [
            { kind: 'delete rows', table: 'members_feedback' },
          ]),
        { message: /^posts\/\?order=sentiment\S* changed with hidden data:/ },
      );
    });

    // A list's default order may sort by when its rows were created, but a filter or sort the app
    // sends reads the field it names. Closed by the filter and sort check in BER-4141 refusing a
    // filter on a staff user's private fields.
    it('returns the same staff for a filter on when they were created', async function () {
      const filter = { key: 'created_at', reads: [{ table: 'users', column: 'created_at' }] };
      await assert.rejects(
        () =>
          property({ ...staff, filter }, [
            {
              kind: 'set',
              table: 'users',
              column: 'created_at',
              to: 'value',
              value: '2030-01-01 00:00:00',
            },
          ]),
        { message: /^users\/\?filter=created_at\S* changed with hidden data:/ },
      );
    });

    // The staff list is sorted by when each staff user was last seen, a private field. Closed when
    // the list sorts a reader without user:read_private by fields it can read, which the filter and
    // sort check in BER-4141 has to settle. Remove `users.last_seen` from KNOWN_GAP_COLUMNS then.
    it('lists staff in the same order whenever they were last seen', async function () {
      await assert.rejects(
        () =>
          property(staff, [
            {
              kind: 'set',
              table: 'users',
              column: 'last_seen',
              to: 'value',
              value: '2030-01-01 00:00:00',
            },
          ]),
        { message: /^users\/ changed with hidden data:/ },
      );
    });

    // A post lists the site's tiers in order of their monthly price, which a reader without
    // product:read can't read. Closed when Ghost orders them for such a reader by fields it can
    // read, which the filter and sort check in BER-4141 has to settle with the staff list's order.
    // Remove `products.monthly_price` from KNOWN_GAP_COLUMNS then.
    it('lists a post’s tiers in the same order whatever their prices', async function () {
      await assert.rejects(
        () =>
          property({ ...posts, include: ['tiers'] }, [
            { kind: 'set', table: 'products', column: 'monthly_price', to: 'null' },
          ]),
        { message: /^posts\/\?include=tiers changed with hidden data:/ },
      );
    });

    it('tells apart two responses that differ in rows the scopes count', async function () {
      const scopes = ['post:browse', 'post:read_stats'];
      assert(readsFor(scopes).canCount('members_click_events'));
      await assert.rejects(
        () =>
          property({ ...posts, scopes, include: ['count.clicks'] }, [
            { kind: 'delete rows', table: 'members_click_events' },
          ]),
        { message: /^posts\/\?include=count\.clicks changed with hidden data:/ },
      );
    });

    it('tells apart two responses that differ in data the scopes open', async function () {
      assert(readsFor(posts.scopes).canRead('posts', 'title'));
      await assert.rejects(
        () =>
          property(posts, [
            { kind: 'set', table: 'posts', column: 'title', to: 'text', value: 'changed' },
          ]),
        { message: /^posts\/ changed with hidden data:/ },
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
