import { APP_PERMISSION_KEYS, APP_ROUTES, UNSCOPED_APP_ROUTES } from '@tryghost/app-contracts';
import type { Knex } from 'knex';
import schema from '../../core/server/data/schema/schema';
import * as admin from '../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import * as content from '../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';
import { adminApiRoutes } from './admin-api-routes';
import { generateTestAppKeys } from './app-identity';
import { insertTestInstallation, issueTestAppToken } from './app-installations';

/**
 * What an app may learn, written from the requirement rather than read from the code that
 * enforces it: for each scope, the tables whose rows it may count and the columns it may read.
 * Every other column in the schema is hidden, so a column added to the schema is hidden until
 * this says otherwise. A scope missing here opens nothing to a reader.
 */
interface Reads {
  /** Columns the scope opens, by table. `'*'` opens every column of the table. */
  columns: Record<string, readonly string[] | '*'>;
  /** Tables the scope lets a reader count rows of, through a relation or a count. */
  rows: readonly string[];
}

// A staff user as anyone may see them: the Content API's author, as its response record says
const PUBLIC_AUTHOR = Object.keys(content.authors.record.shape).filter((key) =>
  Object.hasOwn(schema.users, key),
);

const allBut = (table: TableName, ...hidden: string[]) =>
  columnsOf(table).filter((column) => !hidden.includes(column));

// What names a related resource where a post holds it
const NAMED = ['name', 'slug'];

// A post with every resource it holds, each as no more than its name, and its email as no more
// than whether it was sent
const POSTS: Reads = {
  columns: {
    posts: allBut('posts', 'email_recipient_filter'),
    posts_meta: '*',
    post_revisions: '*',
    posts_authors: '*',
    posts_tags: '*',
    posts_products: '*',
    users: NAMED,
    // Internal tags are ordinary tags, so whether a tag is internal is no secret
    tags: [...NAMED, 'visibility'],
    products: NAMED,
    newsletters: NAMED,
    emails: ['status'],
  },
  rows: [
    'posts',
    'posts_meta',
    'posts_authors',
    'post_revisions',
    'users',
    'posts_tags',
    'tags',
    'posts_products',
    'products',
    'newsletters',
    'emails',
  ],
};
const TAGS: Reads = { columns: { tags: '*', posts_tags: '*' }, rows: ['tags', 'posts_tags'] };
// Stripe's price ids are Ghost's link to Stripe, not part of a tier
const TIERS: Reads = {
  columns: {
    products: allBut('products', 'monthly_price_id', 'yearly_price_id'),
    posts_products: '*',
  },
  rows: ['products', 'posts_products'],
};
const NEWSLETTERS: Reads = { columns: { newsletters: '*' }, rows: ['newsletters'] };
const STAFF: Reads = {
  columns: { users: PUBLIC_AUTHOR },
  rows: ['users', 'posts', 'posts_authors'],
};

export const APP_READS: Partial<Record<string, Reads>> = {
  'post:browse': POSTS,
  'post:read': POSTS,
  // Writing a record lets the writer read back what it wrote
  'post:add': POSTS,
  'post:edit': POSTS,
  'tag:add': TAGS,
  'tag:edit': TAGS,
  'tag:browse': TAGS,
  'tag:read': TAGS,
  'product:browse': TIERS,
  'product:read': TIERS,
  'newsletter:browse': NEWSLETTERS,
  'newsletter:read': NEWSLETTERS,
  'post:read_stats': {
    // How an email's sending went, and the member events behind each count, counted but never
    // read: which member, what they wrote, or who the email went to
    columns: {
      emails: [
        'status',
        'email_count',
        'csd_email_count',
        'delivered_count',
        'opened_count',
        'failed_count',
        'submitted_at',
        'created_at',
        'updated_at',
        // Order of posts by open rate
        'track_opens',
      ],
      members: ['status'],
      members_feedback: ['score'],
      members_created_events: ['attribution_id', 'attribution_type', 'source'],
      members_subscription_created_events: ['attribution_id', 'attribution_type'],
    },
    rows: [
      'emails',
      'members',
      'members_newsletters',
      'members_click_events',
      'members_created_events',
      'members_subscription_created_events',
      'members_feedback',
      'redirects',
    ],
  },
  'user:browse': STAFF,
  'user:read': STAFF,
  'slug:generate': {
    columns: { posts: ['slug'], tags: ['slug'], users: ['slug'] },
    rows: ['posts', 'tags', 'users'],
  },
};

