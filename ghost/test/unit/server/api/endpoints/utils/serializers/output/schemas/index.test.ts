import assert from 'node:assert/strict';
import { responseSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas';
import { stripToSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/strip-to-schema';

const content = { api: 'content', kind: 'integration', scopes: 'unlimited' } as const;
const admin = { api: 'admin', kind: 'user', scopes: 'unlimited' } as const;

const user = () => ({
  id: 'user-1',
  name: 'Joe',
  email: 'joe@example.com',
  visibility: 'public',
  locale: null,
  password: 'hash',
  a_new_column: 'value',
});

describe('Unit: endpoints/utils/serializers/output/schemas', function () {
  describe('responseSchema', function () {
    it('keeps the user fields each reader receives under every key that holds users', function () {
      for (const [reader, kept] of [
        [content, ['id', 'name']],
        [admin, ['id', 'name', 'email']],
      ] as const) {
        const response = stripToSchema(
          {
            users: [user()],
            authors: [user()],
            posts: [{ title: 'A post', authors: [user()], primary_author: user() }],
            pages: [{ title: 'A page', authors: [user()], primary_author: null }],
            previews: [{ authors: [user()] }],
            email_posts: [{ post_revisions: [{ id: 'revision-1', author: user() }] }],
            meta: { pagination: { page: 1 } },
          },
          responseSchema(reader),
          (path) => assert.fail(path),
        );

        const users = [
          ...response.users,
          ...response.authors,
          ...response.posts[0].authors,
          response.posts[0].primary_author,
          ...response.pages[0].authors,
          ...response.previews[0].authors,
          response.email_posts[0].post_revisions[0].author,
        ];
        for (const stripped of users) {
          assert.deepEqual(Object.keys(stripped), kept);
        }
        assert.equal(response.pages[0].primary_author, null);
        assert.equal(response.posts[0].title, 'A post');
        assert.deepEqual(response.meta, { pagination: { page: 1 } });
      }
    });
  });
});
