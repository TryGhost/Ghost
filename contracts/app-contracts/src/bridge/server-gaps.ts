import type { AppPermissionKey } from '../scopes.ts';
import { isRoute } from './app-routes.ts';
import type { Query } from './query.ts';
import { isRecord, type FetchMethod } from './rules.ts';

/**
 * What the bridge still refuses or rewrites in an app's Admin API request, only because Ghost's
 * server doesn't check it yet. The server holds every call to the installation's approved scopes;
 * these checks cover what a request carries within a route. Each one says which requests it
 * applies to and which issue moves it to the server. When the server checks it, delete the check,
 * its call in `coverServerGaps` and its tests.
 *
 * The checks read the query the bridge read strictly and writes itself (`query.ts`), so they act
 * on the parameters the server will read.
 *
 * What the server and these checks both still let through, for the security review before apps
 * open to outside developers:
 *
 * - Publishing and unpublishing: a write can change a post's status, schedule it, or change who
 *   can read it (`visibility`, `tiers`), with no confirmation from the publisher. Publishing a
 *   scheduled post that already has a newsletter sends its email then, with no parameter.
 * - Staff emails: `GET /users/` returns every staff user's email, and so does every post's
 *   `authors`, which are full user records on the Admin API, with `status` and `last_seen`.
 *   Reading posts includes them, so every app with `post:browse` gets them.
 * - Filters: `filter` is passed to Ghost as it is, and can reach a post's related objects that
 *   `include` needs a scope for, such as `tags.visibility:internal` without `tag:browse`, or test
 *   guesses at `authors.email`. No filter reaches how a post performed.
 * - Content: a write can put HTML and script in a post or page, in a Lexical card or a caption
 *   for one, which Ghost serves on the site's own origin, and on Admin's where the two share
 *   one. Only code injection and a mobiledoc that isn't `null` are refused.
 */

/** An app's request, as the bridge resolved and read it. */
interface AppRequest {
  readonly method: FetchMethod;
  /** The path within the Admin API, such as `/posts/` */
  readonly pathname: string;
  readonly query: Query;
  /** The body as the app sent it, if it sent one */
  readonly body: string | undefined;
  /** The scopes of the installation the app runs as */
  readonly approvedScopes: ReadonlySet<AppPermissionKey>;
}

/**
 * Runs every check below on a request, in order. A check refuses the request with the reason
 * why, gives the query to send in place of the one it was given, or leaves the request alone.
 * The first refusal ends it.
 */
export function coverServerGaps(request: AppRequest): { refused: string } | { query: Query } {
  let { query } = request;
  for (const check of [
    onlyKnownParameters,
    postIncludes,
    newsletterIncludes,
    codeInjectionOrMobiledoc,
  ]) {
    const outcome = check({ ...request, query });
    if (typeof outcome === 'string') {
      return { refused: outcome };
    }
    query = outcome ?? query;
  }
  return { query };
}

const POST_OR_PAGE_WRITE = ['POST /posts', 'POST /pages', 'PUT /posts/:id', 'PUT /pages/:id'];

const where = ({ method, pathname }: AppRequest) => `${method} ${pathname}`;

// What Ghost reads on a list of tags, tiers, newsletters or staff users, minus `debug`.
const LIST = ['include', 'filter', 'fields', 'limit', 'order', 'page'];

