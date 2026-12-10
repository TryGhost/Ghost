import assert from 'node:assert/strict';
import { APP_PERMISSION_KEYS } from '@tryghost/app-contracts';
import { authorize } from '../../../../../core/server/auth/policy/authorize';
import { getGrantFlags } from '../../../../../core/server/auth/permissions/can-this';
import { permissions as permissionData } from '../../../../../core/server/auth/permissions/permissions-data';
import * as rolePermissions from '../../../../../core/server/auth/permissions/role-permissions';
import type { Permission } from '../../../../../core/server/auth/permissions/role-permissions';
import type { Principal } from '../../../../../core/server/auth/principal';

/** What canThis loaded for each actor before the policy core */
interface LoadedActors {
  user: { permissions: Permission[]; roles: Array<{ name: string }> } | null;
  apiKey: { permissions: Permission[]; roles: Array<{ name: string } | null> } | null;
}

// canThis' grant check before the policy core, kept verbatim apart from lodash
function legacyGrantFlags(loaded: LoadedActors, actType: string, objType: string) {
  const userPermissions = loaded.user ? loaded.user.permissions : null;
  const apiKeyPermissions = loaded.apiKey ? loaded.apiKey.permissions : null;

  let hasUserPermission: boolean | undefined;
  let hasApiKeyPermission: boolean;

  const checkPermission = (perm: Permission) =>
    perm.action_type === actType && perm.object_type === objType;

  const isOwner = Boolean(loaded.user?.roles?.some((role) => role.name === 'Owner'));
  if (isOwner) {
    hasUserPermission = true;
  } else if (userPermissions && userPermissions.length > 0) {
    hasUserPermission = userPermissions.some(checkPermission);
  }

  hasApiKeyPermission = true;
  if (apiKeyPermissions !== null) {
    if (loaded.user) {
      hasApiKeyPermission = true;
    } else {
      hasUserPermission = true;
      hasApiKeyPermission = apiKeyPermissions.some(checkPermission);
    }
  }

  return { hasUserPermission, hasApiKeyPermission };
}

// What the removed providers loaded for these role names
function loadUser(roles: string[]) {
  return { permissions: rolePermissions.forRoles(roles), roles: roles.map((name) => ({ name })) };
}

function loadApiKey(role: string | null) {
  return {
    permissions: role ? rolePermissions.forRoles([role]) : [],
    roles: [role ? { name: role } : null],
  };
}

const userView = (roles: string[]) =>
  Object.freeze({
    id: '1',
    email: 'a@example.com',
    name: 'A',
    status: 'active',
    roles: roles.map((name) => ({ id: `role-${name}`, name })),
  });
const keyView = (type: string, role: string | null) =>
  Object.freeze({
    id: 'key',
    type,
    user_id: null,
    integration_id: 'integration',
    role: role ? { id: `role-${role}`, name: role } : null,
  });

// Apps are always scoped, and here hold every key
const everyKey = Object.entries(permissionData).flatMap(([objectType, actions]) =>
  actions.map((action) => `${objectType}:${action}`),
);

const staffRoles = ['Owner', 'Administrator', 'Super Editor', 'Editor', 'Author', 'Contributor'];
const integrationRoles = rolePermissions.roleNames().filter((name) => name.endsWith('Integration'));

// The scopes each method comes with, which the legacy check knew nothing of. They are written
// out here, apart from the app scope registry, so the test doesn't take them from the policy it
// checks.
const STAFF_SESSION_ONLY = [
  'user:transfer_ownership',
  'db:delete_all_content',
  'authentication:reset',
];
const INTEGRATION_KEY_SCOPES = [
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
];

const unscoped = () => true;
const staffTokenScopes = (key: string) => !STAFF_SESSION_ONLY.includes(key);
const integrationKeyScopes = (key: string) => INTEGRATION_KEY_SCOPES.includes(key);
const appScopes = (key: string) => (APP_PERMISSION_KEYS as readonly string[]).includes(key);

interface Case {
  name: string;
  principal: Principal;
  /** What canThis loaded for the same request before */
  legacy: LoadedActors;
  /** Whether the scopes the principal's method comes with allow a key */
  inScope: (key: string) => boolean;
}

const cases: Case[] = [];

