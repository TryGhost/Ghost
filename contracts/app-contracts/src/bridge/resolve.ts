import type { AppPermissionKey } from '../scopes.ts';
import { scopesOpening } from './app-routes.ts';
import { FETCH_PATH_MAX_LENGTH } from './fetch.ts';
import { isContainedPath, type FetchMethod } from './rules.ts';
import { coverServerGaps } from './server-gaps.ts';

// The URL parser reads an escaped separator as part of one segment, but whatever decodes the
// path next may read it as two segments.
const ENCODED_SEPARATOR = /%2f|%5c/i;

// The site's public details, for showing its branding. Ghost serves them without signing in, so
// they need no scope.
const SITE = /^\/site\/?$/i;

/** What `checkAdminApiRequest` checks: an app's `fetch`, already validated by its schema. */
export interface AdminApiRequest {
  readonly path: string;
  readonly method?: FetchMethod | undefined;
  readonly body?: string | undefined;
}

/**
 * The result of `checkAdminApiRequest`: the URL to request and the path within the API it
 * reaches, or the code Admin refuses the request with. A refusal as `blocked` says why in
 * `detail`, naming the method and path, or what in the request was refused.
 */
export type AdminApiRequestCheck =
  | { readonly url: URL; readonly pathname: string; readonly problem?: undefined }
  | { readonly problem: 'invalid_path' }
  | { readonly problem: 'blocked'; readonly pathname: string; readonly detail: string };

/**
 * Resolves a request an app asks Admin to make against the Admin API root, such as
 * `https://site.example/ghost/api/admin/`, and covers what Ghost's server doesn't check yet.
 *
 * A leading `/` means the API root, not the origin, so `/posts/?limit=5` is
 * `https://site.example/ghost/api/admin/posts/?limit=5`. The root may be written with or
 * without its trailing `/`, and its query and fragment are ignored.
 *
 * The result is `invalid_path` unless the path stays under the root, on the root's origin.
 * Absolute and protocol-relative URLs, paths that don't start with `/`, backslashes, `..` in
 * any spelling the URL parser understands, and escaped separators are all `invalid_path`.
 *
 * A path that stays under the root is `blocked` when it has an empty segment, as the route it
 * reaches can't be told; when `APP_ROUTES` lists no route for it with this method, unless it
 * reads the site's public details; when the installation wasn't approved for the scope its route
 * is listed under; or when one of the checks of what the server doesn't check yet refuses it
 * (`coverServerGaps`). The query is sent as the app wrote it, unless the include check names
 * the default includes.
 *
 * `approvedScopes` are those of the installation the app runs as, which the route's scope
 * check and the include and sort checks read.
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

  // With a `.` in front, the path becomes `./…`, which is always relative to the root's path,
  // so the parser can't read it as a scheme or a host. Only `..` can climb out, and the
  // checks below catch that however the parser resolved it.
  const url = new URL(`.${path}`, root);

  if (
    url.origin !== root.origin ||
    !url.pathname.startsWith(root.pathname) ||
    ENCODED_SEPARATOR.test(url.pathname)
  ) {
    return { problem: 'invalid_path' };
  }

  // Slice against the root as normalised above, so a root written without its trailing `/`
  // can't shift the slice.
  const pathname = url.pathname.slice(root.pathname.length - 1);
  const blocked = (detail: string) => ({ problem: 'blocked', pathname, detail }) as const;

  // Where a path with an empty segment leads depends on which parser reads it, so the checks
  // below couldn't tell the route it reaches.
  if (/\/\//.test(pathname)) {
    return blocked(`Apps can't use ${method} ${pathname}: its path has an empty segment`);
  }

  const scopes = scopesOpening(pathname, method);
  if (scopes.length === 0 && !(method === 'GET' && SITE.test(pathname))) {
    return blocked(`Apps can't use ${method} ${pathname}`);
  }
  const unapproved = scopes.find((scope) => !approvedScopes.has(scope));
  if (unapproved) {
    return blocked(`This app wasn't approved for ${unapproved}, which ${method} ${pathname} needs`);
  }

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
