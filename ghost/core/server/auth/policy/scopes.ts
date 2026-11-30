import type { Capabilities, Capability } from './capabilities';

/**
 * Finer scopes, each mapped to the permission it splits. Where one permission covers more than
 * one capability, a finer scope names the extra one, and applies only to scoped principals:
 * roles hold base permissions only, so a role, or a principal with no scopes, needs just the
 * base key, and a scoped principal needs the base key and the finer scope. Every point that
 * performs the extra action checks the finer scope's key, so no other route reaches it.
 */
export const FINER_SCOPES = Object.freeze({
  // How each post performed, one post at a time or a batch of them, and its feedback
  'post:read_stats': 'post:browse',
  // The posts CSV export
  'post:export': 'post:browse',
  // Deleting every post or page a filter matches
  'post:bulk_destroy': 'post:destroy',
} as const satisfies Record<Capability, Capability>);

export type FinerScope = keyof typeof FINER_SCOPES;

export function isFinerScope(key: string): key is FinerScope {
  return Object.hasOwn(FINER_SCOPES, key);
}

/** The permission a role must hold for the key: the base of a finer scope, or the key itself. */
export function baseKey(key: Capability): Capability {
  return isFinerScope(key) ? FINER_SCOPES[key] : key;
}

/** The finer scopes of an object type, which its `type:*` scope also covers. */
export function finerScopesOf(objectType: string): Capability[] {
  return Object.keys(FINER_SCOPES).filter(
    (key): key is FinerScope => key.split(':')[0] === objectType,
  );
}

/**
 * The first key the scopes lack for the action, or `undefined` when they allow it. A finer
 * scope needs its base key too, so a finer scope held without its base allows nothing.
 */
export function missingScope(
  scopes: Capabilities['scopes'],
  key: Capability,
): Capability | undefined {
  if (scopes === 'unlimited') {
    return undefined;
  }
  return [key, baseKey(key)].find((needed) => !scopes.has(needed));
}

/** Whether the scopes allow the key, and its base key when it is a finer scope. */
export function scopesAllow(scopes: Capabilities['scopes'], key: Capability): boolean {
  return missingScope(scopes, key) === undefined;
}
