import assert from 'node:assert/strict';
import { appOutOfScope } from '../../../../../core/server/auth/policy/app-refusals';

describe('appOutOfScope()', function () {
  it('refuses as APP_SCOPE_REQUIRED, naming the scope, when an app can be approved for the key', function () {
    for (const key of ['post:browse', 'post:read_stats']) {
      const refusal = appOutOfScope(key);
      assert.equal(refusal.code, 'APP_SCOPE_REQUIRED', key);
      assert.equal(refusal.message, `This app was not approved for the ${key} scope`);
    }
  });

  it('refuses as APP_NOT_ALLOWED when no scope names the key', function () {
    // No member scopes exist, and no app scope names bulk deletes
    for (const key of ['member:browse', 'post:bulk_destroy', 'db:delete_all_content']) {
      assert.equal(appOutOfScope(key).code, 'APP_NOT_ALLOWED', key);
    }
  });
});
