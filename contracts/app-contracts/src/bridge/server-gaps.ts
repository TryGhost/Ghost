import type { AppPermissionKey } from '../scopes.ts';
import { isRoute } from '../app-routes.ts';
import type { FetchMethod } from './rules.ts';

/**
 * Checks the bridge makes on an app's Admin API request because Ghost's server doesn't make
 * them yet.
 *
 * Each check is temporary. Its comment names the issue that moves it to the server. When that
 * issue lands, delete the check, its call in `coverServerGaps` and its tests.
 *
 * These checks are markers, not a security boundary. Only test apps exist today, and the
 * checks are easy to get past: they read the query as a URL parser does, while Ghost also
 * reads `order[]` as `order`. The server has to make these checks before apps open to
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

/** Runs each check in turn. Returns why the request is refused, or `undefined` to send it. */
export function coverServerGaps(request: AppRequest): string | undefined {
  return postStatsOrder(request);
}

// A post's stats: its feedback score, its member counts and its email's counts
const POST_STATS = /^(?:sentiment$|count\.|email\.)/i;

// `order` can sort a list of posts or pages by their stats, which need `post:read_stats`.
// Ghost doesn't refuse a sort on a field the app can't read yet. PLA-639.
function postStatsOrder(request: AppRequest) {
  if (
    request.approvedScopes.has('post:read_stats') ||
    !isRoute(request, 'GET /posts', 'GET /pages')
  ) {
    return undefined;
  }
  for (const part of request.query.getAll('order').join(',').split(',')) {
    const [field = ''] = part.trim().split(/\s+/);
    if (POST_STATS.test(field)) {
      return `This app wasn't approved for post:read_stats, which ordering by ${field} needs`;
    }
  }
  return undefined;
}