/**
 * Tables the tests leave alone: the app's own token and sign-in records, the site's settings,
 * which hold one value per row and break Ghost when changed blindly, and Ghost's bookkeeping.
 */
export const OUT_OF_TEST = new Set([
  'settings',
  'migrations',
  'migrations_lock',
  'api_keys',
  'integrations',
  'user_sessions',
  'user_accounts',
  'user_two_factors',
  'verifications',
  'sessions',
  'rate_limits',
  'brute',
  'jobs',
  'app_installations',
  'app_installation_manifests',
  'oauth_clients',
  'oauth_access_tokens',
  'oauth_refresh_tokens',
  'oauth_consents',
  'oauth_resources',
  'oauth_client_resources',
  'oauth_client_assertions',
  'oauth_jwks',
]);

export type TableName = keyof typeof schema;

export interface Column {
  table: TableName;
  column: string;
  type: string;
  maxlength?: number;
  nullable: boolean;
  unique: boolean;
  isIn?: readonly string[];
}

type ColumnDefinition = {
  type: string;
  maxlength?: number;
  nullable?: boolean;
  unique?: boolean;
  primary?: boolean;
  references?: string;
  validations?: { isIn?: readonly (readonly string[])[] };
};

function columnsOf(table: TableName): string[] {
  return Object.keys(schema[table]).filter((key) => !key.startsWith('@@'));
}

// Columns another table's foreign key points at
const REFERENCED = new Set(
  Object.values(schema).flatMap((columns) =>
    Object.values(columns as Record<string, ColumnDefinition>).flatMap((definition) =>
      definition.references ? [definition.references] : [],
    ),
  ),
);

/**
 * Whether a column links rows rather than holds data: a key, a foreign key or an object id named
 * for another row. Changing one moves a row between relations instead of changing what it says.
 */
function isLink(table: string, name: string, definition: ColumnDefinition) {
  return (
    definition.primary ||
    REFERENCED.has(`${table}.${name}`) ||
    Boolean(definition.references) ||
    (definition.type === 'string' && definition.maxlength === 24 && /(_id|_by)$/.test(name))
  );
}

/** A table's primary key, or undefined for a table without a single-column one. */
export function primaryKey(table: TableName): string | undefined {
  const keys = Object.entries(schema[table] as Record<string, ColumnDefinition>)
    .filter(([, definition]) => definition.primary)
    .map(([name]) => name);
  return keys.length === 1 ? keys[0] : undefined;
}

/**
 * Every column in the schema that holds data, outside the tables the tests leave alone and the
 * few without a single-column primary key, which a test can't put back row by row.
 */
export const DATA_COLUMNS: Column[] = (Object.keys(schema) as TableName[])
  .filter((table) => !OUT_OF_TEST.has(table) && primaryKey(table))
  .flatMap((table) =>
    Object.entries(schema[table] as Record<string, ColumnDefinition>)
      .filter(([name, definition]) => !name.startsWith('@@') && !isLink(table, name, definition))
      .filter(([, definition]) => definition.type !== 'binary')
      .map(([name, definition]) => ({
        table,
        column: name,
        type: definition.type,
        maxlength: definition.maxlength,
        nullable: definition.nullable !== false,
        unique: Boolean(definition.unique),
        isIn: definition.validations?.isIn?.[0],
      })),
  );

