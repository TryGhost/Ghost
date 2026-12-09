import assert from 'node:assert/strict';
import { authorize, scopeRefusal } from '../../../../../core/server/auth/policy/authorize';
import {
  capabilities,
  holds,
  holdsAsMember,
} from '../../../../../core/server/auth/policy/capabilities';
import { rowRules } from '../../../../../core/server/auth/policy/rules';
import {
  FINER_SCOPES,
  missingScope,
  scopesNeeded,
} from '../../../../../core/server/auth/policy/scopes';
import { permissions as permissionData } from '../../../../../core/server/auth/permissions/permissions-data';
import type { Principal } from '../../../../../core/server/auth/principal';

const roleViews = (roles: string[]) => roles.map((name) => ({ id: `role-${name}`, name }));
const userView = (roles: string[]) => ({
  id: '1',
  email: 'a@example.com',
  name: 'A',
  status: 'active',
  roles: roleViews(roles),
});
const user = (roles: string[], scopes?: string[]): Principal => ({
  kind: 'user',
  method: 'session',
  user: userView(roles),
  ...(scopes ? { scopes } : {}),
});
const integration = (role: string | null, scopes?: string[]): Principal => ({
  kind: 'integration',
  method: role ? 'admin_api_key' : 'content_api_key',
  apiKey: {
    id: 'key',
    type: role ? 'admin' : 'content',
    user_id: null,
    integration_id: 'integration',
    role: role ? { id: `role-${role}`, name: role } : null,
  },
  integration: null,
  ...(scopes ? { scopes } : {}),
});
const appPrincipal = (roles: string[] | null, scopes: string[] | undefined): Principal => ({
  kind: 'app',
  method: roles ? 'oauth_authorization_code' : 'oauth_client_credentials',
  app: { id: 'installation' },
  actingFor: roles ? userView(roles) : null,
  scopes: scopes as string[],
});

const memberToken: Principal = {
  kind: 'member',
  method: 'members_token',
  member: { email: 'member@example.com' },
  apiKey: {
    id: 'key',
    type: 'content',
    user_id: null,
    integration_id: 'integration',
    role: null,
  },
};
const memberSession: Principal = {
  kind: 'member',
  method: 'member_session',
  member: { email: 'member@example.com' },
};

const noPermission = { errorType: 'NoPermissionError' };

