import errors from '@tryghost/errors';
import type { Capabilities, Capability } from './capabilities';

/**
 * The finer scopes. A finer scope splits an extra capability out of a permission.
 *
 * Roles hold permissions only, so a staff user needs just the route's permission. A scoped
 * principal needs the finer scope as well: an app in its approved scopes, and an integration key
 * in the scopes `method-scopes.ts` gives it.
 *
 * A finer scope has no base permission of its own. Each route names its permission and its
 * finer scope side by side, in `permissions.finerScope`.
 */
export const FINER_SCOPES = Object.freeze([
  // How each post performed, with its feedback as totals. Used with `post:read`, for one post or
  // a batch.
  'post:read_stats',
  // `GET /feedback/:id`, each member's feedback on a post. Used with `post:read`. It keeps the
  // per-member list from an app approved for `post:read_stats`: no app or integration key can
  // hold it.
  'post:read_feedback',
  // The posts CSV export. Used with `post:browse`.
  'post:export',
  // Deleting every post or page a filter matches. Used with `post:destroy`.
  'post:bulk_destroy',
  // `PUT /posts/bulk` and `PUT /pages/bulk`, which edit every post or page a filter matches. Used
  // with `post:edit`. It keeps an app approved for `post:edit` to one post at a time, as before:
  // integration keys hold it and no app can.
  'post:bulk_edit',
  // `POST /posts/:id/copy` and `POST /pages/:id/copy`. Used with `post:add`. It keeps an app
  // approved for `post:add` from copying, as before: integration keys hold it and no app can.
  'post:copy',
  // The `/stats/comments*` routes, which check `comment:browse`. It keeps them from integration
  // keys, as before, which hold `comment:browse` for the `/comments` routes.
  'comment:read_stats',
  // The `/stats/*` routes that check `member:browse`: member counts, MRR, subscriptions,
  // referrers, sources and top posts. It keeps them from integration keys, as before, which hold
  // `member:browse` for the `/members` routes, `/members/stats/*` included.
  'member:read_stats',
  // `GET /tinybird/token`, the token Admin reads web analytics from Tinybird with, which checks
  // `member:browse`. It keeps the token from integration keys, as before.
  'member:read_tinybird_token',
  // The `/stripe/checkout/*` routes: configuration, preview and branding. Used with
  // `product:read` and `product:edit`. It keeps them from integration keys, as before, which
  // hold both permissions for the `/tiers` routes.
  'product:stripe_checkout',
  // `POST /exports` and `GET /exports/download`, the site export that is built in the background.
  // Used with `db:export_content`. It keeps them from integration keys, as before, which hold
  // `db:export_content` for `GET /db`.
  'db:export_site',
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
  return keys.find((needed) => !scopes(needed));
}