for (const role of [...staffRoles, ...integrationRoles, 'Unknown Role']) {
  const user = loadUser([role]);
  cases.push({
    name: `${role} session`,
    principal: { kind: 'user', method: 'session', user: userView([role]) },
    legacy: { user, apiKey: null },
    inScope: unscoped,
  });
  // A staff token's key has no role; canThis used to load it anyway
  cases.push({
    name: `${role} staff token`,
    principal: {
      kind: 'user',
      method: 'staff_token',
      user: userView([role]),
      apiKey: { ...keyView('admin', null), user_id: '1', integration_id: null },
    },
    legacy: { user, apiKey: loadApiKey(null) },
    inScope: staffTokenScopes,
  });
  cases.push({
    name: `app acting for ${role}, scoped to every key`,
    principal: {
      kind: 'app',
      method: 'oauth_authorization_code',
      app: { id: 'installation' },
      actingFor: userView([role]),
      scopes: everyKey,
    },
    legacy: { user, apiKey: null },
    inScope: appScopes,
  });
}

cases.push({
  name: 'user with no roles',
  principal: { kind: 'user', method: 'session', user: userView([]) },
  legacy: { user: loadUser([]), apiKey: null },
  inScope: unscoped,
});

// Ghost gives a user one role, but roles_users allows several; grants are their union
const everyRole = [...staffRoles, ...integrationRoles, 'Unknown Role'];
const roleSets = everyRole.flatMap((first, i) =>
  everyRole.slice(i + 1).map((second) => [first, second]),
);
roleSets.push(['Editor', 'Author', 'Editor'], ['Contributor', 'Owner', 'Author']);
for (const roles of roleSets) {
  cases.push({
    name: `user with roles ${roles.join(' + ')}`,
    principal: { kind: 'user', method: 'session', user: userView(roles) },
    legacy: { user: loadUser(roles), apiKey: null },
    inScope: unscoped,
  });
}

for (const role of [...integrationRoles, ...staffRoles, 'Unknown Role']) {
  cases.push({
    name: `${role} admin key`,
    principal: {
      kind: 'integration',
      method: 'admin_api_key',
      apiKey: keyView('admin', role),
      integration: null,
    },
    legacy: { user: null, apiKey: loadApiKey(role) },
    inScope: integrationKeyScopes,
  });
}

cases.push({
  name: 'content key',
  principal: {
    kind: 'integration',
    method: 'content_api_key',
    apiKey: keyView('content', null),
    integration: null,
  },
  legacy: { user: null, apiKey: loadApiKey(null) },
  inScope: unscoped,
});
cases.push({
  name: 'anonymous',
  principal: { kind: 'anonymous' },
  legacy: { user: null, apiKey: null },
  inScope: unscoped,
});

const checks = Object.entries(permissionData).flatMap(([objectType, actions]) =>
  actions.map((action) => [action, objectType] as const),
);

describe('Authorization policy equivalence with the legacy grant check', function () {
  for (const { name, principal, legacy: legacyLoaded, inScope } of cases) {
    it(name, async function () {
      const mismatches: string[] = [];

      for (const [action, objectType] of checks) {
        const legacy = legacyGrantFlags(legacyLoaded, action, objectType);
        const flags = getGrantFlags(principal, action, objectType);
        const allowed = await authorize(principal, action, objectType).then(
          () => true,
          () => false,
        );

        // The grant is the legacy one. A staff access token, an Admin API key and an app are
        // also held to the scopes their method comes with
        const scoped = inScope(`${objectType}:${action}`);
        // Hooks read the flags by truthiness, so undefined and false are the same answer
        if (
          flags.hasUserPermission !== Boolean(legacy.hasUserPermission) ||
          flags.hasApiKeyPermission !== legacy.hasApiKeyPermission ||
          allowed !== Boolean(scoped && legacy.hasUserPermission && legacy.hasApiKeyPermission)
        ) {
          mismatches.push(`${objectType}:${action}`);
        }
      }

      assert.deepEqual(mismatches, []);
    });
  }

  // canThis resolves internal requests before the grant check; policy gives the same answer
  it('internal', async function () {
    const principal: Principal = { kind: 'internal' };
    for (const [action, objectType] of checks) {
      assert.deepEqual(await authorize(principal, action, objectType), {});
    }
  });

  it('covers every check canThis exposes', function () {
    const covered = new Set(checks.map(([action, objectType]) => `${objectType}:${action}`));
    for (const [action, objectTypes] of Object.entries(rolePermissions.actionsMap)) {
      for (const objectType of objectTypes) {
        assert(covered.has(`${objectType}:${action}`), `${objectType}:${action}`);
      }
    }
  });
});