// The query parameters each route takes from an app: what Ghost reads there that apps need.
const PARAMETERS: ReadonlyArray<[routes: readonly string[], parameters: readonly string[]]> = [
  // Minus `debug` and `collection`
  [
    ['GET /posts', 'GET /pages', 'GET /search-index/posts', 'GET /search-index/pages'],
    [...LIST, 'formats', 'absolute_urls'],
  ],
  [
    ['GET /posts/:id', 'GET /posts/slug/:slug', 'GET /pages/:id', 'GET /pages/slug/:slug'],
    ['include', 'fields', 'formats', 'absolute_urls'],
  ],
  // Minus `newsletter` and `email_segment`, which send the post as email, `source=html`, which
  // turns HTML into the post's content as it is, and the rest of what only Admin's editor needs
  [POST_OR_PAGE_WRITE, ['include', 'formats', 'save_revision']],
  [['GET /tags', 'GET /search-index/tags', 'GET /tiers', 'GET /newsletters', 'GET /users'], LIST],
  [
    ['GET /tags/:id', 'GET /tags/slug/:slug'],
    ['include', 'filter', 'fields'],
  ],
  [['POST /tags', 'PUT /tags/:id'], ['include']],
  // A delete sends nothing and answers with nothing, and slug generation and the site's public
  // details read nothing more
  [
    [
      'DELETE /posts/:id',
      'DELETE /pages/:id',
      'DELETE /tags/:id',
      'GET /slugs/:type/:name',
      'GET /slugs/:type/:name/:id',
      'GET /site',
    ],
    [],
  ],
];

// Ghost reads query parameters apps shouldn't send, such as those that email a post. A request
// may carry only those Ghost reads on its route that apps need, by exact name. The bridge's
// strict reading of a query already keeps a spelling such as `include[]` from slipping past, so
// the next change in this issue refuses the parameters that do harm by name instead. BER-4140.
function onlyKnownParameters(request: AppRequest) {
  const known = PARAMETERS.find(([routes]) => isRoute(request, ...routes))?.[1] ?? [];
  const unknown = [...request.query.keys()].find((name) => !known.includes(name));
  return unknown === undefined
    ? undefined
    : `Apps can't use the ${unknown} parameter on ${where(request)}`;
}

// A post, page or tag write can set code injection, which Ghost outputs as it is on every page
// that shows the post or tag, or mobiledoc, which is deprecated and which Ghost converts cards and
// all. Code injection is refused with any value, `null` included, and mobiledoc unless it is
// `null`. The whole body is checked, at any depth, so neither can hide in a nested object, such
// as a tag in a post's `tags`. BER-4142.
function codeInjectionOrMobiledoc(request: AppRequest) {
  if (!isRoute(request, ...POST_OR_PAGE_WRITE, 'POST /tags', 'PUT /tags/:id')) {
    return undefined;
  }
  if (request.body === undefined) {
    return undefined;
  }
  let content: unknown;
  try {
    content = JSON.parse(request.body);
  } catch {
    return `Apps can only send JSON to ${where(request)}`;
  }
  const values: unknown[] = [content];
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!isRecord(value)) {
      continue;
    }
    for (const [key, field] of Object.entries(value)) {
      const codeInjection = key === 'codeinjection_head' || key === 'codeinjection_foot';
      if (codeInjection || (key === 'mobiledoc' && field !== null)) {
        return `Apps can't send ${key} to ${where(request)}`;
      }
      values.push(field);
    }
  }
  return undefined;
}

// Reading or writing a post or page answers with related objects and how the post performed,
// through `include`, and can sort by how it performed, through `order`. A related object needs
// its own scope, and how a post performed needs `post:read_stats`. BER-4141, BER-4143.
function postIncludes(request: AppRequest) {
  const routes = (type: string) => [
    `GET /${type}`,
    `GET /${type}/:id`,
    `GET /${type}/slug/:slug`,
    `POST /${type}`,
    `PUT /${type}/:id`,
  ];
  if (isRoute(request, ...routes('posts'))) {
    return holdIncludesToScopes(request, POST_FIELD_SCOPES, DEFAULT_INCLUDES.posts);
  }
  if (isRoute(request, ...routes('pages'))) {
    return holdIncludesToScopes(request, POST_FIELD_SCOPES, DEFAULT_INCLUDES.pages);
  }
  // Ghost reads no query on the search index, so the next change in this issue drops this
  if (isRoute(request, 'GET /search-index/posts', 'GET /search-index/pages')) {
    return holdIncludesToScopes(request, POST_FIELD_SCOPES);
  }
  return undefined;
}

// Listing newsletters can include how many members subscribe, which is member data no scope
// grants yet. How many posts a newsletter sent comes with listing it. BER-4141.
function newsletterIncludes(request: AppRequest) {
  return isRoute(request, 'GET /newsletters')
    ? holdIncludesToScopes(request, { 'count.posts': null })
    : undefined;
}