/** Tables no other table points at, whose rows can be deleted and put back as they were. */
export const LEAF_TABLES: TableName[] = (() => {
  const referenced = new Set([...REFERENCED].map((reference) => reference.split('.')[0]));
  return (Object.keys(schema) as TableName[]).filter(
    (table) => !OUT_OF_TEST.has(table) && !referenced.has(table),
  );
})();

export function readsFor(scopes: readonly string[]) {
  const columns = new Map<string, Set<string>>();
  const rows = new Set<string>();
  for (const scope of scopes) {
    const reads = APP_READS[scope];
    if (!reads) {
      continue;
    }
    for (const [table, opened] of Object.entries(reads.columns)) {
      const set = columns.get(table) ?? new Set();
      for (const column of opened === '*' ? columnsOf(table as TableName) : opened) {
        set.add(column);
      }
      columns.set(table, set);
    }
    reads.rows.forEach((table) => rows.add(table));
  }
  return {
    canRead: (table: string, column: string) => columns.get(table)?.has(column) ?? false,
    canCount: (table: string) => rows.has(table),
  };
}

/**
 * Columns a reader may not read, leaving out the timestamps of rows it can count: a list may be
 * sorted by when its rows were created or updated, though the reader can't read either.
 */
/**
 * Roles and permissions decide what the staff user an app acts as may do, so changing them
 * changes what the app may do rather than what it reads. They hold markers, but no test changes
 * them to see whether a response follows.
 */
export const AUTHORITY = new Set([
  'roles',
  'roles_users',
  'permissions',
  'permissions_roles',
  'permissions_users',
]);

export function hiddenColumns(scopes: readonly string[]): Column[] {
  const { canRead, canCount } = readsFor(scopes);
  return DATA_COLUMNS.filter(
    ({ table, column }) =>
      !AUTHORITY.has(table) &&
      !canRead(table, column) &&
      !(canCount(table) && (column === 'created_at' || column === 'updated_at')),
  );
}

export function hiddenLeafTables(scopes: readonly string[]): TableName[] {
  const { canCount } = readsFor(scopes);
  return LEAF_TABLES.filter((table) => !AUTHORITY.has(table) && !canCount(table));
}

/** Every route an app can call, with the scope that opens it, or null for any app. */
export const LISTED_ROUTES: { scope: string | null; route: string }[] = [
  ...Object.entries(APP_ROUTES).flatMap(([scope, routes]) =>
    routes.map((route) => ({ scope, route })),
  ),
  ...UNSCOPED_APP_ROUTES.map((route) => ({ scope: null, route })),
];

export { APP_PERMISSION_KEYS };

/** The scopes an app needs for a route: its scope, and the permission a finer scope adds to. */
export function scopesFor(scope: string | null, route: string): string[] {
  if (!scope) {
    return [];
  }
  const shape = (each: string) => each.replace(/:[a-z_]+/gi, ':');
  const mounted = adminApiRoutes().find((each) => shape(each.route) === shape(route));
  return mounted?.finerScope && mounted.permissionKey ? [scope, mounted.permissionKey] : [scope];
}

/** The includes the Admin API accepts on a route's resource. */
export function includesFor(route: string): readonly string[] {
  const resource = route.split(' ')[1]?.split('/')[1] as keyof typeof admin;
  return (admin[resource] as { INCLUDES?: readonly string[] } | undefined)?.INCLUDES ?? [];
}

/** Makes app tokens, one installation per scope set. */
export function appTokens(knex: () => Knex, userId: () => string) {
  const tokens = new Map<string, string>();
  return async function tokenFor(scopes: readonly string[]) {
    const key = [...scopes].sort().join(' ');
    let token = tokens.get(key);
    if (!token) {
      const keys = await generateTestAppKeys();
      const installationId = await insertTestInstallation(knex(), { scopes: [...scopes], keys });
      ({ token } = await issueTestAppToken(knex(), {
        installationId,
        userId: userId(),
        clientScopes: [...scopes],
      }));
      tokens.set(key, token);
    }
    return `Bearer ${token}`;
  };
}

