import assert from 'node:assert/strict';
import { z } from 'zod';
import { readerOf } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/reader';
import { responseSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas';
import { stripToSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/strip-to-schema';

const content = { api: 'content', scopes: 'unlimited' } as const;
const admin = { api: 'admin', scopes: 'unlimited' } as const;
const app = readerOf('admin', {
  kind: 'app',
  method: 'oauth_client_credentials',
  app: { id: 'installation' },
  actingFor: null,
  scopes: ['user:browse'],
});

/** A staff user holding scopes, as staff will once they sign in through OAuth: not an app. */
const scopedStaff = (scopes: string[]) =>
  readerOf('admin', {
    kind: 'user',
    method: 'bearer_token',
    user: {
      id: 'staff-1',
      email: 'staff@example.com',
      name: 'Staff',
      status: 'active',
      roles: [{ id: 'role-1', name: 'Administrator' }],
    },
    scopes,
  });
const scopedReader = scopedStaff(['tag:browse', 'product:browse']);
const readsPrivate = scopedStaff(['user:browse', 'user:read_private']);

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
        [app, ['id', 'name']],
        [scopedReader, ['id', 'name']],
        [readsPrivate, ['id', 'name', 'email']],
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

  it('removes a field a record is missing for a reader with a scope list, and reports it for one with unlimited scopes', function () {
    const tags = () => ({ tags: [{ id: 'tag-1', name: 'News', a_new_column: 'value' }] });
    const reported: string[] = [];

    const forAdmin = stripToSchema(tags(), responseSchema(admin), (path) => reported.push(path));
    const forScoped = stripToSchema(tags(), responseSchema(scopedReader), (path) =>
      assert.fail(path),
    );

    assert.deepEqual(reported, ['tags[].a_new_column']);
    assert.equal(forAdmin.tags[0].a_new_column, 'value');
    assert.equal(Object.hasOwn(forScoped.tags[0], 'a_new_column'), false);
  });

  it("leaves out a post's tier Stripe price IDs for a reader with a scope list", function () {
    const posts = () => ({
      posts: [{ tiers: [{ id: 'tier-1', monthly_price_id: 'p1', yearly_price_id: 'p2' }] }],
    });
    const fail = (path: string) => assert.fail(path);

    const [forAdmin] = stripToSchema(posts(), responseSchema(admin), fail).posts[0].tiers;
    const [forScoped] = stripToSchema(posts(), responseSchema(scopedReader), fail).posts[0].tiers;

    assert.deepEqual(forAdmin, { id: 'tier-1', monthly_price_id: 'p1', yearly_price_id: 'p2' });
    assert.deepEqual(forScoped, { id: 'tier-1' });
  });

  it('reports and keeps a field a post or its revision is missing for staff, but not for its author', function () {
    const reported: string[] = [];

    const stripped = stripToSchema(
      {
        posts: [
          {
            title: 'A post',
            new_col: 'value',
            post_revisions: [{ id: 'revision-1', new_rev_col: 'value', author: user() }],
          },
        ],
      },
      responseSchema(admin),
      (path) => reported.push(path),
    );

    const [revision] = stripped.posts[0].post_revisions;
    assert.deepEqual(reported, ['posts[].new_col', 'posts[].post_revisions[].new_rev_col']);
    assert.equal(stripped.posts[0].new_col, 'value');
    assert.equal(revision.new_rev_col, 'value');
    assert.deepEqual(Object.keys(revision.author), ['id', 'name', 'email']);
  });

  it('returns a reader with a scope list only the root keys it declares', function () {
    for (const reader of [app, scopedReader]) {
      const stripped = stripToSchema(
        { tags: [], api_keys: [{ secret: 'x' }], meta: { pagination: { page: 1 } } },
        responseSchema(reader),
        (path) => assert.fail(path),
      );

      assert.deepEqual(stripped, { tags: [], meta: { pagination: { page: 1 } } });
    }
  });

  // The strip follows only objects, arrays, optional and nullable. An object under any other kind
  // is kept whole, so a record placed there would stop removing keys without any test failing.
  it('places every object an app reads where the strip follows it', function () {
    const keptWhole: string[] = [];

    (function walk(schema: z.core.$ZodType, at: string) {
      if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
        walk(schema.unwrap(), at);
      } else if (schema instanceof z.ZodArray) {
        walk(schema.element, `${at}[]`);
      } else if (schema instanceof z.ZodObject) {
        for (const [key, field] of Object.entries(schema.shape)) {
          walk(field, `${at}.${key}`);
        }
      } else if (
        JSON.stringify(z.toJSONSchema(schema, { unrepresentable: 'any' })).includes('"object"')
      ) {
        keptWhole.push(at);
      }
    })(responseSchema(app), '');

    assert.deepEqual(keptWhole, []);
  });

  it("gives a reader with a scope list an email's recipients and content only with email:read", function () {
    const delivery = { status: 'submitted', email_count: 2, submitted_at: '2026-12-03T00:00:00Z' };
    const email = () => ({ ...delivery, id: 'email-1', recipient_filter: 'all', subject: 'Hi' });
    const response = () => ({
      emails: [email()],
      posts: [{ email_segment: 'all', email: email() }],
    });
    const fail = (path: string) => assert.fail(path);

    for (const [scopes, received] of [
      [['post:read_stats'], { email: delivery, post: { email: delivery } }],
      [
        ['post:read_stats', 'email:read'],
        { email: email(), post: { email_segment: 'all', email: email() } },
      ],
    ] as const) {
      const stripped = stripToSchema(response(), responseSchema(scopedStaff([...scopes])), fail);

      assert.deepEqual(stripped.emails[0], received.email, scopes.join());
      assert.deepEqual(stripped.posts[0], received.post, scopes.join());
    }
  });
});