/**
 * The relations `include` may name and the fields `order` sorts by that need a scope, mapped to
 * that scope, or to `null` when reaching the route is enough. A key ending in `.*` covers every
 * name under it.
 */
export type FieldScopes = Readonly<Record<string, AppPermissionKey | null>>;

// A related object needs its own scope, other than a post's authors, which come with reading
// posts, as full user records with their emails. How a post performed by email, in signups and
// conversions, and in feedback is `post:read_stats`'s. Authors' roles and revisions' authors
// aren't for apps.
export const POST_FIELD_SCOPES: FieldScopes = {
  tags: 'tag:browse',
  authors: null,
  tiers: 'product:browse',
  newsletter: 'newsletter:browse',
  post_revisions: null,
  email: 'post:read_stats',
  'email.*': 'post:read_stats',
  'count.*': 'post:read_stats',
  sentiment: 'post:read_stats',
};

// What Ghost includes on a post or page request that names no `include`, less authors' roles. A
// test in Ghost holds them to its serializers.
export const DEFAULT_INCLUDES = {
  posts: ['tags', 'authors', 'email', 'tiers', 'newsletter', 'count.clicks'],
  pages: ['tags', 'authors', 'tiers', 'count.signups', 'count.paid_conversions'],
} as const;

/**
 * The scope a field in `fieldScopes` needs: `null` when reaching the route is enough, and
 * `undefined` when the map doesn't name it.
 */
export function scopeForField(
  fieldScopes: FieldScopes,
  field: string,
): AppPermissionKey | null | undefined {
  const name = field.toLowerCase();
  for (const [key, scope] of Object.entries(fieldScopes)) {
    if (key.endsWith('.*') ? name.startsWith(key.slice(0, -1)) : name === key) {
      return scope;
    }
  }
  return undefined;
}

/**
 * Holds a request's `include` and `order` to the app's scopes. Ghost splits both on commas and
 * trims each part, and reads a sort as a field and a direction. An `include` the map doesn't
 * name is refused, one it names needs its scope, and so does an `order` field it names.
 *
 * Given `defaultIncludes`, what Ghost includes when a request names nothing, a request that
 * names no `include` and no `fields` is sent with those of them the app may have, so what's
 * named is what the server acts on and its own defaults, which hold how a post performed, never
 * apply. Ghost leaves its defaults out when a request asks for some `fields`, so such a request
 * is left alone and isn't sent relations it never asked for. One of the defaults should need no
 * scope, so what's named is never empty, which Ghost would refuse.
 */
function holdIncludesToScopes(
  request: AppRequest,
  fieldScopes: FieldScopes,
  defaultIncludes: readonly string[] = [],
): string | Query | undefined {
  const { query, approvedScopes } = request;
  const lacks = (scope: AppPermissionKey | null) => scope !== null && !approvedScopes.has(scope);
  const needs = (scope: AppPermissionKey | null, what: string) =>
    `This app wasn't approved for ${scope}, which ${what} needs`;

  const included = (query.get('include') ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  for (const relation of included) {
    const scope = scopeForField(fieldScopes, relation);
    if (scope === undefined) {
      return `Apps can't include ${relation} on ${where(request)}`;
    }
    if (lacks(scope)) {
      return needs(scope, `including ${relation}`);
    }
  }
  for (const part of (query.get('order') ?? '').split(',')) {
    const [field = ''] = part.trim().split(/\s+/);
    const scope = scopeForField(fieldScopes, field) ?? null;
    if (lacks(scope)) {
      return needs(scope, `ordering by ${field}`);
    }
  }
  const asksForFields = (query.get('fields') ?? '') !== '';
  if (included.length > 0 || asksForFields || defaultIncludes.length === 0) {
    return undefined;
  }
  const allowed = defaultIncludes.filter((relation) => {
    const scope = scopeForField(fieldScopes, relation);
    return scope !== undefined && !lacks(scope);
  });
  return new Map(query).set('include', allowed.join(','));
}