export async function removeAppTokens(knex: Knex) {
  await knex('oauth_access_tokens').del();
  await knex('oauth_clients').del();
  await knex('app_installation_manifests').del();
  await knex('app_installations').del();
  await knex('user_sessions').del();
}

/** The first record a resource's list route returns, such as the first post of `GET /posts`. */
export type FirstListed = (resource: string) => Promise<{ id: string; slug: string }>;

/**
 * Reads the first record of each resource's list route, once each, so a route that reads one
 * record reads one Ghost lists.
 */
export function firstListedBy(get: (path: string) => Promise<{ body: any }>): FirstListed {
  const records = new Map<string, Promise<{ id: string; slug: string }>>();
  return (resource) => {
    let record = records.get(resource);
    if (!record) {
      record = get(`${resource}/?limit=1`).then(({ body }) => {
        const [first] = body[resource] ?? [];
        if (!first) {
          throw new Error(
            `GET /${resource} lists nothing to read one of: ${JSON.stringify(body).slice(0, 300)}`,
          );
        }
        return first;
      });
      records.set(resource, record);
    }
    return record;
  };
}

/**
 * A read-only request for a route, with real ids, or null for a route that changes data.
 * Writes would change what the next request reads, so these tests only read.
 */
export async function readRequestFor(
  knex: Knex,
  route: string,
  firstListed: FirstListed,
): Promise<{ method: 'get' | 'post'; path: string; body?: object } | null> {
  const [method = '', path = ''] = route.split(' ');
  if (route === 'POST /stats/posts-member-counts') {
    return {
      method: 'post',
      path: 'stats/posts-member-counts/',
      body: { postIds: await knex('posts').pluck('id') },
    };
  }
  if (route === 'POST /stats/posts-visitor-counts') {
    return {
      method: 'post',
      path: 'stats/posts-visitor-counts/',
      body: { postUuids: await knex('posts').pluck('uuid') },
    };
  }
  if (method !== 'GET') {
    return null;
  }
  let resource = '';
  const parts: string[] = [];
  for (const segment of path.split('/').slice(1)) {
    if (!segment.startsWith(':')) {
      resource = segment === 'slug' ? resource : segment;
      parts.push(segment);
    } else if (resource === 'slugs') {
      const post = await firstListed('posts');
      parts.push({ ':type': 'post', ':name': 'a title', ':id': post.id }[segment] ?? '');
    } else if (segment === ':id' || segment === ':slug') {
      const record = await firstListed(resource);
      parts.push(segment === ':id' ? record.id : record.slug);
    } else {
      throw new Error(`No value for ${segment} in ${route}`);
    }
  }
  return { method: 'get', path: `${parts.join('/')}/` };
}

/** Runs `fn` and returns every SQL statement Ghost ran meanwhile. */
export async function captureStatements(knex: Knex, fn: () => Promise<unknown>): Promise<string[]> {
  const statements: string[] = [];
  const listen = (query: { sql: string }) => statements.push(query.sql);
  knex.on('query', listen);
  try {
    await fn();
  } finally {
    knex.removeListener('query', listen);
  }
  return statements;
}

