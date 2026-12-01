import { isAppPermissionKey } from '@tryghost/app-contracts';
import errors from '@tryghost/errors';
import type { Principal } from '../principal';
import { appNotAllowed } from './app-refusals';
import { noPermission } from './authorize';
import type { Capability } from './capabilities';

/**
 * The kinds of caller the Admin API tells apart, and the permission keys each kind may hold. An
 * Admin API route says which permission keys calling it needs, and a caller reaches the route
 * only when its kind may hold every one. To let a kind of caller reach a route, change what that
 * kind may hold here.
 *
 * What a kind may hold is a limit on top of the permission check: a staff user still needs a
 * role that grants the permission, and an app must have been approved for the scope.
 */
export type CallerKind = 'staffSession' | 'staffToken' | 'integrationKey' | 'app';

/** The permission keys a staff user's own session may hold and a staff token may not */
export const STAFF_SESSION_ONLY: ReadonlySet<Capability> = new Set([
  'user:transfer_ownership',
  'db:delete_all_content',
  'authentication:reset',
]);

/**
 * The permission keys an integration's Admin API key may hold, finer scopes included. One that
 * isn't listed is refused.
 */
export const INTEGRATION_PERMISSION_KEYS: ReadonlySet<Capability> = new Set([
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

interface CallerKindPolicy {
  /** Whether a caller of this kind may hold the permission key */
  mayHold(key: Capability): boolean;
  /** Whether a caller of this kind may call a route for someone who hasn't signed in yet */
  mayCallAnonymous: boolean;
  /** The refusal of a caller of this kind on a route that needs one the kind may not hold */
  refusal(): Error;
}

export const CALLER_KINDS: Readonly<Record<CallerKind, CallerKindPolicy>> = {
  staffSession: { mayHold: () => true, mayCallAnonymous: true, refusal: noPermission },
  staffToken: {
    mayHold: (key) => !STAFF_SESSION_ONLY.has(key),
    mayCallAnonymous: true,
    refusal: () =>
      new errors.NoPermissionError({
        message: 'Staff tokens are not allowed to access this endpoint',
      }),
  },
  integrationKey: {
    mayHold: (key) => INTEGRATION_PERMISSION_KEYS.has(key),
    mayCallAnonymous: true,
    refusal: () =>
      new errors.NoPermissionError({
        message: 'API tokens do not have permission to access this endpoint',
        statusCode: 403,
      }),
  },
  // An app may hold the scopes an app can be approved for, and each app holds its own of those
  app: {
    mayHold: isAppPermissionKey,
    mayCallAnonymous: false,
    refusal: appNotAllowed,
  },
};

/** The kind of caller a principal is, or undefined when nobody the Admin API knows made the request */
export function callerKindOf(principal: Principal | undefined): CallerKind | undefined {
  switch (principal?.kind) {
    case 'user':
      return principal.method === 'staff_token' ? 'staffToken' : 'staffSession';
    case 'integration':
      return 'integrationKey';
    case 'app':
      return 'app';
    default:
      return undefined;
  }
}
