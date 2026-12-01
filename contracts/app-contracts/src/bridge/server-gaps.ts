import type { AppPermissionKey } from '../scopes.ts';
import { isRoute } from './app-routes.ts';
import { isRecord, type FetchMethod } from './rules.ts';

/**
 * What the bridge still refuses or rewrites in an app's Admin API request, only because Ghost's
 * server doesn't check it yet. They mark what the server must check, and read the query as a
 * URL parser does, which isn't always how Ghost reads it, so an unusual spelling can get past
 * them. The issue each check names is what makes it safe before apps open to outside developers.
 * When the server checks it, delete the check, its call in `coverServerGaps` and its tests.
 *
 * What the server and these checks both still let through, for the security review before apps
 * open to outside developers:
 *
 * - Publishing and unpublishing: a write can change a post's status, schedule it, or change who
 *   can read it (`visibility`, `tiers`), with no confirmation from the publisher. Publishing a
 *   scheduled post that already has a newsletter sends its email then, with no parameter.
 * - Staff emails: `GET /users/` returns every staff user's email, and so does every post's
 *   `authors`, which are full user records on the Admin API, with `status` and `last_seen`.
 *   The bridge names `authors` on every post and page request that names no `include`, one
 *   that asks for some `fields` included, so a post comes with them unless the app names
 *   includes without them.
 * - Filters: `filter` is passed to Ghost as it is, and can reach a post's related objects that
 *   `include` needs a scope for, such as `tags.visibility:internal` without `tag:browse`, or test
 *   guesses at `authors.email`.
 * - Content: a write can put HTML and script in a post or page, in a Lexical card or a caption
 *   for one, which Ghost serves on the site's own origin, and on Admin's where the two share
 *   one. Only code injection and a mobiledoc that isn't `null` are refused.
 */

/** An app's request, as the bridge resolved and read it. */
interface AppRequest {
  readonly method: FetchMethod;
  /** The path within the Admin API, such as `/posts/` */
  readonly pathname: string;
  readonly query: URLSearchParams;
  /** The body as the app sent it, if it sent one */
  readonly body: string | undefined;
  /** The scopes of the installation the app runs as */
  readonly approvedScopes: ReadonlySet<AppPermissionKey>;
}

/**
 * Runs every check below on a request, in order. A check refuses the request with the reason
 * why, gives the `include` to send in place of the app's, or leaves the request alone. The first
 * refusal ends it.
 */
export function coverServerGaps(
  request: AppRequest,
): { refused: string } | { include?: string | undefined } {
  let include: string | undefined;
  for (const check of [
    emailOrHtmlSource,
    rerenderOrConvert,
    codeInjectionOrMobiledoc,
    postIncludes,
    newsletterIncludes,
    bulkEdit,
    copy,
  ]) {
    const outcome = check(request);
    if (typeof outcome === 'string') {
      return { refused: outcome };
    }
    include = outcome?.include ?? include;
  }
  return { include };
}

const POST_OR_PAGE_WRITE = ['POST /posts', 'POST /pages', 'PUT /posts/:id', 'PUT /pages/:id'];

const where = ({ method, pathname }: AppRequest) => `${method} ${pathname}`;

/** Refuses a request that names any of these query parameters. */
function refuseParameters(request: AppRequest, parameters: readonly string[]) {
  const named = parameters.find((parameter) => request.query.has(parameter));
  return named === undefined
    ? undefined
    : `Apps can't use the ${named} parameter on ${where(request)}`;
}

// A post or page write can send the post as email, or take HTML as its content as it is.
// BER-4142.
function emailOrHtmlSource(request: AppRequest) {
  return isRoute(request, ...POST_OR_PAGE_WRITE)
    ? refuseParameters(request, ['newsletter', 'email_segment', 'source'])
    : undefined;
}

// A post or page write can re-render the post's HTML from its content, or convert a mobiledoc
// post's stored content to Lexical, which can't be undone. BER-4142.
function rerenderOrConvert(request: AppRequest) {
  return isRoute(request, ...POST_OR_PAGE_WRITE)
    ? refuseParameters(request, ['force_rerender', 'convert_to_lexical'])
    : undefined;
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
  return undefined;
}

// Listing newsletters can include how many members subscribe, which is member data no scope
// grants yet. How many posts a newsletter sent comes with listing it. BER-4141.
function newsletterIncludes(request: AppRequest) {
  return isRoute(request, 'GET /newsletters')
    ? holdIncludesToScopes(request, { 'count.posts': null })
    : undefined;
}

// Bulk edit of posts and pages writes to the database directly, without the checks a single
// edit gets. BER-4142.
function bulkEdit(request: AppRequest) {
  return isRoute(request, 'PUT /posts/bulk', 'PUT /pages/bulk')
    ? `Apps can't use ${where(request)}`
    : undefined;
}

// Copying a post or page answers with the copy, so with everything the original holds, under
// `post:add` alone, without `post:read`. BER-4141.
function copy(request: AppRequest) {
  return isRoute(request, 'POST /posts/:id/copy', 'POST /pages/:id/copy')
    ? `Apps can't use ${where(request)}`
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
 * names no `include` is sent with those of them the app may have, so what's named is what the
 * server acts on and its own defaults, which hold how a post performed, never apply. That goes
 * for a request that asks for some `fields` too. Ghost adds no defaults to a read that does,
 * but it honours `fields` only on a read, and only when it reads it as a list, so a write with
 * `fields` gets its defaults; naming them whatever `fields` says is what keeps them off every
 * request. A read that asks for some fields comes back with what's named as well. One of them
 * should need no scope, so what's named is never empty, which Ghost would refuse.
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
