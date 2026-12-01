import assert from 'node:assert/strict';
import { APP_PERMISSION_KEYS } from '@tryghost/app-contracts';

import { CALLER_KINDS, callerKindOf } from '../../../../../core/server/auth/policy/caller-kinds';
import {
  anonymous,
  app,
  integration,
  session,
  staffToken,
} from '../../../../utils/admin-api-callers';

describe('the kinds of caller', function () {
  it('tell a staff session, a staff token, an integration key and an app apart', function () {
    assert.equal(callerKindOf(session.principal), 'staffSession');
    assert.equal(callerKindOf(staffToken.principal), 'staffToken');
    assert.equal(callerKindOf(integration.principal), 'integrationKey');
    assert.equal(callerKindOf(app([]).principal), 'app');
  });

  it('give no kind to a request nobody made', function () {
    assert.equal(callerKindOf(undefined), undefined);
    assert.equal(callerKindOf(anonymous.principal), undefined);
    assert.equal(callerKindOf({ kind: 'internal' }), undefined);
  });

  it('let a staff session hold every key', function () {
    for (const key of ['post:browse', 'db:delete_all_content', 'no_such:key'] as const) {
      assert.equal(CALLER_KINDS.staffSession.mayHold(key), true, key);
    }
  });

  it('let a staff token hold every key but the three kept to a staff session', function () {
    for (const key of [
      'user:transfer_ownership',
      'db:delete_all_content',
      'authentication:reset',
    ] as const) {
      assert.equal(CALLER_KINDS.staffToken.mayHold(key), false, key);
    }
    for (const key of ['post:browse', 'db:export_content', 'user:edit', 'no_such:key'] as const) {
      assert.equal(CALLER_KINDS.staffToken.mayHold(key), true, key);
    }
  });

  it('let an integration key hold only the keys listed for it', function () {
    for (const key of ['post:browse', 'post:export', 'image:upload', 'member:browse'] as const) {
      assert.equal(CALLER_KINDS.integrationKey.mayHold(key), true, key);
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
      assert.equal(CALLER_KINDS.integrationKey.mayHold(key), false, key);
    }
  });

  it('let an app hold only a scope an app can be approved for', function () {
    for (const key of APP_PERMISSION_KEYS) {
      assert.equal(CALLER_KINDS.app.mayHold(key), true, key);
    }
    for (const key of ['member:browse', 'post:export', 'image:upload', 'post:*'] as const) {
      assert.equal(CALLER_KINDS.app.mayHold(key), false, key);
    }
  });

  it('let every kind but an app call a route for someone who hasn’t signed in yet', function () {
    for (const kind of ['staffSession', 'staffToken', 'integrationKey'] as const) {
      assert.equal(CALLER_KINDS[kind].mayCallAnonymous, true, kind);
    }
    assert.equal(CALLER_KINDS.app.mayCallAnonymous, false);
  });

  it('refuse each kind in its own words', function () {
    const refusal = (kind: keyof typeof CALLER_KINDS) => {
      const { statusCode, code, message } = CALLER_KINDS[kind].refusal() as Error & {
        statusCode: number;
        code: string | null;
      };
      return { statusCode, code, message };
    };

    assert.deepEqual(refusal('staffToken'), {
      statusCode: 403,
      code: null,
      message: 'Staff tokens are not allowed to access this endpoint',
    });
    assert.deepEqual(refusal('integrationKey'), {
      statusCode: 403,
      code: null,
      message: 'API tokens do not have permission to access this endpoint',
    });
    assert.deepEqual(refusal('app'), {
      statusCode: 403,
      code: 'APP_NOT_ALLOWED',
      message: 'Apps are not allowed to access this endpoint',
    });
  });
});
