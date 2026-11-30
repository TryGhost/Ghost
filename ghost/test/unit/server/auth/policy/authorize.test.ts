import assert from 'node:assert/strict';
import { authorize } from '../../../../../core/server/auth/policy/authorize';
import { capabilities } from '../../../../../core/server/auth/policy/capabilities';
import { rowRules } from '../../../../../core/server/auth/policy/rules';
import {
  baseKey,
  FINER_SCOPES,
  missingScope,
  scopesAllow,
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
      for (const key of Object.keys(FINER_SCOPES)) {
        assert(scopes !== 'unlimited' && scopes.has(key as `${string}:${string}`), key);
      }
    });

    it('gives a whole wildcard only; extra fields grant nothing', function () {
      const { scopes } = capabilities(integration(null, ['post:*:extra', 'post:edit:extra']));
      assert.deepEqual(scopes, new Set(['post:*:extra', 'post:edit:extra']));
      assert.equal(scopesAllow(scopes, 'post:edit'), false);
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
      assert.equal(scopesAllow('unlimited', 'db:delete_all_content'), true);
    });

    it('allows only listed keys when scoped', function () {
      assert.equal(scopesAllow(new Set(['post:read']), 'post:read'), true);
      assert.equal(scopesAllow(new Set(['post:read']), 'post:edit'), false);
    });

    it('maps each finer scope to a base permission that is not itself finer', function () {
      for (const [finer, base] of Object.entries(FINER_SCOPES)) {
        const [objectType, action] = base.split(':') as [keyof typeof permissionData, string];
        assert.ok((permissionData[objectType] as readonly string[]).includes(action), base);
        const [finerType, finerAction] = finer.split(':') as [string, string];
        const actions: readonly string[] = Object.hasOwn(permissionData, finerType)
          ? permissionData[finerType as keyof typeof permissionData]
          : [];
        // A role can't hold a finer scope, so none is a permission
        assert.ok(!actions.includes(finerAction), finer);
      }
      assert.equal(baseKey('post:read_stats'), 'post:browse');
      assert.equal(baseKey('post:bulk_destroy'), 'post:destroy');
      assert.equal(baseKey('post:edit'), 'post:edit');
    });

    it('allows a finer scope only together with its base key', function () {
      assert.equal(scopesAllow('unlimited', 'post:read_stats'), true);
      assert.equal(
        scopesAllow(new Set(['post:browse', 'post:read_stats']), 'post:read_stats'),
        true,
      );
      assert.equal(missingScope(new Set(['post:browse']), 'post:read_stats'), 'post:read_stats');
      assert.equal(missingScope(new Set(['post:read_stats']), 'post:read_stats'), 'post:browse');
      assert.equal(
        missingScope(new Set(['post:destroy']), 'post:bulk_destroy'),
        'post:bulk_destroy',
      );
      // The finer scope adds nothing to its base
      assert.equal(scopesAllow(new Set(['post:read_stats']), 'post:browse'), false);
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

    it('decides a finer scope as its base permission for a principal with no scopes', async function () {
      // Roles hold no finer scope; whoever holds the base permission takes the action
      assert.deepEqual(await authorize(user(['Contributor']), 'readStats', 'post'), {});
      assert.deepEqual(await authorize(integration('DB Backup Integration'), 'export', 'post'), {});
      assert.deepEqual(await authorize(user(['Editor']), 'bulkDestroy', 'post'), {});
      await assert.rejects(authorize(user(['Author']), 'edit', 'setting'), noPermission);
      await assert.rejects(
        authorize(integration('Scheduler Integration'), 'readStats', 'post'),
        noPermission,
      );
    });

    it('needs a finer scope and its base key from a scoped principal', async function () {
      const owner = (scopes: string[]) => appPrincipal(['Owner'], scopes);
      assert.deepEqual(
        await authorize(owner(['post:browse', 'post:read_stats']), 'readStats', 'post'),
        {},
      );
      await assert.rejects(authorize(owner(['post:browse']), 'readStats', 'post'), noPermission);
      await assert.rejects(
        authorize(owner(['post:read_stats']), 'readStats', 'post'),
        noPermission,
      );
      await assert.rejects(authorize(owner(['post:destroy']), 'bulkDestroy', 'post'), noPermission);
      // With no user, an app is granted its scopes, so it needs the base key there too
      assert.deepEqual(
        await authorize(
          appPrincipal(null, ['post:browse', 'post:read_stats']),
          'readStats',
          'post',
        ),
        {},
      );
    });

    it('has no row rules yet', function () {
      assert.deepEqual(Object.keys(rowRules), []);
    });
  });
});
