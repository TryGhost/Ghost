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

const stored = (fields: Partial<StoredPost> = {}): StoredPost => ({
  status: 'draft',
  newsletterId: null,
  emailStatus: null,
  emailOnly: false,
  ...fields,
});
const scheduled = stored({ status: 'scheduled' });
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
      assert.deepEqual(
        finerScopesFor(write({ status: 'draft' }, stored({ status: 'published' }))),
        ['post:set_status'],
      );
    });

    it('is not needed for an edit that leaves the status as it is', function () {
      assert.deepEqual(finerScopesFor(write({}, stored())), []);
      assert.deepEqual(finerScopesFor(write({ status: 'draft' }, stored())), []);
      assert.deepEqual(
        finerScopesFor(write({ status: 'published' }, stored({ status: 'published' }), true)),
        [],
      );
    });

    it('is needed to move the date of a scheduled post', function () {
      assert.deepEqual(finerScopesFor(write({}, scheduled, true)), ['post:set_status']);
    });

    it('is not needed to send a scheduled post back with its date', function () {
      assert.deepEqual(finerScopesFor(write({ status: 'scheduled' }, scheduled)), []);
    });

    it('is not needed to date a draft', function () {
      assert.deepEqual(finerScopesFor(write({}, stored(), true)), []);
    });
  });

  describe('post:send_newsletter', function () {
    const withNewsletter = (fields: Partial<StoredPost> = {}) =>
      stored({ newsletterId: 'newsletter', ...fields });
    const both = ['post:set_status', 'post:send_newsletter'];

    it('is needed to name a newsletter or its audience', function () {
      assert.deepEqual(finerScopesFor(write({ newsletter: 'weekly' }, stored())), [
        'post:send_newsletter',
      ]);
      assert.deepEqual(finerScopesFor(write({ email_segment: 'status:free' }, stored())), [
        'post:send_newsletter',
      ]);
      assert.deepEqual(
        finerScopesFor(write({ status: 'published', newsletter: 'weekly' }, stored())),
        both,
      );
    });

    it('is needed to publish or schedule a post that has a newsletter', function () {
      for (const [status, from] of [
        ['published', withNewsletter()],
        ['scheduled', withNewsletter()],
        ['published', withNewsletter({ status: 'scheduled' })],
        ['sent', withNewsletter({ status: 'scheduled' })],
      ] as const) {
        assert.deepEqual(finerScopesFor(write({ status }, from)), both, status);
      }
    });

    it('is needed to move the date of a scheduled post that has a newsletter', function () {
      assert.deepEqual(
        finerScopesFor(write({}, withNewsletter({ status: 'scheduled' }), true)),
        both,
      );
    });

    it('is not needed to edit or unschedule a post that has a newsletter', function () {
      const from = withNewsletter({ status: 'scheduled' });

      assert.deepEqual(finerScopesFor(write({}, from)), []);
      assert.deepEqual(finerScopesFor(write({ status: 'scheduled' }, from)), []);
      assert.deepEqual(finerScopesFor(write({ status: 'draft' }, from)), ['post:set_status']);
    });

    it('is not needed to publish a post whose email has been sent', function () {
      assert.deepEqual(
        finerScopesFor(
          write({ status: 'published' }, withNewsletter({ emailStatus: 'submitted' })),
        ),
        ['post:set_status'],
      );
    });

    it('is needed to publish a post whose email is waiting or failed, as it goes out then', function () {
      for (const emailStatus of ['pending', 'submitting', 'failed']) {
        assert.deepEqual(
          finerScopesFor(write({ status: 'published' }, withNewsletter({ emailStatus }))),
          both,
          emailStatus,
        );
      }
    });

    it('is not needed to edit a published post that has a newsletter', function () {
      assert.deepEqual(
        finerScopesFor(
          write(
            { status: 'published' },
            withNewsletter({ status: 'published', emailStatus: 'failed' }),
          ),
        ),
        [],
      );
    });

    it('is needed to change whether a post goes out by email only', function () {
      assert.deepEqual(finerScopesFor(write({ email_only: true })), ['post:send_newsletter']);
      assert.deepEqual(finerScopesFor(write({ email_only: false })), []);
      assert.deepEqual(finerScopesFor(write({ email_only: true }, stored())), [
        'post:send_newsletter',
      ]);
      assert.deepEqual(finerScopesFor(write({ email_only: false }, stored({ emailOnly: true }))), [
        'post:send_newsletter',
      ]);
      assert.deepEqual(finerScopesFor(write({ email_only: false }, stored())), []);
    });

    it('comes with post:set_status when the post is scheduled, as its date then decides where it goes', function () {
      const emailOnly = { ...scheduled, emailOnly: true };

      assert.deepEqual(finerScopesFor(write({ email_only: true }, scheduled)), [
        'post:set_status',
        'post:send_newsletter',
      ]);
      assert.deepEqual(finerScopesFor(write({ email_only: false }, emailOnly)), [
        'post:set_status',
        'post:send_newsletter',
      ]);
      assert.deepEqual(finerScopesFor(write({ email_only: true }, emailOnly)), []);
    });

    it('is not needed for an empty newsletter or audience option, which Ghost reads as none', function () {
      assert.deepEqual(finerScopesFor(write({ newsletter: '', email_segment: '' })), []);
      assert.deepEqual(finerScopesFor(write({ newsletter: '', email_segment: '' }, stored())), []);
    });
  });

  describe('postWriteRefusal', function () {
    const publish = async () => write({ status: 'published' }, stored());

    it('refuses an app that lacks a finer scope the write needs, naming it', async function () {
      const refusal = await postWriteRefusal(app('post:edit'), publish);

      assert.equal(refusal?.code, 'APP_SCOPE_REQUIRED');
      assert.equal(refusal?.message, 'This app was not approved for the post:set_status scope');
    });

    it('names the first finer scope an app lacks', async function () {
      const refusal = await postWriteRefusal(app('post:edit', 'post:set_status'), async () =>
        write({ status: 'published', newsletter: 'weekly' }, stored()),
      );

      assert.equal(
        refusal?.message,
        'This app was not approved for the post:send_newsletter scope',
      );
    });

    it('allows an app that holds the finer scope, by name or under post:*', async function () {
      assert.equal(await postWriteRefusal(app('post:edit', 'post:set_status'), publish), undefined);
      assert.equal(await postWriteRefusal(app('post:*'), publish), undefined);
    });

    it('allows an app a write that needs no finer scope', async function () {
      assert.equal(
        await postWriteRefusal(app('post:edit'), async () => write({}, stored())),
        undefined,
      );
      assert.equal(await postWriteRefusal(app('post:add'), async () => write({})), undefined);
    });

    it('allows a principal with no scopes to limit it, without describing the write', async function () {
      const undescribed = async () => assert.fail('described the write');

      assert.equal(await postWriteRefusal(staff, undescribed), undefined);
      assert.equal(await postWriteRefusal(undefined, undescribed), undefined);
      assert.equal(await postWriteRefusal(null, undescribed), undefined);
    });

    it('gives a scoped principal that is no app the generic refusal', async function () {
      const scoped = { ...staff, scopes: ['post:edit'] } as Principal;

      const refusal = await postWriteRefusal(scoped, publish);

      assert.equal(refusal?.errorType, 'NoPermissionError');
      assert.equal(refusal?.code, null);
    });
  });
});