/** What a statement reads: the tables it names, and the columns it selects from each. */
export function readsIn(sql: string) {
  const tables = new Set<string>();
  for (const [, table] of sql.matchAll(/\b(?:from|join)\s+`(\w+)`/gi)) {
    tables.add(table as string);
  }
  const aliases = new Map<string, string>();
  for (const [, table, alias] of sql.matchAll(/`(\w+)`\s+as\s+`(\w+)`/gi)) {
    aliases.set(alias as string, table as string);
  }
  const resolve = (name: string) => aliases.get(name) ?? name;
  const selected = new Map<string, Set<string>>();
  const wildcards = new Set<string>();
  const add = (table: string, column: string) => {
    const set = selected.get(table) ?? new Set();
    set.add(column);
    selected.set(table, set);
  };
  for (const [, list] of sql.matchAll(/\bselect\s+(?:distinct\s+)?(.*?)\s+from\s+`(?:\w+)`/gis)) {
    const [, root] = sql.match(/\bfrom\s+`(\w+)`/i) ?? [];
    for (const item of (list as string).split(/,(?![^(]*\))/)) {
      const trimmed = item.trim();
      const qualified = trimmed.match(/^`(\w+)`\.(`(\w+)`|\*)/);
      if (qualified) {
        const table = resolve(qualified[1] as string);
        if (qualified[2] === '*') {
          wildcards.add(table);
        } else {
          add(table, qualified[3] as string);
        }
      } else if (trimmed === '*' && root) {
        wildcards.add(resolve(root));
      } else if (root && /^`(\w+)`/.test(trimmed)) {
        add(resolve(root), (trimmed.match(/^`(\w+)`/) as RegExpMatchArray)[1] as string);
      }
    }
  }
  return { tables, selected, wildcards };
}

/** A column a statement reads, with its table's alias resolved. */
export interface ColumnRead {
  table: string;
  column: string;
}

/** A filter or order key a route accepts, and the columns Ghost reads to apply it. */
export interface QueryKey {
  key: string;
  reads: ColumnRead[];
}

/**
 * Every column a statement reads: each `table`.`column` it names, through its aliases, and each
 * column of a table it reads that it names without a table, as a subquery's `AVG(score)` does.
 */
export function columnsReadBy(sql: string): ColumnRead[] {
  return [
    ...new Map(columnMentions(sql).map((read) => [`${read.table}.${read.column}`, read])).values(),
  ];
}

/** Each time a statement names a column, through its aliases. */
function columnMentions(sql: string): ColumnRead[] {
  const aliases = new Map<string, string>();
  for (const [, table, alias] of sql.matchAll(/`(\w+)`\s+as\s+`(\w+)`/gi)) {
    aliases.set(alias as string, table as string);
  }
  const reads: ColumnRead[] = [];
  const add = (table: string, column: string) => reads.push({ table, column });
  for (const [, table, column] of sql.matchAll(/`(\w+)`\.`(\w+)`/g)) {
    add(aliases.get(table as string) ?? (table as string), column as string);
  }
  const words = new Set(sql.match(/\b\w+\b/g));
  for (const [, table] of sql.matchAll(/\b(?:from|join)\s+`(\w+)`/gi)) {
    if (table && table in schema) {
      for (const column of columnsOf(table as TableName)) {
        if (words.has(column)) {
          add(table, column);
        }
      }
    }
  }
  return reads;
}

/** The columns the `after` statements name more often than the `before` ones do. */
function namedMoreOften(before: string[], after: string[]): ColumnRead[] {
  const counts = new Map<string, number>();
  for (const { table, column } of before.flatMap(columnMentions)) {
    counts.set(`${table}.${column}`, (counts.get(`${table}.${column}`) ?? 0) + 1);
  }
  const more = new Map<string, ColumnRead>();
  for (const read of after.flatMap(columnMentions)) {
    const name = `${read.table}.${read.column}`;
    const left = counts.get(name) ?? 0;
    if (left > 0) {
      counts.set(name, left - 1);
    } else {
      more.set(name, read);
    }
  }
  return [...more.values()];
}

/** Makes a list route's request with a query, returning its answer and the statements it ran. */
export type SendQuery = (
  query: string,
) => Promise<{ status: number; body: any; statements: string[] }>;

/** One filter or order key a list route accepts, with the columns it reads, or undefined. */
export async function queryKey(
  send: SendQuery,
  kind: 'filter' | 'order',
  key: string,
): Promise<QueryKey | undefined> {
  const { statements: baseline } = await send('limit=1');
  const query =
    kind === 'filter'
      ? `limit=1&filter=${encodeURIComponent(`${key}:-null`)}`
      : `limit=1&order=${encodeURIComponent(`${key} asc`)}`;
  const { status, statements } = await send(query);
  const orderOf = (each: string[]) =>
    each.flatMap((sql) => sql.match(/\border by\b[\s\S]*/i)?.[0] ?? []);
  const reads =
    status !== 200
      ? []
      : kind === 'filter'
        ? namedMoreOften(baseline, statements)
        : namedMoreOften(orderOf(baseline), orderOf(statements));
  return reads.length ? { key, reads } : undefined;
}

