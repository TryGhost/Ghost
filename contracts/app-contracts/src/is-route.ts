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
 * Admin's bridge uses it to tell which route an app's request is for, where Ghost's server
 * leaves a gap for the bridge to cover. `pathname` is the path within the Admin API, such as
 * `/posts/`, without the query.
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
