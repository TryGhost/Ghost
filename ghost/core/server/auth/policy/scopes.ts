import errors from '@tryghost/errors';
import type { Capabilities, Capability } from './capabilities';

/**
 * The finer scopes. Where one permission covers more than one capability, a finer scope names
 * the extra one, and applies only to scoped principals: roles hold permissions only, so a role,
 * or a principal with no scopes, needs just the route's permission, and a scoped principal needs
 * that permission and the finer scope. A finer scope has no base of its own: each route that
 * performs the extra capability names both keys in its permissions, and every such route names
 * the finer scope, so no other route reaches it.
 */
export const FINER_SCOPES = Object.freeze([
  // How each post performed and its feedback: one post's, alongside `post:read`, or a batch
  // of posts' counts, alongside `post:browse`
  'post:read_stats',
  // The posts CSV export, alongside `post:browse`
  'post:export',
  // Deleting every post or page a filter matches, alongside `post:destroy`
  'post:bulk_destroy',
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
 * The keys a scoped principal needs for an action: the finer scope the route names, if it names
 * one, then the action's own key. A route can only name a finer scope there is, so a typo fails
 * the request rather than leaving the extra capability to the permission alone.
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

/** Whether the scopes allow the key. */
export function scopesAllow(scopes: Capabilities['scopes'], key: Capability): boolean {
  return missingScope(scopes, [key]) === undefined;
}
