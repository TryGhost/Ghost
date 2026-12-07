import type { AppPermissionKey } from '../scopes.ts';
import { FETCH_PATH_MAX_LENGTH } from './fetch.ts';
import { isContainedPath, type FetchMethod } from './rules.ts';
import { coverServerGaps } from './server-gaps.ts';

// `%2f` and `%5c` are an escaped `/` and `\`. The URL parser treats them as part of a segment,
// but a later decoder could turn them into separators and change where the path leads.
const ENCODED_SEPARATOR = /%2f|%5c/i;

/** An app's `fetch` request, already validated against its schema. */
export interface AdminApiRequest {
  readonly path: string;
  readonly method?: FetchMethod | undefined;
  readonly body?: string | undefined;
}

/**
 * What `checkAdminApiRequest` returns: the URL to request, or why the request is refused.
 * `pathname` is the path within the Admin API. A `blocked` refusal says why in `detail`.
 */
export type AdminApiRequestCheck =
  | { readonly url: URL; readonly pathname: string; readonly problem?: undefined }
  | { readonly problem: 'invalid_path' }
  | { readonly problem: 'blocked'; readonly pathname: string; readonly detail: string };

/**
 * Turns the path an app passed to `fetch` into an Admin API URL, or refuses the request.
 *
 * The app's token must only ever be sent to the Admin API, so the path has to stay under
 * `apiRoot` (such as `https://site.example/ghost/api/admin/`) on the same origin. Anything
 * else is `invalid_path`: an absolute or protocol-relative URL, a path that doesn't start with
 * `/`, a backslash, a `..` that climbs out of the root, or an escaped separator.
 *
 * A leading `/` means the API root, so `/posts/?limit=5` becomes
 * `https://site.example/ghost/api/admin/posts/?limit=5`.
 *
 * Ghost's server decides whether the app may call the route. The request is `blocked` here
 * only by the checks in `server-gaps.ts`, which cover what the server doesn't check yet.
 * Those checks read `approvedScopes`, the scopes the installation was approved for.
 */
export function checkAdminApiRequest(
  request: AdminApiRequest,
  apiRoot: URL,
  approvedScopes: ReadonlySet<AppPermissionKey>,
): AdminApiRequestCheck {
  const { path, method = 'GET', body } = request;
  if (typeof path !== 'string' || path.length > FETCH_PATH_MAX_LENGTH || !isContainedPath(path)) {
    return { problem: 'invalid_path' };
  }

  const root = new URL(apiRoot.href);
  root.search = '';
  root.hash = '';
  if (!root.pathname.endsWith('/')) {
    root.pathname = `${root.pathname}/`;
  }

  // Prefixing `.` makes the path relative (`./posts/`), so the URL parser can't read it as a
  // scheme or a host. A `..` can still climb out of the root, which the check below catches.
  const url = new URL(`.${path}`, root);

  if (
    url.origin !== root.origin ||
    !url.pathname.startsWith(root.pathname) ||
    ENCODED_SEPARATOR.test(url.pathname)
  ) {
    return { problem: 'invalid_path' };
  }

  // `root.pathname` ends in `/`. Keep that `/` as the start of `pathname`.
  const pathname = url.pathname.slice(root.pathname.length - 1);
  const blocked = (detail: string) => ({ problem: 'blocked', pathname, detail }) as const;

  const covered = coverServerGaps({
    method,
    pathname,
    query: url.searchParams,
    body,
    approvedScopes,
  });
  if ('refused' in covered) {
    return blocked(covered.refused);
  }

  if (covered.include !== undefined) {
    url.searchParams.set('include', covered.include);
  }
  return { url, pathname };
}
