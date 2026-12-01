import type { AppPermissionKey } from '../scopes.ts';
import type { FetchMethod } from './rules.ts';

/**
 * Every Admin API route each scope opens to an app: the reviewed list of what approving a scope
 * gives an app.
 *
 * On Ghost's server a scope opens the routes whose permission check is the scope's key, a finer
 * scope opens the routes that name it beside their permission, to an app approved for both, and
 * a test in Ghost holds this list to those routes, naming the few the server opens that the bridge
 * doesn't send yet, so it can't drift from what the server does. A change here means an app with
 * that scope can call something new, or can no longer call something: a route added under a key
 * apps can hold, a route moved to another key, or a key added to the scope registry. Before
 * making it, check that every app approved for the scope should reach the route, and what the
 * route returns or changes. A route apps shouldn't reach with its key alone names a finer scope
 * beside its permission in Ghost, which an app needs on top of the permission, as per-post
 * stats, the posts export and bulk delete do, or gets a permission of its own where it is a
 * different kind of thing, as the site-wide stats did. If the server doesn't yet check something
 * a new route takes, the bridge covers it in `server-gaps.ts`.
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
  'post:add': ['POST /posts', 'POST /pages'],
  'post:edit': ['PUT /posts/:id', 'PUT /pages/:id'],
  'post:destroy': ['DELETE /posts/:id', 'DELETE /pages/:id'],
  // How a post performed comes only through the includes and sorts of reading posts, for now
  'post:read_stats': [],
  'tag:browse': ['GET /tags', 'GET /search-index/tags'],
  'tag:read': ['GET /tags/:id', 'GET /tags/slug/:slug'],
  'tag:add': ['POST /tags'],
  'tag:edit': ['PUT /tags/:id'],
  'tag:destroy': ['DELETE /tags/:id'],
  'product:browse': ['GET /tiers'],
  'newsletter:browse': ['GET /newsletters'],
  'slug:generate': ['GET /slugs/:type/:name', 'GET /slugs/:type/:name/:id'],
  'user:browse': ['GET /users'],
} as const satisfies Record<AppPermissionKey, readonly string[]>;

const OBJECT_ID = /^[0-9a-f]{24}$/;
const OPAQUE_SEGMENT = /^\.{1,2}$/;

// A parameter is decoded before it's checked, as Ghost's router decodes it, and mustn't decode to
// `.`, `..` or a separator; a fixed segment isn't decoded, as the router matches it escaped.
function matchesSegment(part: string, segment: string): boolean {
  if (part === ':id') {
    return OBJECT_ID.test(segment);
  }
  if (!part.startsWith(':')) {
    return part.toLowerCase() === segment.toLowerCase();
  }
  try {
    const decoded = decodeURIComponent(segment);
    return !OPAQUE_SEGMENT.test(decoded) && !/[/\\]/.test(decoded);
  } catch {
    return false;
  }
}

/**
 * Whether a request is to one of these routes, read as Ghost's router reads a path. Takes a
 * pathname within the Admin API, such as `/posts/`, without the query.
 *
 * `:id` is only an object ID: 24 lowercase hexadecimal characters. Any other `:name` is any one
 * segment, such as a slug. Fixed segments match in any case, and a trailing `/` is optional. A
 * fixed segment must be written out, not escaped: Ghost's router matches the path as it arrives,
 * so `/posts/sl%75g/…` doesn't reach the slug route.
 *
 * A path is no route if it has an empty segment, other than the trailing `/`, or a segment that
 * is `.` or `..`, written out or escaped, because where such a path leads depends on which
 * parser reads it.
 */
export function isRoute(
  request: { readonly method: string; readonly pathname: string },
  ...routes: readonly string[]
): boolean {
  if (!request.pathname.startsWith('/')) {
    return false;
  }
  const segments = request.pathname.slice(1).replace(/\/$/, '').split('/');
  if (segments.some((segment) => segment === '' || OPAQUE_SEGMENT.test(segment))) {
    return false;
  }
  return routes.some((route) => {
    const [method, path = ''] = route.split(' ');
    const parts = path.split('/').filter(Boolean);
    return (
      method === request.method &&
      parts.length === segments.length &&
      parts.every((part, index) => matchesSegment(part, segments[index] as string))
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
