import assert from 'node:assert/strict';
import {
  bulkPostEditRefusal,
  postWriteLimits,
  scopesForBulkPostEdit,
  scopesForPostWrite,
  type TagUse,
  type NamedAuthor,
  type PostState,
  type PostWrite,
} from '../../../../../core/server/auth/policy/post-writes';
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

// A draft as Ghost creates it, which is also what a new post starts from
const stored = (fields: Partial<PostState> = {}): PostState => ({
  status: 'draft',
  newsletterId: null,
  emailStatus: null,
  emailOnly: false,
  visibility: 'public',
  tierIds: [],
  authorIds: ['owner'],
  codeInjection: { head: null, foot: null },
  mobiledoc: null,
  ...fields,
});
const scheduled = stored({ status: 'scheduled' });

/** The finer scopes a write of `attrs` needs, from a draft unless `from` says otherwise */
const needed = (
  attrs: PostWrite['attrs'],
  from: PostState = stored(),
  authors?: readonly NamedAuthor[],
  tags?: readonly TagUse[],
) => scopesForPostWrite({ attrs, from, authors, tags, changesPublishedAt: false });

/** The scopes a write of `attrs` needs that stores a `published_at` other than `from`'s */
const redating = (attrs: PostWrite['attrs'], from: PostState) =>
  scopesForPostWrite({ attrs, from, changesPublishedAt: true });

