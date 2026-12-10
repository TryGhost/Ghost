import assert from 'node:assert/strict';
import errors from '@tryghost/errors';

import { adminApiRoutes } from '../../../../../utils/admin-api-routes';

const permissions = require('../../../../../../core/server/api/endpoints/utils/permissions');

/**
 * Admin API methods whose permission check is their own or none, which refuse apps, by their
 * controller's `docName`. A new one fails the test below until it is added here
 * or, only if it is safe for any app whatever its scopes, to the allowlist in
 * `api/endpoints/utils/permissions.js`.
 */
const REFUSED_FOR_APPS = [
  'authentication.acceptInvitation',
  'authentication.isInvitation',
  'authentication.isSetup',
  'authentication.resetPassword',
  'authentication.setup',
  'authentication.updateSetup',
  'config.read',
  'featurebase.token',
  'files.upload',
  'gift_links.browse',
  'gift_links.create',
  'gift_links.ensure',
  'gift_links.removeAll',
  'images.upload',
  'media.upload',
  'media.uploadThumbnail',
  'members_metafields.browse',
  'members_metafields.read',
  'oembed.read',
  'presence.leave',
  'presence.poll',
  'schedules.publish',
  // All but session.delete are mounted without authentication, so no app reaches them
  'session.add',
  'session.delete',
  'session.sendVerification',
  'session.verify',
  'slack.sendTest',
  'users.readStaffToken',
  'users.regenerateStaffToken',
  'users.transferOwnership',
];

describe('API permissions for apps', function () {
  const app = { kind: 'app' };
  // A route whose controller method checks no standard permission has no permission key
  const unchecked = () =>
    [
      ...new Set(
        adminApiRoutes()
          .filter(({ mounts, permissionKey }) => mounts && !permissionKey)
          .map(({ mounts }) => mounts),
      ),
    ].sort();

  it('knows every Admin API method that checks no standard permission', function () {
    const allowlisted = [
      ...permissions.APP_UNCHECKED_ALLOWLIST,
      ...[...permissions.APP_SLOT_UNCHECKED_ALLOWLIST.values()].flatMap((methods) => [
        ...(methods as Set<string>),
      ]),
    ];

    assert.deepEqual(unchecked(), [...REFUSED_FOR_APPS, ...allowlisted].sort());
  });

  it('refuses an app on each', async function () {
    for (const name of REFUSED_FOR_APPS) {
      const [docName, method] = name.split('.');
      await assert.rejects(
        permissions.handleUnchecked(
          { docName, method },
          { options: { context: { principal: app } } },
        ),
        errors.NoPermissionError,
        name,
      );
    }
  });

  it('allows an app on a method on the allowlist', async function () {
    const call = () =>
      permissions.handleUnchecked(
        { docName: 'posts', method: 'browse' },
        { options: { context: { principal: app } } },
      );
    await assert.rejects(call(), errors.NoPermissionError);

    permissions.APP_UNCHECKED_ALLOWLIST.add('posts.browse');
    try {
      await call();
    } finally {
      permissions.APP_UNCHECKED_ALLOWLIST.delete('posts.browse');
    }
  });

  it("allows only the app filling a slot on that slot's methods", async function () {
    const call = (slot: string | null) =>
      permissions.handleUnchecked(
        { docName: 'marketplace_installations', method: 'browse' },
        { options: { context: { principal: { kind: 'app', app: { id: 'installation', slot } } } } },
      );
    await call('marketplace');
    await assert.rejects(call(null), errors.NoPermissionError);
  });

  it('leaves every other principal to the method', async function () {
    for (const principal of [{ kind: 'user' }, { kind: 'integration' }, null, undefined]) {
      await permissions.handleUnchecked(
        { docName: 'authentication', method: 'updateSetup' },
        { options: { context: { principal } } },
      );
    }
    await permissions.handleUnchecked(
      { docName: 'authentication', method: 'updateSetup' },
      { options: {} },
    );
  });
});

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

describe('permissionKey()', function () {
  it('names the object type in the singular, and the action the method’s name gives', function () {
    for (const [docName, method, key] of [
      ['posts', 'browse', 'post:browse'],
      ['identities', 'read', 'identity:read'],
      ['email_previews', 'sendTestEmail', 'email_preview:send_test_email'],
      ['db', 'exportContent', 'db:export_content'],
    ]) {
      assert.equal(permissions.permissionKey({ docName, method }), key);
    }
  });
});
