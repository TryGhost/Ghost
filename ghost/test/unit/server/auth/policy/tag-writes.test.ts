import assert from 'node:assert/strict';
import type { CodeInjection } from '../../../../../core/server/auth/policy/code-injection';
import { tagWriteRefusal } from '../../../../../core/server/auth/policy/tag-writes';
import type { Principal } from '../../../../../core/server/auth/principal';

const owner = {
  id: 'owner',
  email: 'a@example.com',
  name: 'A',
  status: 'active',
  roles: [{ id: 'role-Owner', name: 'Owner' }],
};
const staff: Principal = { kind: 'user', method: 'session', user: owner };
const app = (...scopes: string[]): Principal => ({
  kind: 'app',
  method: 'oauth_authorization_code',
  app: { id: 'installation' },
  actingFor: owner,
  scopes,
});

const none: CodeInjection = { head: null, foot: null };
const injected: CodeInjection = { head: '<script>a()</script>', foot: null };
const has = (from: CodeInjection) => async () => from;

describe('Scopes of a tag write', function () {
  it('refuses an app that would set, change or clear code injection', async function () {
    for (const [attrs, from] of [
      [{ codeinjection_head: '<script>b()</script>' }, none],
      [{ codeinjection_foot: '<style></style>' }, none],
      [{ codeinjection_head: null }, injected],
    ] as const) {
      const refusal = await tagWriteRefusal(app('tag:edit', 'tag:add'), attrs, has(from));
      assert.equal(refusal?.code, 'APP_NOT_ALLOWED');
      assert.equal(refusal?.message, 'Apps are not allowed to change code injection');
    }
  });

  it('allows an app a write that leaves code injection as it is', async function () {
    for (const [attrs, from] of [
      [{ codeinjection_head: null, codeinjection_foot: '' }, none],
      [{ codeinjection_head: '<script>a()</script>' }, injected],
    ] as const) {
      assert.equal(await tagWriteRefusal(app('tag:edit'), attrs, has(from)), undefined);
    }
  });

  it('reads no tag for a write that sends no code injection', async function () {
    const unread = async () => assert.fail('read the stored tag');

    assert.equal(await tagWriteRefusal(app('tag:edit'), { name: 'Renamed' }, unread), undefined);
  });

  it('allows a scoped principal that holds tag:set_code_injection, by name or under tag:*', async function () {
    const inject = { codeinjection_head: '<script></script>' };

    for (const scopes of [['tag:edit', 'tag:set_code_injection'], ['tag:*']]) {
      const scoped = { ...staff, scopes } as Principal;
      assert.equal(await tagWriteRefusal(scoped, inject, has(none)), undefined);
    }
  });

  it('has nothing to refuse a principal without scopes, and reads no tag for it', async function () {
    const unread = async () => assert.fail('read the stored tag');
    const inject = { codeinjection_head: '<script></script>' };

    assert.equal(await tagWriteRefusal(staff, inject, unread), undefined);
    assert.equal(await tagWriteRefusal(undefined, inject, unread), undefined);
  });
});