describe('Scopes of a post write', function () {
  describe('post:set_status', function () {
    it('is needed for a new post that is anything but a draft', function () {
      assert.deepEqual(needed({}), []);
      assert.deepEqual(needed({ status: 'draft' }), []);
      for (const status of ['published', 'scheduled', 'sent']) {
        assert.deepEqual(needed({ status }), ['post:set_status'], status);
      }
    });

    it('is needed for an edit that changes the status', function () {
      assert.deepEqual(needed({ status: 'published' }, stored()), ['post:set_status']);
      assert.deepEqual(needed({ status: 'draft' }, stored({ status: 'published' })), [
        'post:set_status',
      ]);
    });

    it('is not needed for an edit that leaves the status as it is', function () {
      assert.deepEqual(needed({}, stored()), []);
      assert.deepEqual(needed({ status: 'draft' }, stored()), []);
      assert.deepEqual(redating({ status: 'published' }, stored({ status: 'published' })), []);
    });

    it('is needed to move the date of a scheduled post', function () {
      assert.deepEqual(redating({}, scheduled), ['post:set_status']);
    });

    it('is not needed to send a scheduled post back with its date', function () {
      assert.deepEqual(needed({ status: 'scheduled' }, scheduled), []);
    });

    it('is not needed to date a draft', function () {
      assert.deepEqual(redating({}, stored()), []);
    });
  });

  describe('post:send_newsletter', function () {
    const withNewsletter = (fields: Partial<PostState> = {}) =>
      stored({ newsletterId: 'newsletter', ...fields });
    const both = ['post:set_status', 'post:send_newsletter'];

    it('is needed to name a newsletter or its audience', function () {
      assert.deepEqual(needed({ newsletter: 'weekly' }, stored()), ['post:send_newsletter']);
      assert.deepEqual(needed({ email_segment: 'status:free' }, stored()), [
        'post:send_newsletter',
      ]);
      assert.deepEqual(needed({ status: 'published', newsletter: 'weekly' }, stored()), both);
    });

    it('is needed to publish or schedule a post that has a newsletter', function () {
      for (const [status, from] of [
        ['published', withNewsletter()],
        ['scheduled', withNewsletter()],
        ['published', withNewsletter({ status: 'scheduled' })],
        ['sent', withNewsletter({ status: 'scheduled' })],
      ] as const) {
        assert.deepEqual(needed({ status }, from), both, status);
      }
    });

    it('is needed to move the date of a scheduled post that has a newsletter', function () {
      assert.deepEqual(redating({}, withNewsletter({ status: 'scheduled' })), both);
    });

    it('is not needed to edit or unschedule a post that has a newsletter', function () {
      const from = withNewsletter({ status: 'scheduled' });

      assert.deepEqual(needed({}, from), []);
      assert.deepEqual(needed({ status: 'scheduled' }, from), []);
      assert.deepEqual(needed({ status: 'draft' }, from), ['post:set_status']);
    });

    it('is not needed to publish a post whose email has been sent', function () {
      assert.deepEqual(
        needed({ status: 'published' }, withNewsletter({ emailStatus: 'submitted' })),
        ['post:set_status'],
      );
    });

    it('is needed to publish a post whose email is waiting or failed, as it goes out then', function () {
      for (const emailStatus of ['pending', 'submitting', 'failed']) {
        assert.deepEqual(
          needed({ status: 'published' }, withNewsletter({ emailStatus })),
          both,
          emailStatus,
        );
      }
    });

    it('is not needed to edit a published post that has a newsletter', function () {
      assert.deepEqual(
        needed(
          { status: 'published' },
          withNewsletter({ status: 'published', emailStatus: 'failed' }),
        ),
        [],
      );
    });

    it('is needed to change whether a post goes out by email only', function () {
      assert.deepEqual(needed({ email_only: true }), ['post:send_newsletter']);
      assert.deepEqual(needed({ email_only: false }), []);
      assert.deepEqual(needed({ email_only: true }, stored()), ['post:send_newsletter']);
      assert.deepEqual(needed({ email_only: false }, stored({ emailOnly: true })), [
        'post:send_newsletter',
      ]);
      assert.deepEqual(needed({ email_only: false }, stored()), []);
    });

    it('comes with post:set_status when the post is scheduled, as its date then decides where it goes', function () {
      const emailOnly = { ...scheduled, emailOnly: true };

      assert.deepEqual(needed({ email_only: true }, scheduled), [
        'post:set_status',
        'post:send_newsletter',
      ]);
      assert.deepEqual(needed({ email_only: false }, emailOnly), [
        'post:set_status',
        'post:send_newsletter',
      ]);
      assert.deepEqual(needed({ email_only: true }, emailOnly), []);
    });

    it('is not needed for an empty newsletter or audience option, which Ghost reads as none', function () {
      assert.deepEqual(needed({ newsletter: '', email_segment: '' }), []);
    });
  });

  describe('post:set_access', function () {
    const tiers = (...ids: string[]) => ids.map((id) => ({ id }));
    const forTiers = stored({ visibility: 'tiers', tierIds: ['gold', 'silver'] });

    it('is needed to change the visibility', function () {
      assert.deepEqual(needed({ visibility: 'paid' }), ['post:set_access']);
      assert.deepEqual(needed({ visibility: 'public' }, stored({ visibility: 'members' })), [
        'post:set_access',
      ]);
      assert.deepEqual(needed({ visibility: 'tiers', tiers: tiers('gold') }), ['post:set_access']);
    });

    it('is not needed to send the visibility back as it is', function () {
      assert.deepEqual(needed({ visibility: 'public' }), []);
      assert.deepEqual(needed({ visibility: 'paid' }, stored({ visibility: 'paid' })), []);
    });

    it('is needed to change the tiers of a post only some tiers can read', function () {
      for (const sent of [tiers('gold'), tiers('gold', 'bronze'), tiers(), [{ slug: 'gold' }]]) {
        assert.deepEqual(needed({ tiers: sent }, forTiers), ['post:set_access']);
      }
    });

    it('is not needed to send such a post its tiers back, in any order', function () {
      assert.deepEqual(needed({ tiers: tiers('silver', 'gold') }, forTiers), []);
      assert.deepEqual(
        needed({ visibility: 'tiers', tiers: tiers('gold', 'silver') }, forTiers),
        [],
      );
      assert.deepEqual(needed({}, forTiers), []);
    });

    it('is not needed for the tiers of a post whose visibility is not tiers', function () {
      assert.deepEqual(needed({ tiers: tiers('gold', 'silver', 'bronze') }), []);
      assert.deepEqual(needed({ visibility: 'public', tiers: tiers('gold') }), []);
    });
  });

  describe('post:set_authors', function () {
    const users = (...ids: string[]): NamedAuthor[] => ids.map((id) => ({ id, by: 'id' }));

    it('is not needed when the request names no authors', function () {
      assert.deepEqual(needed({}), []);
    });

    it('is not needed to name the authors the post has, in their order', function () {
      assert.deepEqual(needed({}, stored(), users('owner')), []);
      assert.deepEqual(
        needed({}, stored({ authorIds: ['owner', 'editor'] }), users('owner', 'editor')),
        [],
      );
    });

    it('is needed to add, remove or reorder authors', function () {
      const from = stored({ authorIds: ['owner', 'editor'] });

      for (const sent of [
        users('owner'),
        users('editor', 'owner'),
        users('owner', 'editor', 'x'),
      ]) {
        assert.deepEqual(needed({}, from, sent), ['post:set_authors']);
      }
      assert.deepEqual(needed({}, from, []), ['post:set_authors']);
    });

    it('is needed to name anyone on a new post when no staff user is acting', function () {
      assert.deepEqual(needed({}, stored({ authorIds: [] }), users('owner')), ['post:set_authors']);
      assert.deepEqual(needed({}, stored({ authorIds: [] })), []);
    });

    it('is needed to name an author who is no staff user', function () {
      assert.deepEqual(needed({}, stored(), [{ id: null, by: 'slug' }]), ['post:set_authors']);
    });
  });

  describe('tag:add and tag:edit', function () {
    const tagged = (...tags: TagUse[]) => needed({}, stored(), undefined, tags);

    it('are not needed to attach tags that exist', function () {
      assert.deepEqual(tagged(), []);
      assert.deepEqual(tagged('attached', 'attached'), []);
      assert.deepEqual(needed({}), []);
    });

    it('are needed for a tag the write would create, or change', function () {
      assert.deepEqual(tagged('attached', 'created'), ['tag:add']);
      assert.deepEqual(tagged('edited'), ['tag:edit']);
      assert.deepEqual(tagged('edited', 'created', 'created'), ['tag:add', 'tag:edit']);
    });
  });

  describe('post:set_code_injection', function () {
    const injected = stored({ codeInjection: { head: '<script>a()</script>', foot: null } });

    it('is needed to set, change or clear code injection', function () {
      for (const [attrs, from] of [
        [{ codeinjection_head: '<script>b()</script>' }, stored()],
        [{ codeinjection_foot: '<style></style>' }, stored()],
        [{ codeinjection_head: '<script>b()</script>' }, injected],
        [{ codeinjection_head: null }, injected],
        [{ codeinjection_head: '' }, injected],
      ] as const) {
        assert.deepEqual(needed(attrs, from), ['post:set_code_injection'], JSON.stringify(attrs));
      }
    });

    it('is not needed to send code injection back as it is', function () {
      assert.deepEqual(needed({ codeinjection_head: null, codeinjection_foot: null }), []);
      assert.deepEqual(needed({ codeinjection_head: '', codeinjection_foot: '' }), []);
      assert.deepEqual(
        needed({ codeinjection_head: '<script>a()</script>', codeinjection_foot: null }, injected),
        [],
      );
      assert.deepEqual(needed({}, injected), []);
    });
  });

  describe('postWriteLimits', function () {
    const write =
      (attrs: PostWrite['attrs'], authors?: readonly NamedAuthor[], from: PostState = stored()) =>
      async () => ({ attrs, from, authors, changesPublishedAt: false });
    const publish = write({ status: 'published' });
    const allowed = { excludedAttrs: [] };

    it('refuses an app that lacks a finer scope the write needs, naming it', async function () {
      const { refusal } = await postWriteLimits(app('post:edit'), publish);

      assert.equal((refusal as { code?: string }).code, 'APP_SCOPE_REQUIRED');
      assert.equal(refusal?.message, 'This app was not approved for the post:set_status scope');
    });

    it('names the first finer scope an app lacks', async function () {
      const { refusal } = await postWriteLimits(
        app('post:edit', 'post:set_status'),
        write({ status: 'published', newsletter: 'weekly', visibility: 'paid' }),
      );

      assert.equal(
        refusal?.message,
        'This app was not approved for the post:send_newsletter scope',
      );
    });

    it('allows an app that holds the finer scope, by name or under post:*', async function () {
      assert.deepEqual(
        await postWriteLimits(app('post:edit', 'post:set_status'), publish),
        allowed,
      );
      assert.deepEqual(await postWriteLimits(app('post:*'), publish), allowed);
    });

    it('allows an app a write that needs no finer scope', async function () {
      assert.deepEqual(await postWriteLimits(app('post:edit'), write({})), allowed);
    });

    it('has no limits for a principal with no scopes, without reading the post', async function () {
      const unread = async () => assert.fail('read the stored post');

      assert.deepEqual(await postWriteLimits(staff, unread), allowed);
      assert.deepEqual(await postWriteLimits(undefined, unread), allowed);
      assert.deepEqual(await postWriteLimits(null, unread), allowed);
    });

    it('gives a scoped principal that is no app the generic refusal', async function () {
      const scoped = { ...staff, scopes: ['post:edit'] } as Principal;

      const { refusal } = await postWriteLimits(scoped, publish);

      assert.equal((refusal as { errorType?: string }).errorType, 'NoPermissionError');
      assert.equal((refusal as { code?: string }).code, null);
    });

    it('leaves out the tiers of a post whose visibility is not tiers, without post:set_access', async function () {
      const idle = write({ tiers: [{ id: 'gold' }] });

      assert.deepEqual(await postWriteLimits(app('post:edit'), idle), { excludedAttrs: ['tiers'] });
      assert.deepEqual(await postWriteLimits(app('post:edit', 'post:set_access'), idle), allowed);
    });

    it('keeps the tiers of a post only some tiers can read', async function () {
      const from = stored({ visibility: 'tiers', tierIds: ['gold'] });

      assert.deepEqual(
        await postWriteLimits(
          app('post:edit'),
          write({ tiers: [{ id: 'gold' }] }, undefined, from),
        ),
        allowed,
      );
    });

    describe('inputs no scope stands for', function () {
      const refusalOf = async (principal: Principal, attrs: PostWrite['attrs'], from = stored()) =>
        (await postWriteLimits(principal, write(attrs, undefined, from))).refusal as
          | { code?: string; message: string }
          | undefined;

      it('are refused an app whatever its scopes, as APP_NOT_ALLOWED', async function () {
        for (const [attrs, message] of [
          [{ source: 'html' }, 'Apps are not allowed to use the source parameter'],
          [{ force_rerender: 'true' }, 'Apps are not allowed to use the force_rerender parameter'],
          [
            { convert_to_lexical: 'true' },
            'Apps are not allowed to use the convert_to_lexical parameter',
          ],
          [{ mobiledoc: '{"cards":[]}' }, 'Apps are not allowed to change a mobiledoc body'],
        ] as const) {
          const refusal = await refusalOf(app('post:*', 'tag:*'), attrs);
          assert.deepEqual([refusal?.code, refusal?.message], ['APP_NOT_ALLOWED', message]);
        }
      });

      it('leave a mobiledoc body that is sent back as it is, or as null', async function () {
        const from = stored({ mobiledoc: '{"cards":[]}' });

        assert.equal(
          await refusalOf(app('post:edit'), { mobiledoc: '{"cards":[]}' }, from),
          undefined,
        );
        assert.equal(await refusalOf(app('post:edit'), { mobiledoc: null }, from), undefined);
      });

      it('are refused any other scoped principal with the generic refusal', async function () {
        const scoped = { ...staff, scopes: ['post:*'] } as Principal;

        const refusal = await refusalOf(scoped, { source: 'html' });

        assert.equal(refusal?.code, null);
        assert.equal(refusal?.message, 'You do not have permission to perform this action');
      });

      it('are no matter for a principal without scopes', async function () {
        assert.equal(await refusalOf(staff, { source: 'html' }), undefined);
      });
    });

    it('refuses an app code injection as an input no app may send, as no app scope names it', async function () {
      const { refusal } = await postWriteLimits(
        app('post:edit', 'post:set_status'),
        write({ codeinjection_head: '<script></script>' }),
      );

      assert.equal((refusal as { code?: string }).code, 'APP_NOT_ALLOWED');
      assert.equal(refusal?.message, 'Apps are not allowed to change code injection');
    });

    describe('authors', function () {
      const all = app('post:edit', 'post:set_authors');
      const invalid = async (principal: Principal, author: NamedAuthor) => {
        const { refusal } = await postWriteLimits(principal, write({}, [author]));
        return [(refusal as { errorType?: string } | undefined)?.errorType, refusal?.message];
      };

      it('are refused when one is named by email or by nothing, whoever it matches', async function () {
        for (const author of [
          { id: null, by: null },
          { id: null, by: 'email' },
          { id: 'owner', by: 'email' },
        ] as const) {
          for (const principal of [all, app('post:edit')]) {
            assert.deepEqual(await invalid(principal, author), [
              'ValidationError',
              'Name each author by `id` or `slug`.',
            ]);
          }
        }
      });

      it('are refused when one is no staff user', async function () {
        assert.deepEqual(await invalid(all, { id: null, by: 'id' }), [
          'ValidationError',
          'No staff user has the `id` or `slug` an author is named by.',
        ]);
      });

      it('are refused for the scope first, when the principal lacks post:set_authors', async function () {
        const [, message] = await invalid(app('post:edit'), { id: null, by: 'id' });

        assert.equal(message, 'This app was not approved for the post:set_authors scope');
      });

      it('can be named by email by a principal that reads staff emails', async function () {
        const reader = {
          ...staff,
          scopes: ['post:edit', 'post:set_authors', 'user:read_private'],
        } as Principal;

        assert.deepEqual(await invalid(reader, { id: 'editor', by: 'email' }), [
          undefined,
          undefined,
        ]);
        assert.deepEqual(await invalid(reader, { id: null, by: 'email' }), [
          'ValidationError',
          'No staff user has the `id` or `slug` an author is named by.',
        ]);
      });
    });
  });
  describe('a bulk edit', function () {
    it('needs post:set_status to unpublish, and post:send_newsletter too to unschedule', function () {
      assert.deepEqual(scopesForBulkPostEdit({ action: 'unpublish' }), ['post:set_status']);
      assert.deepEqual(scopesForBulkPostEdit({ action: 'unschedule' }), [
        'post:set_status',
        'post:send_newsletter',
      ]);
    });

    it('needs post:set_access to change who can read the posts', function () {
      assert.deepEqual(scopesForBulkPostEdit({ action: 'access' }), ['post:set_access']);
    });

    it('needs tag:add to add a tag that doesn’t exist', function () {
      assert.deepEqual(scopesForBulkPostEdit({ action: 'addTag', tags: ['attached'] }), []);
      assert.deepEqual(scopesForBulkPostEdit({ action: 'addTag' }), []);
      assert.deepEqual(scopesForBulkPostEdit({ action: 'addTag', tags: ['attached', 'created'] }), [
        'tag:add',
      ]);
    });

    it('needs tag:set_code_injection to create a tag with code injection', function () {
      assert.deepEqual(
        scopesForBulkPostEdit({ action: 'addTag', tags: ['created'], tagCodeInjection: true }),
        ['tag:add', 'tag:set_code_injection'],
      );
    });

    it('needs tag:set_code_injection for code injection on a tag named without an id', function () {
      assert.deepEqual(
        scopesForBulkPostEdit({ action: 'addTag', tags: ['attached'], tagCodeInjection: true }),
        ['tag:set_code_injection'],
      );
    });

    it('needs nothing more to feature or unfeature', function () {
      assert.deepEqual(scopesForBulkPostEdit({ action: 'feature' }), []);
      assert.deepEqual(scopesForBulkPostEdit({ action: 'unfeature' }), []);
    });

    it('is refused an app for an action the rules don’t know, and no one without scopes', async function () {
      const unknown = async () => ({ action: 'archive' });

      assert.equal(scopesForBulkPostEdit({ action: 'archive' }), undefined);
      assert.equal(scopesForBulkPostEdit({ action: undefined }), undefined);
      const refusal = await bulkPostEditRefusal(app('post:edit', 'post:set_status'), unknown);
      assert.equal(refusal?.statusCode, 403);
      assert.equal(refusal?.code, 'APP_NOT_ALLOWED');
      assert.equal(refusal?.message, 'Apps are not allowed to take this bulk action');
      assert.equal(await bulkPostEditRefusal(staff, unknown), undefined);
    });

    it('is refused an app that lacks the scope, and no one without scopes', async function () {
      const unpublish = async () => ({ action: 'unpublish' });

      const refusal = await bulkPostEditRefusal(app('post:edit'), unpublish);
      assert.equal(refusal?.message, 'This app was not approved for the post:set_status scope');
      assert.equal(
        await bulkPostEditRefusal(app('post:edit', 'post:set_status'), unpublish),
        undefined,
      );
      assert.equal(
        await bulkPostEditRefusal(staff, async () => assert.fail('described the edit')),
        undefined,
      );
    });
  });
});