describe('Authorization policy', function () {
  describe('capabilities', function () {
    it('grants Owner every key, unscoped', function () {
      const owner = capabilities(user(['Owner']));
      assert(owner.granted.has('db:delete_all_content'));
      assert(owner.granted.has('upgrade:add'));
      assert.equal(owner.granted, capabilities({ kind: 'internal' }).granted);
      assert.equal(owner.scopes, 'unlimited');
    });

    it('grants a staff role its role grants', function () {
      const { granted } = capabilities(user(['Contributor']));
      assert(granted.has('post:browse'));
      assert(!granted.has('post:publish'));
      assert(!granted.has('setting:edit'));
    });

    it('grants the union of a user’s roles, whatever their order', function () {
      const editor = capabilities(user(['Editor'])).granted;
      const author = capabilities(user(['Author'])).granted;
      const both = capabilities(user(['Author', 'Editor', 'Author'])).granted;
      assert.deepEqual(both, editor.union(author));
      assert.deepEqual(both, capabilities(user(['Editor', 'Author'])).granted);
      assert.deepEqual(capabilities(user(['Unknown Role'])).granted, new Set());
    });

    it('computes once per principal', function () {
      const principal = user(['Editor']);
      assert.equal(capabilities(principal), capabilities(principal));
    });

    it('does not give an integration key the Owner bypass', function () {
      assert.equal(capabilities(integration('Owner')).granted.size, 0);
    });

    it('grants a content key and an anonymous request nothing', function () {
      assert.equal(capabilities(integration(null)).granted.size, 0);
      assert.equal(capabilities({ kind: 'anonymous' }).granted.size, 0);
    });

    it('grants a member only the metafields on their own record', function () {
      for (const principal of [memberToken, memberSession]) {
        assert.deepEqual(
          capabilities(principal).granted,
          new Set(['member_metafield:read', 'member_metafield:edit']),
        );
        assert.equal(capabilities(principal).scopes, 'unlimited');
      }
    });

    it('grants an app with no user exactly its scopes', function () {
      const app = capabilities(appPrincipal(null, ['post:read']));
      assert.deepEqual([...app.granted], ['post:read']);
      assert.deepEqual(app.scopes, new Set(['post:read']));
    });

    it('grants an app acting for a user that user’s grants, capped by its scopes', function () {
      const app = capabilities(appPrincipal(['Editor'], ['post:read']));
      assert.deepEqual(app.granted, capabilities(user(['Editor'])).granted);
      assert.deepEqual(app.scopes, new Set(['post:read']));
    });

    it('expands a wildcard scope to every action of its type', function () {
      const { scopes } = capabilities(integration(null, ['webhook:*', 'tag:read', 'nope:*']));
      assert.deepEqual(
        scopes,
        new Set(['webhook:add', 'webhook:edit', 'webhook:destroy', 'tag:read']),
      );
      assert.deepEqual(
        [...capabilities(appPrincipal(null, ['webhook:*'])).granted],
        ['webhook:add', 'webhook:edit', 'webhook:destroy'],
      );
    });

    it('expands a wildcard scope to the finer scopes of its type too', function () {
      const { scopes } = capabilities(integration(null, ['post:*']));
      for (const key of FINER_SCOPES) {
        assert(scopes !== 'unlimited' && scopes.has(key), key);
      }
    });

    it('gives a whole wildcard only; extra fields grant nothing', function () {
      const { scopes } = capabilities(integration(null, ['post:*:extra', 'post:edit:extra']));
      assert.deepEqual(scopes, new Set(['post:*:extra', 'post:edit:extra']));
      assert.equal(missingScope(scopes, ['post:edit']), 'post:edit');
    });

    it('allows an app nothing when its scopes are missing', function () {
      const actingForOwner = capabilities(appPrincipal(['Owner'], undefined));
      assert.deepEqual(actingForOwner.scopes, new Set());
      assert.deepEqual(capabilities(appPrincipal(null, undefined)).granted, new Set());
    });

    it('grants and allows nothing to a principal of a kind it does not know', function () {
      const unknown = { kind: 'service', user: userView(['Owner']) } as unknown as Principal;
      assert.deepEqual(capabilities(unknown), { granted: new Set(), scopes: new Set() });
    });

    it('scopes a token principal by its scopes', function () {
      assert.deepEqual(capabilities(user(['Owner'], ['tag:edit'])).scopes, new Set(['tag:edit']));
      assert.deepEqual(capabilities(integration(null, [])).scopes, new Set());
    });
  });

  describe('scopes', function () {
    it('allows everything when unlimited', function () {
      assert.equal(missingScope('unlimited', ['db:delete_all_content']), undefined);
    });

    it('allows only listed keys when scoped', function () {
      assert.equal(missingScope(new Set(['post:read']), ['post:read']), undefined);
      assert.equal(missingScope(new Set(['post:read']), ['post:edit']), 'post:edit');
    });

    it('has no finer scope that is a permission, as roles hold none', function () {
      for (const finer of FINER_SCOPES) {
        const [objectType, action] = finer.split(':') as [string, string];
        const actions: readonly string[] = Object.hasOwn(permissionData, objectType)
          ? permissionData[objectType as keyof typeof permissionData]
          : [];
        assert.ok(!actions.includes(action), finer);
      }
    });

    it('needs the finer scope a route names before the action’s own key', function () {
      assert.deepEqual(scopesNeeded('post:read'), ['post:read']);
      assert.deepEqual(scopesNeeded('post:read', 'post:read_stats'), [
        'post:read_stats',
        'post:read',
      ]);
      // A finer scope has no base of its own: each route names the permission it goes with
      assert.deepEqual(scopesNeeded('post:browse', 'post:read_stats'), [
        'post:read_stats',
        'post:browse',
      ]);
      assert.throws(() => scopesNeeded('post:read', 'post:read_stat'), {
        errorType: 'IncorrectUsageError',
      });
    });

    it('names the first key the scopes lack', function () {
      const needed = scopesNeeded('post:read', 'post:read_stats');
      assert.equal(missingScope('unlimited', needed), undefined);
      assert.equal(missingScope(new Set(['post:read', 'post:read_stats']), needed), undefined);
      assert.equal(missingScope(new Set(['post:read']), needed), 'post:read_stats');
      assert.equal(missingScope(new Set(['post:read_stats']), needed), 'post:read');
      assert.equal(missingScope(new Set([]), needed), 'post:read_stats');
      // A finer scope adds nothing to the permission it goes with
      assert.equal(missingScope(new Set(['post:read_stats']), ['post:browse']), 'post:browse');
    });
  });

  describe('scopeRefusal', function () {
    it('refuses nothing the scopes allow, or a principal without scopes', function () {
      assert.equal(scopeRefusal(appPrincipal(['Owner'], ['tag:read']), 'tag:read'), undefined);
      assert.equal(
        scopeRefusal(
          appPrincipal(null, ['post:read', 'post:read_stats']),
          'post:read',
          'post:read_stats',
        ),
        undefined,
      );
      assert.equal(
        scopeRefusal(user(['Owner']), 'db:delete_all_content', 'post:export'),
        undefined,
      );
    });

    it('names the first scope an app lacks, the finer scope ahead of the key', function () {
      assert.deepEqual(
        [
          scopeRefusal(appPrincipal(null, ['tag:browse']), 'tag:read'),
          scopeRefusal(appPrincipal(null, ['post:read']), 'post:read', 'post:read_stats'),
          scopeRefusal(appPrincipal(null, []), 'post:read', 'post:read_stats'),
        ].map((refusal) => refusal && { code: refusal.code, message: refusal.message }),
        [
          {
            code: 'APP_SCOPE_REQUIRED',
            message: 'This app was not approved for the tag:read scope',
          },
          {
            code: 'APP_SCOPE_REQUIRED',
            message: 'This app was not approved for the post:read_stats scope',
          },
          {
            code: 'APP_SCOPE_REQUIRED',
            message: 'This app was not approved for the post:read_stats scope',
          },
        ],
      );
    });

    it('refuses an app a key no scope names as APP_NOT_ALLOWED', function () {
      for (const [key, finerScope] of [
        ['member:browse', undefined],
        ['post:browse', 'post:export'],
      ] as const) {
        assert.equal(
          scopeRefusal(appPrincipal(null, ['post:browse']), key, finerScope)?.code,
          'APP_NOT_ALLOWED',
          `${key} ${finerScope}`,
        );
      }
    });

    it('gives any other scoped principal the generic refusal', function () {
      const refusal = scopeRefusal(user(['Owner'], ['tag:read']), 'tag:edit');
      assert.equal(refusal?.errorType, 'NoPermissionError');
      assert.equal(refusal?.code, null);
    });

    it('throws on a finer scope that doesn’t exist', function () {
      assert.throws(() => scopeRefusal(user(['Owner']), 'post:read', 'post:nope'), {
        errorType: 'IncorrectUsageError',
      });
    });
  });

  describe('authorize', function () {
    it('lets an internal request through', async function () {
      assert.deepEqual(await authorize({ kind: 'internal' }, 'edit', 'post'), {});
    });

    it('allows a granted, unscoped key', async function () {
      assert.deepEqual(await authorize(user(['Editor']), 'publish', 'post'), {});
    });

    it('refuses a key that is not granted', async function () {
      await assert.rejects(authorize(user(['Author']), 'edit', 'setting'), noPermission);
      await assert.rejects(authorize({ kind: 'anonymous' }, 'browse', 'post'), noPermission);
    });

    it('refuses a member what it refuses an anonymous request', async function () {
      for (const principal of [memberToken, memberSession]) {
        await assert.rejects(authorize(principal, 'browse', 'post'), noPermission);
        await assert.rejects(authorize(principal, 'edit', 'post'), noPermission);
        await assert.rejects(authorize(principal, 'browse', 'member'), noPermission);
      }
    });

    it('refuses a granted key the scopes lack, even for Owner', async function () {
      const owner = user(['Owner'], ['tag:read']);
      assert.deepEqual(await authorize(owner, 'read', 'tag'), {});
      await assert.rejects(authorize(owner, 'edit', 'tag'), noPermission);
    });

    it('refuses an app acting for an Owner when its scopes are missing', async function () {
      await assert.rejects(
        authorize(appPrincipal(['Owner'], undefined), 'read', 'tag'),
        noPermission,
      );
    });

    it('refuses a principal of a kind it does not know', async function () {
      const unknown = { kind: 'service', user: userView(['Owner']) } as unknown as Principal;
      await assert.rejects(authorize(unknown, 'browse', 'post'), noPermission);
    });

    it('decides a route that names a finer scope by its permission for a principal with no scopes', async function () {
      // Roles hold no finer scope; whoever holds the route's permission takes the action
      const stats = { finerScope: 'post:read_stats' };
      assert.deepEqual(await authorize(user(['Contributor']), 'read', 'post', stats), {});
      assert.deepEqual(
        await authorize(integration('DB Backup Integration'), 'browse', 'post', {
          finerScope: 'post:export',
        }),
        {},
      );
      assert.deepEqual(
        await authorize(user(['Editor']), 'destroy', 'post', { finerScope: 'post:bulk_destroy' }),
        {},
      );
      await assert.rejects(
        authorize(integration('Scheduler Integration'), 'browse', 'post', stats),
        noPermission,
      );
    });

    it('needs the finer scope and the route’s permission from a scoped principal', async function () {
      const owner = (scopes: string[]) => appPrincipal(['Owner'], scopes);
      const stats = { finerScope: 'post:read_stats' };
      assert.deepEqual(
        await authorize(owner(['post:read', 'post:read_stats']), 'read', 'post', stats),
        {},
      );
      assert.deepEqual(
        await authorize(owner(['post:browse', 'post:read_stats']), 'browse', 'post', stats),
        {},
      );
      // A permission the route doesn't check doesn't count
      await assert.rejects(
        authorize(owner(['post:browse', 'post:read_stats']), 'read', 'post', stats),
        noPermission,
      );
      await assert.rejects(authorize(owner(['post:read']), 'read', 'post', stats), noPermission);
      await assert.rejects(
        authorize(owner(['post:read_stats']), 'read', 'post', stats),
        noPermission,
      );
      await assert.rejects(
        authorize(owner(['post:destroy']), 'destroy', 'post', { finerScope: 'post:bulk_destroy' }),
        noPermission,
      );
      // With no user, an app is granted its scopes, so it needs the permission there too
      assert.deepEqual(
        await authorize(
          appPrincipal(null, ['post:read', 'post:read_stats']),
          'read',
          'post',
          stats,
        ),
        {},
      );
    });

    it('refuses an app as APP_SCOPE_REQUIRED, naming the scope it lacks', async function () {
      await assert.rejects(authorize(appPrincipal(['Owner'], ['tag:browse']), 'read', 'tag'), {
        ...noPermission,
        code: 'APP_SCOPE_REQUIRED',
        message: 'This app was not approved for the tag:read scope',
      });
    });

    it('refuses an app an action no scope names as APP_NOT_ALLOWED', async function () {
      await assert.rejects(authorize(appPrincipal(['Owner'], ['tag:browse']), 'browse', 'member'), {
        ...noPermission,
        code: 'APP_NOT_ALLOWED',
        message: 'Apps are not allowed to access this endpoint',
      });
    });

    it('gives the generic refusal for a role that lacks the key, and for another principal’s scopes', async function () {
      const generic = { ...noPermission, code: null };
      await assert.rejects(
        authorize(appPrincipal(['Contributor'], ['tag:edit']), 'edit', 'tag'),
        generic,
      );
      await assert.rejects(authorize(user(['Owner'], ['tag:read']), 'edit', 'tag'), generic);
      await assert.rejects(
        authorize(integration('Admin Integration', ['tag:read']), 'edit', 'tag'),
        generic,
      );
    });

    it('has no row rules yet', function () {
      assert.deepEqual(Object.keys(rowRules), []);
    });
  });

  describe('holds', function () {
    it('holds a key a member is granted, and none it is not', function () {
      for (const principal of [memberToken, memberSession]) {
        assert(holds(principal, 'member_metafield:read'));
        assert(holds(principal, 'member_metafield:edit'));
        assert(!holds(principal, 'post:browse'));
        assert(!holds(principal, 'member:browse'));
      }
    });

    it('holds as any member exactly what a signed-in member holds', function () {
      for (const key of [
        'member_metafield:read',
        'member_metafield:edit',
        'member:browse',
      ] as const) {
        assert.equal(holdsAsMember(key), holds(memberSession, key), key);
      }
    });

    it('holds a granted key only while the scopes allow it', function () {
      assert(holds(user(['Administrator']), 'member:browse'));
      assert(!holds(user(['Administrator'], ['tag:read']), 'member:browse'));
      assert(!holds(user(['Editor']), 'member:browse'));
    });

    it('holds an app’s approved scopes when it acts on its own', function () {
      const app = appPrincipal(null, ['shop:manage']);
      assert(holds(app, 'shop:manage'));
      assert(!holds(app, 'member:browse'));
    });

    it('holds every key for internal code and none for an anonymous request', function () {
      assert(holds({ kind: 'internal' }, 'member_custom_field:edit'));
      assert(holds({ kind: 'internal' }, 'shop:manage'));
      assert(!holds({ kind: 'anonymous' }, 'member_metafield:read'));
    });
  });
});
