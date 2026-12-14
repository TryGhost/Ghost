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
  scopes: ['post:read', 'tag:read', 'user:browse', 'user:read'],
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
const scopedReader = scopedStaff(['post:read', 'tag:read', 'user:read', 'product:browse']);
const readsPrivate = scopedStaff(['post:read', 'user:browse', 'user:read', 'user:read_private']);

const fail = (path: string) => assert.fail(path);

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
    it('keeps the user fields each reader receives under every key that contains users', function () {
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
            email_posts: [{ authors: [user()] }],
            meta: { pagination: { page: 1 } },
          },
          responseSchema(reader),
          fail,
        );

        const users = [
          ...response.users,
          ...response.authors,
          ...response.posts[0].authors,
          response.posts[0].primary_author,
          ...response.pages[0].authors,
          ...response.previews[0].authors,
          ...response.email_posts[0].authors,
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

  it("returns a staff user's private details on the users endpoints with user:read_private, and on a post only with user:read as well", function () {
    const stripped = stripToSchema(
      { users: [user()], posts: [{ authors: [user()] }] },
      responseSchema(scopedStaff(['post:read', 'user:browse', 'user:read_private'])),
      fail,
    );

    assert.deepEqual(Object.keys(stripped.users[0]), ['id', 'name', 'email']);
    assert.deepEqual(Object.keys(stripped.posts[0].authors[0]), ['id', 'name']);
  });

  it('removes a field a record is missing for a reader with a scope list, and reports it for one with unlimited scopes', function () {
    const tags = () => ({ tags: [{ id: 'tag-1', name: 'News', a_new_column: 'value' }] });
    const reported: string[] = [];

    const forAdmin = stripToSchema(tags(), responseSchema(admin), (path) => reported.push(path));
    const forScoped = stripToSchema(tags(), responseSchema(scopedReader), fail);

    assert.deepEqual(reported, ['tags[].a_new_column']);
    assert.equal(forAdmin.tags[0].a_new_column, 'value');
    assert.equal(Object.hasOwn(forScoped.tags[0], 'a_new_column'), false);
  });

  it("leaves out a post's tier Stripe price IDs for a reader with a scope list", function () {
    const posts = () => ({
      posts: [{ tiers: [{ id: 'tier-1', monthly_price_id: 'p1', yearly_price_id: 'p2' }] }],
    });

    const [forAdmin] = stripToSchema(posts(), responseSchema(admin), fail).posts[0].tiers;
    const [forScoped] = stripToSchema(posts(), responseSchema(scopedReader), fail).posts[0].tiers;

    assert.deepEqual(forAdmin, { id: 'tier-1', monthly_price_id: 'p1', yearly_price_id: 'p2' });
    assert.deepEqual(forScoped, { id: 'tier-1' });
  });

  it('keeps and reports a field missing from the post or revision record for staff, and removes one missing from the author record', function () {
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

  it('adds newsletter member counts independently of reading the related newsletter', function () {
    const newsletter = { id: 'news', count: { posts: 3, members: 2, active_members: 1 } };
    const response = { newsletters: [newsletter], posts: [{ newsletter }] };
    const read = (...scopes: string[]) =>
      stripToSchema(
        response,
        responseSchema(scopedStaff(['post:read', 'newsletter:browse', ...scopes])),
        fail,
      );

    assert.deepEqual(read().newsletters, [{ id: 'news', count: { posts: 3 } }]);
    const stats = read('post:read_stats');
    assert.deepEqual(stats.newsletters, [newsletter]);
    assert.deepEqual(stats.posts[0].newsletter, {
      id: 'news',
      count: { members: 2, active_members: 1 },
    });
    assert.deepEqual(read('post:read_stats', 'newsletter:read'), response);
    assert.deepEqual(stripToSchema(response, responseSchema(admin), fail), response);
  });

  it('gives a reader that can write a post, page or tag but not read it only what it needs to write again', function () {
    const written = () => ({
      posts: [
        {
          id: 'post-1',
          updated_at: '2026-01-01T00:00:00.000Z',
          url: 'http://localhost/a-post/',
          title: 'A post',
          tags: [],
        },
      ],
      pages: [
        {
          id: 'page-1',
          updated_at: '2026-01-01T00:00:00.000Z',
          url: 'http://localhost/a-page/',
          title: 'A page',
        },
      ],
      tags: [{ id: 'tag-1', name: 'News', slug: 'news', description: 'All of it' }],
    });
    const answer = (...scopes: string[]) =>
      stripToSchema(written(), responseSchema(scopedStaff(scopes)), (path) => assert.fail(path));

    const blind = answer('post:add', 'post:edit', 'tag:add', 'tag:edit');
    assert.deepEqual(blind.posts, [
      { id: 'post-1', updated_at: '2026-01-01T00:00:00.000Z', url: 'http://localhost/a-post/' },
    ]);
    assert.deepEqual(blind.pages, [
      { id: 'page-1', updated_at: '2026-01-01T00:00:00.000Z', url: 'http://localhost/a-page/' },
    ]);
    assert.deepEqual(blind.tags, [{ id: 'tag-1', name: 'News', slug: 'news' }]);

    for (const read of ['read', 'browse']) {
      const reading = answer('post:edit', `post:${read}`, 'tag:edit', `tag:${read}`);
      assert.deepEqual(reading, written(), read);
    }
    assert.deepEqual(
      stripToSchema(written(), responseSchema(admin), () => {}),
      written(),
    );
  });

  it('returns a reader with a scope list only the root keys it declares', function () {
    for (const reader of [app, scopedReader]) {
      const stripped = stripToSchema(
        {
          tags: [],
          api_keys: [{ secret: 'x' }],
          // An email batch's error_data contains the whole send request, recipients included
          batches: [{ error_data: 'x' }],
          meta: { pagination: { page: 1 } },
        },
        responseSchema(reader),
        fail,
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

  it("returns a scoped reader an email's status with no extra scope, its counts with post:read_stats and its content with email:read", function () {
    const status = { id: 'email-1', post_id: 'post-1', status: 'submitted' };
    const delivery = { email_count: 2, submitted_at: '2026-12-03T00:00:00Z' };
    const emailContent = { recipient_filter: 'all', subject: 'Hi', error_data: 'provider request' };
    const response = () => ({
      emails: [{ ...status, ...delivery, ...emailContent }],
      posts: [{ email_segment: 'all', email: { ...status, ...delivery, ...emailContent } }],
    });

    for (const [scopes, email, segment] of [
      [[], status, false],
      [['post:read_stats'], { ...status, ...delivery }, false],
      [['email:read'], { ...status, ...emailContent }, true],
      [['post:read_stats', 'email:read'], { ...status, ...delivery, ...emailContent }, true],
    ] as const) {
      const stripped = stripToSchema(
        response(),
        responseSchema(scopedStaff(['post:read', ...scopes])),
        fail,
      );

      assert.deepEqual(stripped.emails[0], email, scopes.join());
      assert.deepEqual(
        stripped.posts[0],
        { ...(segment && { email_segment: 'all' }), email },
        scopes.join(),
      );
    }
  });
});
