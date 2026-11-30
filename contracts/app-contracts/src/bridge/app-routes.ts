import type { AppPermissionKey } from '../scopes.ts';
import type { FetchMethod } from './rules.ts';

/**
 * Every Admin API route each scope opens to an app: the reviewed list of what approving a scope
 * gives an app.
 *
 * On Ghost's server a scope opens the routes whose permission check is the scope's key, a finer
 * scope opens the routes that name it beside their permission, to an app approved for both, and a
 * test in Ghost holds this list to those routes in both directions, so it can't drift from what
 * the server does. A change here means an app with that scope can call something new, or can no
 * longer call something: a route added under a key apps can hold, a route moved to another key,
 * or a key added to the scope registry. Before making it, check that every app approved for the
 * scope should reach the route, and what the route returns or changes. A route apps shouldn't
 * reach with its key alone names a finer scope beside its permission in Ghost, which an app needs
 * on top of the permission, as per-post stats, the posts export and bulk delete do, or gets a
 * permission of its own where it is a different kind of thing, as the site-wide stats did. If the
 * server doesn't yet check something a new route takes, the bridge covers it in `server-gaps.ts`.
 *
 * The bridge sends only the routes listed here, and the site's public details, and only for an
 * installation approved for the scope a route is listed under (`scopesOpening`).
 *
 * Routes are written as `METHOD /path`, as Ghost's router mounts them (`isRoute`).
 */
export const APP_ROUTES = {
  'post:browse': ['GET /posts', 'GET /pages', 'GET /search-index/posts', 'GET /search-index/pages'],
  'post:read': [
    'GET /posts/:id',
    'GET /posts/slug/:slug',
    'GET /pages/:id',
    'GET /pages/slug/:slug',
  ],
  'post:add': ['POST /posts', 'POST /pages', 'POST /posts/:id/copy', 'POST /pages/:id/copy'],
  'post:edit': ['PUT /posts/:id', 'PUT /pages/:id', 'PUT /posts/bulk', 'PUT /pages/bulk'],
  'post:destroy': ['DELETE /posts/:id', 'DELETE /pages/:id'],
  // A finer scope: Ghost opens each of these only to an app also approved for the route's own
  // permission, `post:read` for one post's stats and feedback, and `post:browse` for the counts
  // for a batch of posts, which are only for the posts the app's user can list
  'post:read_stats': [
    'GET /stats/posts/:id/stats',
    'GET /feedback/:id',
    'POST /stats/posts-visitor-counts',
    'POST /stats/posts-member-counts',
  ],
  'tag:browse': ['GET /tags', 'GET /search-index/tags'],
  'tag:read': ['GET /tags/:id', 'GET /tags/slug/:slug'],
  'tag:add': ['POST /tags'],
  'tag:edit': ['PUT /tags/:id'],
  'tag:destroy': ['DELETE /tags/:id'],
  'product:browse': ['GET /tiers'],
  'newsletter:browse': ['GET /newsletters'],
  'slug:generate': ['GET /slugs/:type/:name', 'GET /slugs/:type/:name/:id'],
  'user:browse': ['GET /users', 'GET /search-index/users'],
} as const satisfies Record<AppPermissionKey, readonly string[]>;

/**
 * Whether a request is to one of these routes, read as Ghost's router reads a path: a `:name`
 * is any one segment, fixed segments match in any case, and a trailing `/` is optional. Takes
 * a pathname within the Admin API, such as `/posts/`, without the query.
 *
 * A path can be more than one route, as `/posts/bulk` is `/posts/:id` too, and which of them
 * Ghost's router picks depends on the order it mounts them in. So a check that asks about
 * either gets a yes, and no ordering can leave one out.
 */
export function isRoute(
  request: { readonly method: string; readonly pathname: string },
  ...routes: readonly string[]
): boolean {
  const segments = request.pathname.replace(/^\//, '').replace(/\/$/, '').split('/');
  return routes.some((route) => {
    const [method, path = ''] = route.split(' ');
    const fixed = path.split('/').filter(Boolean);
    return (
      method === request.method &&
      fixed.length === segments.length &&
      fixed.every(
        (part, index) =>
          part.startsWith(':') || part.toLowerCase() === segments[index]?.toLowerCase(),
      )
    );
  });
}

/**
 * The scopes the routes a request matches are listed under, or none when it matches no route
 * here. The bridge sends a request only when it matches a route and the installation was
 * approved for every one of these.
 */
export function scopesOpening(pathname: string, method: FetchMethod): AppPermissionKey[] {
  const scopes = Object.keys(APP_ROUTES) as AppPermissionKey[];
  return scopes.filter((scope) => isRoute({ method, pathname }, ...APP_ROUTES[scope]));
}
