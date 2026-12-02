import assert from 'node:assert/strict';
import {
  AdminUser,
  PublicUser,
  responseSchema,
  userSchema,
} from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas';
import { stripToSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/strip-to-schema';
import schema from '../../../../../../../../../core/server/data/schema/schema';

const content = { api: 'content' } as const;
const admin = { api: 'admin' } as const;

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
  describe('userSchema', function () {
    it('gives the Content API the public user and the Admin API the admin user', function () {
      assert.equal(userSchema(content), PublicUser);
      assert.equal(userSchema(admin), AdminUser);
    });

    it('declares every public user field on the admin user', function () {
      const adminFields = Object.keys(AdminUser.shape);

      assert.deepEqual(
        Object.keys(PublicUser.shape).filter((field) => !adminFields.includes(field)),
        [],
      );
    });

    it('declares only columns of the users table and keys the serialisers add', function () {
      const columns = new Set(Object.keys(schema.users));
      const serialisedKeys = new Set(['url', 'count', 'roles', 'permissions']);

      assert.deepEqual(
        Object.keys(AdminUser.shape).filter(
          (field) => !columns.has(field) && !serialisedKeys.has(field),
        ),
        [],
      );
    });

    it('declares no password, visibility or locale', function () {
      for (const field of ['password', 'visibility', 'locale']) {
        assert.equal(Object.hasOwn(AdminUser.shape, field), false, field);
      }
    });
  });

  describe('responseSchema', function () {
    it('keeps the user fields each reader receives under every key that holds users', function () {
      for (const [reader, kept] of [
        [content, ['id', 'name']],
        [admin, ['id', 'name', 'email']],
      ] as const) {
        const response = {
          users: [user()],
          authors: [user()],
          posts: [{ title: 'A post', authors: [user()], primary_author: user() }],
          pages: [{ title: 'A page', authors: [user()], primary_author: null }],
          previews: [{ authors: [user()] }],
          email_posts: [{ post_revisions: [{ id: 'revision-1', author: user() }] }],
          meta: { pagination: { page: 1 } },
        };

        stripToSchema(response, responseSchema(reader));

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

    it('keeps a root key that holds no users or posts as it is', function () {
      const response = {
        events: [{ data: { userAttribution: user() } }],
        db: [{ users: [user()] }],
      };

      stripToSchema(response, responseSchema(admin));

      assert.deepEqual(response, {
        events: [{ data: { userAttribution: user() } }],
        db: [{ users: [user()] }],
      });
    });
  });
});
