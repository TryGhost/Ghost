import assert from 'node:assert/strict';
import { APP_PERMISSION_KEYS } from '@tryghost/app-contracts';

import { scopeRefusal } from '../../../../../core/server/auth/policy/authorize';
import { capabilities } from '../../../../../core/server/auth/policy/capabilities';
import type { Principal } from '../../../../../core/server/auth/principal';
import {
  anonymous,
  app,
  integration,
  session,
  staffToken,
} from '../../../../utils/admin-api-callers';

const allowed = (principal: Principal, key: `${string}:${string}`) =>
  capabilities(principal).scopes(key);

// Keys a staff access token, an integration key and an app are each refused
const HELD_BACK = ['db:delete_all_content', 'integration:browse', 'member:browse'] as const;

const refusalOf = (principal: Principal, key: `${string}:${string}`) => {
  const refusal = scopeRefusal(principal, key);
  return (
    refusal && { statusCode: refusal.statusCode, code: refusal.code, message: refusal.message }
  );
};

describe('the scopes a principal’s method comes with', function () {
  it('leave a staff session, an anonymous request and Ghost’s own code unscoped', function () {
    for (const principal of [
      session.principal,
      anonymous.principal,
      { kind: 'internal' },
    ] as const) {
      for (const key of [...HELD_BACK, 'no_such:key'] as const) {
        assert.equal(allowed(principal, key), true, key);
      }
    }
  });

  it('allow a staff access token every key but the three kept to a staff session', function () {
    for (const key of [
      'user:transfer_ownership',
      'db:delete_all_content',
      'authentication:reset',
    ] as const) {
      assert.equal(allowed(staffToken.principal, key), false, key);
    }
    for (const key of ['post:browse', 'db:export_content', 'user:edit', 'no_such:key'] as const) {
      assert.equal(allowed(staffToken.principal, key), true, key);
    }
  });

  it('allow an integration’s Admin API key only the scopes listed for it', function () {
    for (const key of ['post:browse', 'post:export', 'image:upload', 'member:browse'] as const) {
      assert.equal(allowed(integration.principal, key), true, key);
    }
    for (const key of [
      'integration:browse',
      'setting:edit',
      'user:edit',
      'db:delete_all_content',
      'post:read_stats',
      'member:read_stats',
      'no_such:key',
      'post:*',
    ] as const) {
      assert.equal(allowed(integration.principal, key), false, key);
    }
  });

  it('leave a Content API key unscoped', function () {
    const contentKey: Principal = {
      kind: 'integration',
      method: 'content_api_key',
      apiKey: { id: 'key', type: 'content', user_id: null, integration_id: 'i', role: null },
      integration: null,
    };
    for (const key of HELD_BACK) {
      assert.equal(allowed(contentKey, key), true, key);
    }
  });

  it('lift the integration scopes from an Admin API key in god mode', function () {
    assert.equal(integration.principal.kind, 'integration');
    const godMode = { ...integration.principal, godMode: true } as Principal;
    for (const key of HELD_BACK) {
      assert.equal(allowed(godMode, key), true, key);
    }
  });

  it('leave an Admin API key’s own scopes in force in god mode', function () {
    const godMode = { ...integration.principal, godMode: true, scopes: ['post:browse'] };
    assert.equal(scopeRefusal(godMode as Principal, 'post:browse'), undefined);
    assert.deepEqual(refusalOf(godMode as Principal, 'integration:browse'), {
      statusCode: 403,
      code: null,
      message: 'API tokens do not have permission to access this endpoint',
    });
  });

  it('allow an app only the scopes an app can be approved for, of those it holds', function () {
    const outside = ['member:browse', 'post:export', 'image:upload'] as const;
    const everything = app([...APP_PERMISSION_KEYS, 'member:browse', 'post:export', 'image:*']);
    for (const key of APP_PERMISSION_KEYS) {
      assert.equal(allowed(everything.principal, key), true, key);
    }
    for (const key of outside) {
      assert.equal(allowed(everything.principal, key), false, key);
    }
    const some = app(['post:browse', 'member:browse']).principal;
    assert.deepEqual(
      [...APP_PERMISSION_KEYS, ...outside].filter((key) => allowed(some, key)),
      ['post:browse'],
    );
  });

  it('narrow to the principal’s own scopes when it has any', function () {
    const own = ['post:browse', 'db:delete_all_content', 'integration:browse'] as const;
    const allowedOf = (principal: Principal) =>
      [...own, 'tag:browse' as const].filter((key) =>
        allowed({ ...principal, scopes: own } as Principal, key),
      );
    assert.deepEqual(allowedOf(staffToken.principal), ['post:browse', 'integration:browse']);
    assert.deepEqual(allowedOf(integration.principal), ['post:browse']);
    assert.deepEqual(allowedOf(session.principal), own);
  });

  it('refuse each kind of principal in its own words', function () {
    assert.deepEqual(refusalOf(staffToken.principal, 'db:delete_all_content'), {
      statusCode: 403,
      code: null,
      message: 'Staff tokens are not allowed to access this endpoint',
    });
    assert.deepEqual(refusalOf(integration.principal, 'integration:browse'), {
      statusCode: 403,
      code: null,
      message: 'API tokens do not have permission to access this endpoint',
    });
    assert.deepEqual(refusalOf(app(['post:browse']).principal, 'member:browse'), {
      statusCode: 403,
      code: 'APP_NOT_ALLOWED',
      message: 'Apps are not allowed to access this endpoint',
    });
    assert.deepEqual(refusalOf(app(['post:browse']).principal, 'post:read'), {
      statusCode: 403,
      code: 'APP_SCOPE_REQUIRED',
      message: 'This app was not approved for the post:read scope',
    });
    assert.deepEqual(
      refusalOf({ ...session.principal, scopes: ['post:browse'] } as Principal, 'post:read'),
      {
        statusCode: 403,
        code: null,
        message: 'You do not have permission to perform this action',
      },
    );
  });
});
