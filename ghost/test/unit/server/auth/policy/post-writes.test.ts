import assert from 'node:assert/strict';
import {
  finerScopesFor,
  postWriteRefusal,
  type PostWrite,
  type StoredPost,
} from '../../../../../core/server/auth/policy/post-writes';
import type { Principal } from '../../../../../core/server/auth/principal';

const owner = {
  id: '1',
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

const stored = (status = 'draft'): StoredPost => ({ status });
const write = (
  attrs: PostWrite['attrs'],
  from?: StoredPost,
  changesPublishedAt = false,
): PostWrite => ({ attrs, stored: from, changesPublishedAt });

describe('Scopes of a post write', function () {
  describe('post:set_status', function () {
    it('is needed for a new post that is anything but a draft', function () {
      assert.deepEqual(finerScopesFor(write({})), []);
      assert.deepEqual(finerScopesFor(write({ status: 'draft' })), []);
      for (const status of ['published', 'scheduled', 'sent']) {
        assert.deepEqual(finerScopesFor(write({ status })), ['post:set_status'], status);
      }
    });

    it('is needed for an edit that changes the status', function () {
      assert.deepEqual(finerScopesFor(write({ status: 'published' }, stored())), [
        'post:set_status',
      ]);
      assert.deepEqual(finerScopesFor(write({ status: 'draft' }, stored('published'))), [
        'post:set_status',
      ]);
    });

    it('is not needed for an edit that leaves the status as it is', function () {
      assert.deepEqual(finerScopesFor(write({}, stored())), []);
      assert.deepEqual(finerScopesFor(write({ status: 'draft' }, stored())), []);
      assert.deepEqual(
        finerScopesFor(write({ status: 'published' }, stored('published'), true)),
        [],
      );
    });

    it('is needed to move the date of a scheduled post', function () {
      assert.deepEqual(finerScopesFor(write({}, stored('scheduled'), true)), ['post:set_status']);
    });

    it('is not needed to send a scheduled post back with its date', function () {
      assert.deepEqual(finerScopesFor(write({ status: 'scheduled' }, stored('scheduled'))), []);
    });

    it('is not needed to date a draft', function () {
      assert.deepEqual(finerScopesFor(write({}, stored(), true)), []);
    });
  });

  describe('postWriteRefusal', function () {
    const publish = () => write({ status: 'published' }, stored());

    it('refuses an app that lacks a finer scope the write needs, naming it', function () {
      const refusal = postWriteRefusal(app('post:edit'), publish);

      assert.equal(refusal?.code, 'APP_SCOPE_REQUIRED');
      assert.equal(refusal?.message, 'This app was not approved for the post:set_status scope');
    });

    it('allows an app that holds the finer scope, by name or under post:*', function () {
      assert.equal(postWriteRefusal(app('post:edit', 'post:set_status'), publish), undefined);
      assert.equal(postWriteRefusal(app('post:*'), publish), undefined);
    });

    it('allows an app a write that needs no finer scope', function () {
      assert.equal(
        postWriteRefusal(app('post:edit'), () => write({}, stored())),
        undefined,
      );
    });

    it('allows a principal with no scopes to limit it, without describing the write', function () {
      const undescribed = () => assert.fail('described the write');

      assert.equal(postWriteRefusal(staff, undescribed), undefined);
      assert.equal(postWriteRefusal(undefined, undescribed), undefined);
      assert.equal(postWriteRefusal(null, undescribed), undefined);
    });

    it('gives a scoped principal that is no app the generic refusal', function () {
      const refusal = postWriteRefusal({ ...staff, scopes: ['post:edit'] } as Principal, publish);

      assert.equal(refusal?.errorType, 'NoPermissionError');
      assert.equal(refusal?.code, null);
    });
  });
});
