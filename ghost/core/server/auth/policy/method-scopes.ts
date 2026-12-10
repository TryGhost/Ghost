import { APP_PERMISSION_KEYS } from '@tryghost/app-contracts';
import type { Principal } from '../principal';
import type { Capabilities, Capability } from './capabilities';

/**
 * The scopes a principal has from its method, before any of its own: a staff access token, an
 * integration's Admin API key and an app each come with a set, and a staff user's own session
 * comes with none. They are scopes like any other, so every permission check holds the principal
 * to them, and the Admin API's route check is one of those checks.
 *
 * To let integration keys call an Admin API route, add the route's permission key, and its finer
 * scope if it has one, to `INTEGRATION_KEY_SCOPES`.
 */

/** The permission keys a staff access token's scopes leave out, which only a session may use */
export const STAFF_SESSION_ONLY: ReadonlySet<Capability> = new Set([
  'user:transfer_ownership',
  'db:delete_all_content',
  'authentication:reset',
]);

/**
 * The scopes of an integration's Admin API key, finer scopes included: the keys of the routes an
 * integration may call, and any other key a call to one of those routes checks on its way.
 */
export const INTEGRATION_KEY_SCOPES: ReadonlySet<Capability> = new Set([
  'action:browse',
  'automation:add',
  'automation:edit',
  'automation:poll',
  'comment:add',
  'comment:browse',
  'comment:edit',
  'comment:read',
  'config:read',
  'content_import:import_content',
  'db:backup_content',
  'db:export_content',
  'db:import_content',
  'file:upload',
  'gift:flush_deliveries',
  'gift:flush_reminders',
  'gift_link:manage',
  'image:upload',
  'invite:add',
  'label:add',
  'label:browse',
  'label:destroy',
  'label:edit',
  'label:read',
  'media:upload',
  'member:add',
  'member:browse',
  'member:destroy',
  'member:edit',
  'member:read',
  'member_custom_field:add',
  'member_custom_field:browse',
  'member_custom_field:destroy',
  'member_custom_field:edit',
  'member_custom_field:read',
  'member_signin_url:read',
  'members_stripe_connect:auth',
  'newsletter:add',
  'newsletter:browse',
  'newsletter:edit',
  'newsletter:read',
  'oembed:read',
  'offer:add',
  'offer:browse',
  'offer:edit',
  'offer:read',
  'post:add',
  'post:browse',
  'post:bulk_destroy',
  'post:bulk_edit',
  'post:copy',
  'post:destroy',
  'post:edit',
  'post:export',
  'post:publish',
  'post:read',
  'product:add',
  'product:browse',
  'product:edit',
  'product:read',
  // Not a route's key: `GET /roles?permissions=assign` asks it of each role it lists
  'role:assign',
  'role:browse',
  'segment:browse',
  'segment:read',
  'setting:browse',
  'tag:add',
  'tag:browse',
  'tag:destroy',
  'tag:edit',
  'tag:read',
  'theme:activate',
  'theme:add',
  'user:browse',
  'user:read',
  'user:read_staff_token',
  'webhook:add',
  'webhook:destroy',
  'webhook:edit',
]);

/** The scopes an app can be approved for. An app's own scopes are the ones it was approved for. */
const APP_SCOPES: ReadonlySet<Capability> = new Set(APP_PERMISSION_KEYS);

const everyKey = () => true;
const noKey = () => false;
const within =
  (keys: ReadonlySet<Capability>) =>
  (key: Capability): boolean =>
    keys.has(key);

/** Whether the scopes `principal` has from its method allow a key. Every key, when it has none. */
export function methodScopes(principal: Principal): Capabilities['scopes'] {
  switch (principal.kind) {
    case 'internal':
    case 'anonymous':
      return everyKey;
    case 'user':
      return principal.method === 'staff_token' ? (key) => !STAFF_SESSION_ONLY.has(key) : everyKey;
    case 'integration':
      // `godMode` lifts them, in development
      return principal.method === 'admin_api_key' && !principal.godMode
        ? within(INTEGRATION_KEY_SCOPES)
        : everyKey;
    case 'app':
      return within(APP_SCOPES);
    // A kind this doesn't know is allowed nothing, rather than left unscoped
    default: {
      // Fails the type check until a new kind is handled above
      const unhandled: never = principal;
      void unhandled;
      return noKey;
    }
  }
}
