import type { AppPermissionKey } from './scopes.ts';
import type { AppSlot } from './slots.ts';

/**
 * The Admin API routes an app can call with each scope.
 *
 * Ghost refuses an app's request to any route that isn't listed here. To let apps call a new
 * route, add the route under the scope that its controller checks. A test in Ghost fails if
 * the scope here and the controller's permission differ.
 */
export const APP_ROUTES = {
  'post:browse': ['GET /posts', 'GET /pages', 'GET /search-index/posts', 'GET /search-index/pages'],
  'post:read': [
    'GET /posts/:id',
    'GET /posts/slug/:slug',
    'GET /pages/:id',
    'GET /pages/slug/:slug',
  ],
  'post:add': ['POST /posts', 'POST /pages'],
  'post:edit': ['PUT /posts/:id', 'PUT /pages/:id'],
  'post:destroy': ['DELETE /posts/:id', 'DELETE /pages/:id'],
  // A finer scope. Ghost's permission check also needs `post:read` for these routes.
  'post:read_stats': [
    'GET /stats/posts/:id/stats',
    'POST /stats/posts-visitor-counts',
    'POST /stats/posts-member-counts',
  ],
  'tag:browse': ['GET /tags', 'GET /search-index/tags'],
  'tag:read': ['GET /tags/:id', 'GET /tags/slug/:slug'],
  'tag:add': ['POST /tags'],
  'tag:edit': ['PUT /tags/:id'],
  'tag:destroy': ['DELETE /tags/:id'],
  'product:browse': ['GET /tiers'],
  'product:read': ['GET /tiers/:id'],
  'newsletter:browse': ['GET /newsletters'],
  'newsletter:read': ['GET /newsletters/:id'],
  'slug:generate': ['GET /slugs/:type/:name', 'GET /slugs/:type/:name/:id'],
  'user:browse': ['GET /users', 'GET /search-index/users'],
  // Not `GET /users/email/:email`: a staff user's email is not a field apps read
  'user:read': ['GET /users/:id', 'GET /users/slug/:slug'],
} as const satisfies Record<AppPermissionKey, readonly string[]>;

/**
 * The Admin API routes any app can call, whatever its scopes.
 *
 * Each route here returns only what Ghost shows to anyone who isn't signed in. Only add a
 * route that does the same.
 */
export const UNSCOPED_APP_ROUTES = ['GET /site'] as const;

/**
 * The Admin API routes only the app filling a slot can call, whatever its scopes. No manifest
 * can ask for them: the site's config decides which app fills each slot.
 *
 * - `marketplace`: which apps the site has installed, so the marketplace can show them as
 *   installed. Each holds only the app's ID and whether it's suspended.
 */
export const SLOT_APP_ROUTES = {
  marketplace: ['GET /apps/marketplace/installations'],
} as const satisfies Record<AppSlot, readonly string[]>;

// A Ghost object id
const OBJECT_ID = /^[0-9a-f]{24}$/;

function matchesSegment(part: string, segment: string): boolean {
  if (part === ':id') {
    return OBJECT_ID.test(segment);
  }
  if (part.startsWith(':')) {
    return segment !== '';
  }
  return segment.toLowerCase() === part;
}

/**
 * Whether a request is for one of the given routes, written as `'METHOD /path'`.
 *
 * Ghost's server and Admin's bridge both use this matcher, so both pick the same route for a
 * request. `pathname` is the path within the Admin API, such as `/posts/`, without the query.
 *
 * - `:id` matches only a Ghost object id: 24 lowercase hexadecimal characters. So
 *   `GET /posts/:id` doesn't also match `GET /posts/export`.
 * - Any other `:name` matches one segment that isn't empty.
 * - Fixed segments match in any case.
 * - One trailing `/` is optional.
 * - The path is matched as it arrives, without percent-decoding, as Ghost's router matches it.
 */
export function isRoute(
  request: { readonly method: string; readonly pathname: string },
  ...routes: readonly string[]
): boolean {
  if (!request.pathname.startsWith('/')) {
    return false;
  }
  const segments = request.pathname.replace(/\/$/, '').split('/').slice(1);
  return routes.some((route) => {
    const [method, path = ''] = route.split(' ');
    const parts = path.split('/').slice(1);
    return (
      method === request.method &&
      parts.length === segments.length &&
      parts.every((part, index) => matchesSegment(part, segments[index] as string))
    );
  });
}