/**
 * The filter and order keys a browse route accepts, found by trying names from the schema and
 * the route's own response rather than read from the models. A key counts when Ghost answers
 * 200 and reads a column it didn't read without the key; those columns are what the key reads.
 * A key Ghost refuses or ignores can't depend on data, so it needn't be tried again.
 *
 * `send` makes the request with every scope an app can hold and returns the statements it ran.
 */
export async function discoverQueryKeys(
  send: SendQuery,
  includes: readonly string[],
): Promise<{ filters: QueryKey[]; orders: QueryKey[] }> {
  const base = 'limit=1';
  const { statements: baseline } = await send(base);
  const { body } = await send(includes.length ? `${base}&include=${includes}` : base);
  const orderOf = (statements: string[]) =>
    statements.flatMap((sql) => sql.match(/\border by\b[\s\S]*/i)?.[0] ?? []);

  const tables = Object.keys(schema);
  const record = Object.values(body).find(Array.isArray)?.[0] ?? {};
  const names = new Set([
    ...tables,
    ...tables.map((table) => table.replace(/s$/, '')),
    ...Object.keys(record).filter((key) => record[key] && typeof record[key] === 'object'),
  ]);
  // Every key and nested key of the response, such as `sentiment` and `count.clicks`
  const paths = Object.entries(record).flatMap(([key, value]) => {
    const nested = Array.isArray(value) ? value[0] : value;
    return nested && typeof nested === 'object'
      ? [key, ...Object.keys(nested).map((each) => `${key}.${each}`)]
      : [key];
  });
  const bare = new Set([
    ...names,
    ...paths,
    ...tables.flatMap((table) => columnsOf(table as TableName)),
  ]);

  async function tryKey(kind: 'filter' | 'order', key: string) {
    const query =
      kind === 'filter'
        ? `${base}&filter=${encodeURIComponent(`${key}:-null`)}`
        : `${base}&order=${encodeURIComponent(`${key} asc`)}`;
    const { status, statements } = await send(query);
    if (status !== 200) {
      return { reads: [], statements };
    }
    const reads =
      kind === 'filter'
        ? namedMoreOften(baseline, statements)
        : namedMoreOften(orderOf(baseline), orderOf(statements));
    return { reads, statements };
  }

  /** The table a relation name stands for in the statements: its alias, or a table of that name. */
  function tableNamed(name: string, statements: string[]) {
    const sql = statements.join(';');
    const aliased = sql.match(new RegExp(`\`(\\w+)\`\\s+as\\s+\`${name}\``, 'i'))?.[1];
    if (aliased) {
      return aliased;
    }
    return name in schema && new RegExp(`\\b(?:from|join)\\s+\`${name}\``, 'i').test(sql)
      ? name
      : undefined;
  }

  const found = { filters: [] as QueryKey[], orders: [] as QueryKey[] };
  for (const kind of ['filter', 'order'] as const) {
    const keys = kind === 'filter' ? found.filters : found.orders;
    for (const key of bare) {
      const { reads } = await tryKey(kind, key);
      if (reads.length) {
        keys.push({ key, reads });
      }
    }
    // A relation answers for its id, and then for every column of the table it joins
    for (const name of names) {
      const { reads, statements } = await tryKey(kind, `${name}.id`);
      const joined = reads.length ? tableNamed(name, statements) : undefined;
      if (joined && joined in schema) {
        for (const column of columnsOf(joined as TableName)) {
          keys.push({
            key: `${name}.${column}`,
            reads: [{ table: joined, column }, ...reads.filter((read) => read.table !== joined)],
          });
        }
      }
    }
  }
  return found;
}
