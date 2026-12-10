import errors from '@tryghost/errors';
import type { Capabilities, Capability } from './capabilities';

/**
 * The finer scopes. A finer scope splits an extra capability out of a permission.
 *
 * Only scoped principals, such as apps, need finer scopes. Roles hold permissions only, so staff
 * and unscoped integrations need just the route's permission.
 *
 * A finer scope has no base permission of its own. Each route names its permission and its
 * finer scope side by side, in `permissions.finerScope`.
 */
export const FINER_SCOPES = Object.freeze([
  // How each post performed, and its feedback. The stats and feedback routes use it with
  // `post:read`, for one post or a batch. The response schemas also check it, for a post's own
  // counts and its email's on any route that gives the post to a principal that can read it,
  // and for a newsletter's member counts.
  'post:read_stats',
  // The posts CSV export. Used with `post:browse`.
  'post:export',
  // Deleting every post or page a filter matches. Used with `post:destroy`.
  'post:bulk_destroy',
  // The next four split a post or page write. Used with `post:add` or `post:edit`. No route
  // names them: which of them a write needs depends on what it would change.
  // Publishing, scheduling and unpublishing, and moving a scheduled post's date.
  'post:set_status',
  // A write that sends a post by email, or schedules one to be sent.
  'post:send_newsletter',
  // Changing who can read a post: its visibility, or its tiers.
  'post:set_access',
  // Changing a post's authors, or naming anyone but the acting staff user on a new post.
  'post:set_authors',
  // Changing the code injection of a post or page, or of a tag, which Ghost outputs as written.
  // Used with a post, page or tag write. Neither is in the app scope registry, so no app can
  // hold them.
  'post:set_code_injection',
  'tag:set_code_injection',
  // A staff user's private details, such as their email, status, roles and notification
  // settings. No route names it: the response schemas check it wherever a user appears.
  'user:read_private',
] as const satisfies readonly Capability[]);

export type FinerScope = (typeof FINER_SCOPES)[number];

export function isFinerScope(key: string): key is FinerScope {
  return (FINER_SCOPES as readonly string[]).includes(key);
}

/** The finer scopes of an object type, which its `type:*` scope also covers. */
export function finerScopesOf(objectType: string): Capability[] {
  return FINER_SCOPES.filter((key) => key.split(':')[0] === objectType);
}

/**
 * The keys a scoped principal needs for an action: the route's finer scope, if it has one, then
 * the action's own key. Throws if the route names a finer scope that doesn't exist, so a typo
 * fails loudly.
 */
export function scopesNeeded(key: Capability, finerScope?: string): Capability[] {
  if (finerScope === undefined) {
    return [key];
  }
  if (!isFinerScope(finerScope)) {
    throw new errors.IncorrectUsageError({ message: `${finerScope} is not a finer scope` });
  }
  return [finerScope, key];
}

/** The first of the keys the scopes lack, or `undefined` when they allow every one. */
export function missingScope(
  scopes: Capabilities['scopes'],
  keys: readonly Capability[],
): Capability | undefined {
  if (scopes === 'unlimited') {
    return undefined;
  }
  return keys.find((needed) => !scopes.has(needed));
}
