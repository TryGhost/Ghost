import assert from 'node:assert/strict';
import errors from '@tryghost/errors';

const permissions = require('../../../../../../core/server/api/endpoints/utils/permissions');
// Required, not imported, so it is the copy the permissions utils look methods up in
const { pipeline } = require('@tryghost/api-framework');

describe('The action a method’s standard check asks for', function () {
  const staff = (role: string) => ({
    user: '1',
    principal: {
      kind: 'user',
      method: 'session',
      user: {
        id: '1',
        email: 'a@example.com',
        name: 'A',
        status: 'active',
        roles: [{ id: `role-${role}`, name: role }],
      },
    },
  });

  it('is the method’s name in snake_case', function () {
    for (const [method, action] of [
      ['browse', 'browse'],
      ['exportContent', 'export_content'],
      ['deleteAllContent', 'delete_all_content'],
      ['import_content', 'import_content'],
      ['importCSV', 'import_csv'],
    ]) {
      assert.equal(permissions.actionOf(method), action);
    }
  });

  it('is checked for a method of more than one word that names no action', async function () {
    const exportContent = { docName: 'db', method: 'exportContent' };

    await permissions.handle(exportContent, { options: { context: staff('Administrator') } });
    await assert.rejects(
      permissions.handle(exportContent, { options: { context: staff('Editor') } }),
      {
        errorType: 'NoPermissionError',
        message: 'You do not have permission to export_content db',
      },
    );
  });
});

describe('standardCheckOf()', function () {
  const method = (docName: string, name: string, own: unknown = true) =>
    pipeline({ docName, [name]: { permissions: own, query: () => ({}) } }, {})[name];

  it('names the object type in the singular, and the action the method’s name gives', function () {
    for (const [docName, name, permission] of [
      ['posts', 'browse', 'post:browse'],
      ['identities', 'read', 'identity:read'],
      ['email_previews', 'sendTestEmail', 'email_preview:send_test_email'],
      ['db', 'exportContent', 'db:export_content'],
    ]) {
      assert.deepEqual(permissions.standardCheckOf(method(docName, name)), { permission });
    }
  });

  it('takes the names and the finer scope the method’s permissions give', function () {
    assert.deepEqual(
      permissions.standardCheckOf(
        method('posts', 'importCSV', { docName: 'content_imports', method: 'import_content' }),
      ),
      { permission: 'content_import:import_content' },
    );
    assert.deepEqual(
      permissions.standardCheckOf(
        method('posts', 'exportCSV', { method: 'browse', finerScope: 'post:export' }),
      ),
      { permission: 'post:browse', finerScope: 'post:export' },
    );
  });

  it('is undefined for a method that runs no standard check', function () {
    assert.equal(permissions.standardCheckOf(method('images', 'upload', false)), undefined);
    assert.equal(permissions.standardCheckOf(method('presence', 'poll', () => {})), undefined);
    assert.equal(
      permissions.standardCheckOf(() => ({})),
      undefined,
    );
  });
});
