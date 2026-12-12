import type { AppPermissionKey } from '../scopes.ts';
import { isRoute } from '../app-routes.ts';
import type { FetchMethod } from './rules.ts';

/**
 * Checks the bridge makes on an app's Admin API request because Ghost's server doesn't make
 * them yet.
 *
 * Each check is temporary. Its comment names the issue that moves it to the server. When that
 * issue lands, delete the check, its entry in `coverServerGaps` and its tests.
 *
 * These checks are markers, not a security boundary. Only test apps exist today, and the
 * checks are easy to get past: they read the query as a URL parser does, while Ghost also
 * reads `include[]` as `include`. The server has to make these checks before apps open to
 * outside developers.
 *
 * Known gaps that neither the server nor these checks cover yet:
 *
 * - Filters: `filter` is sent as written. It can filter on related objects the app has no
 *   scope for (`tags.visibility:internal` without `tag:read`) and can be used to guess at
 *   `authors.email`.
 * - Content: a write can put HTML and script in a post through a Lexical card or its caption,
 *   which Ghost serves on the site's origin.
 */

/** The request a check looks at. */
interface AppRequest {
  readonly method: FetchMethod;
  /** The path within the Admin API, such as `/posts/` */
  readonly pathname: string;
  readonly query: URLSearchParams;
  /** The scopes the installation was approved for */
  readonly approvedScopes: ReadonlySet<AppPermissionKey>;
}

/**
 * Runs each check in turn and stops at the first refusal. Returns why the request is refused,
 * or the `include` to send in place of the app's, if a check set one.
 */
export function coverServerGaps(
  request: AppRequest,
): { refused: string } | { include?: string | undefined } {
  let include: string | undefined;
  for (const check of [postIncludes, newsletterIncludes]) {
    const outcome = check(request);
    if (typeof outcome === 'string') {
      return { refused: outcome };
    }
    include = outcome?.include ?? include;
  }
  return { include };
}

const where = ({ method, pathname }: AppRequest) => `${method} ${pathname}`;

// `include` adds related objects and stats to a post or page, and `order` can sort by stats.
// Stats need `post:read_stats`. BER-4141, BER-4143.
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
  return undefined;
}

// A newsletter's member counts are stats about members, so they need `post:read_stats`.
// `count.posts` needs no scope. BER-4141.
function newsletterIncludes(request: AppRequest) {
  return isRoute(request, 'GET /newsletters', 'GET /newsletters/:id')
    ? holdIncludesToScopes(request, {
        'count.posts': null,
        'count.members': 'post:read_stats',
        'count.active_members': 'post:read_stats',
      })
    : undefined;
}

/**
 * The scope each `include` relation or `order` field needs. `null` means none beyond the
 * route's own. A key ending in `.*` covers every name under it.
 */
export type FieldScopes = Readonly<Record<string, AppPermissionKey | null>>;

// Including a post's tags, authors, tiers or newsletter needs no scope: without `read` on the
// related resource, Ghost returns only its `id`, `name` and `slug`. Including `email` needs none
// either: Ghost returns its `id`, `post_id` and `status`, and its counts only with
// `post:read_stats`. `authors.roles` and `post_revisions.author` aren't listed, so apps can't
// include them.
export const POST_FIELD_SCOPES: FieldScopes = {
  tags: null,
  authors: null,
  tiers: null,
  newsletter: null,
  post_revisions: null,
  email: null,
  'email.*': 'post:read_stats',
  'count.*': 'post:read_stats',
  sentiment: 'post:read_stats',
};

// What Ghost includes when a request names no `include`, without `authors.roles`. A test in
// Ghost fails if Ghost's defaults change.
export const DEFAULT_INCLUDES = {
  posts: ['tags', 'authors', 'email', 'tiers', 'newsletter', 'count.clicks'],
  pages: ['tags', 'authors', 'tiers', 'count.signups', 'count.paid_conversions'],
} as const;

/** The scope `field` needs: `null` if none, `undefined` if the map doesn't list it. */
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
 * Checks a request's `include` and `order` against the app's scopes, and refuses it if the
 * app lacks one. An `include` that isn't in `fieldScopes` is refused outright.
 *
 * If the request names no `include`, Ghost would add its defaults, which contain stats. So
 * the bridge names the includes itself: the entries of `defaultIncludes` the app has scopes
 * for. It does this even when the request asks for `fields`, because Ghost ignores `fields`
 * on a write and returns the defaults anyway. At least one default should need no scope, as
 * Ghost refuses an empty `include`.
 */
function holdIncludesToScopes(
  request: AppRequest,
  fieldScopes: FieldScopes,
  defaultIncludes: readonly string[] = [],
): string | { include: string } | undefined {
  const { query, approvedScopes } = request;
  const lacks = (scope: AppPermissionKey | null) => scope !== null && !approvedScopes.has(scope);
  const needs = (scope: AppPermissionKey | null, what: string) =>
    `This app wasn't approved for ${scope}, which ${what} needs`;

  const included = query
    .getAll('include')
    .join(',')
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
  for (const part of query.getAll('order').join(',').split(',')) {
    const [field = ''] = part.trim().split(/\s+/);
    const scope = scopeForField(fieldScopes, field) ?? null;
    if (lacks(scope)) {
      return needs(scope, `ordering by ${field}`);
    }
  }
  if (included.length > 0 || defaultIncludes.length === 0) {
    return undefined;
  }
  const allowed = defaultIncludes.filter((relation) => {
    const scope = scopeForField(fieldScopes, relation);
    return scope !== undefined && !lacks(scope);
  });
  return { include: allowed.join(',') };
}
