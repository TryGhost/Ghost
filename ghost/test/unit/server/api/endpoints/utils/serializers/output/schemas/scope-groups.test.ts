import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  emails,
  newsletters,
  posts,
  tags,
  users,
} from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import {
  authors,
  tags as contentTags,
  tiers,
} from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';
import { emailSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/emails';
import { newsletterSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/newsletters';
import { postSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/posts';
import type { Reader } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/reader';
import {
  asPostRelation,
  schemaFor,
} from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/scope-groups';

const staff: Reader = { api: 'admin', scopes: 'unlimited' };
const contentApi: Reader = { api: 'content', scopes: 'unlimited' };
const holding = (...scopes: `${string}:${string}`[]): Reader => ({
  api: 'admin',
  scopes: new Set(scopes),
});

/** The keys of a record, or of the record under an array or nullable. */
function keysOf(schema: z.ZodType): string[] {
  if (schema instanceof z.ZodNullable || schema instanceof z.ZodOptional) {
    return keysOf(schema.unwrap() as z.ZodType);
  }
  if (schema instanceof z.ZodArray) {
    return keysOf(schema.element as z.ZodType);
  }
  return Object.keys((schema as z.ZodObject).shape).sort();
}

const relation = (reader: Reader, name: string) => keysOf(postSchema(reader).shape[name]);
const revisionAuthor = (reader: Reader) =>
  keysOf(
    ((postSchema(reader).shape.post_revisions as z.ZodArray).element as z.ZodObject).shape.author,
  );

describe('Unit: endpoints/utils/serializers/output/schemas/scope-groups', function () {
  describe('schemaFor', function () {
    const groups = {
      always: z.strictObject({ id: z.string(), count: z.strictObject({ posts: z.number() }) }),
      scopes: {
        'post:read_stats': { count: z.strictObject({ members: z.number() }) },
        'tag:read': { count: z.strictObject({ tags: z.number() }), tags: z.array(z.string()) },
      },
    };

    it('adds only the groups of the scopes the reader has', function () {
      assert.deepEqual(keysOf(schemaFor(holding(), groups)), ['count', 'id']);
      assert.deepEqual(keysOf(schemaFor(holding('tag:read'), groups)), ['count', 'id', 'tags']);
    });

    it('merges an object two groups add, never replacing what either adds', function () {
      const count = (reader: Reader) => keysOf(schemaFor(reader, groups).shape.count);

      assert.deepEqual(count(holding()), ['posts']);
      assert.deepEqual(count(holding('post:read_stats')), ['members', 'posts']);
      assert.deepEqual(count(staff), ['members', 'posts', 'tags']);
    });
  });

  describe('an email', function () {
    const status = ['id', 'post_id', 'status'];
    const delivery = Object.keys(emails.emailDelivery.shape);
    const content = Object.keys(emails.emailContent.shape);

    it('returns its status to any reader, its counts with post:read_stats and its content with email:read', function () {
      for (const [scopes, received] of [
        [[], status],
        [['post:read_stats'], [...status, ...delivery]],
        [['email:read'], [...status, ...content]],
        [
          ['post:read_stats', 'email:read'],
          [...status, ...delivery, ...content],
        ],
      ] as const) {
        assert.deepEqual(keysOf(emailSchema(holding(...scopes))), [...received].sort());
      }
    });

    it('is the whole email record for staff, as before the record was split', function () {
      assert.deepEqual(keysOf(emailSchema(staff)), [
        'created_at',
        'csd_email_count',
        'delivered_count',
        'email_count',
        'error',
        'error_data',
        'failed_count',
        'feedback_enabled',
        'from',
        'html',
        'id',
        'newsletter_id',
        'opened_count',
        'plaintext',
        'post_id',
        'recipient_filter',
        'reply_to',
        'source',
        'source_type',
        'status',
        'subject',
        'submitted_at',
        'track_clicks',
        'track_opens',
        'updated_at',
        'uuid',
      ]);
    });
  });

  it("merges a newsletter's member counts into its post count with post:read_stats", function () {
    const count = (reader: Reader) => keysOf(newsletterSchema(reader).shape.count);

    assert.deepEqual(count(holding()), ['posts']);
    assert.deepEqual(count(holding('post:read_stats')), ['active_members', 'members', 'posts']);
    assert.deepEqual(count(staff), ['active_members', 'members', 'posts']);
  });

  describe('a post', function () {
    const identifying = ['id', 'name', 'slug'];

    it('returns only the id, name and slug of its tags, users, tiers and newsletter, and the rest with read on each', function () {
      for (const [name, read, full] of [
        ['tags', 'tag:read', tags.recordFor(tags.INCLUDES)],
        ['primary_tag', 'tag:read', tags.recordFor(tags.INCLUDES)],
        ['authors', 'user:read', authors.recordFor(authors.INCLUDES)],
        ['primary_author', 'user:read', authors.recordFor(authors.INCLUDES)],
        [
          'tiers',
          'product:read',
          tiers.postTierRecord.omit({ monthly_price_id: true, yearly_price_id: true }),
        ],
        ['newsletter', 'newsletter:read', newsletters.recordFor(['count.posts'])],
      ] as const) {
        assert.deepEqual(relation(holding('post:browse'), name), identifying, name);
        assert.deepEqual(relation(holding('post:browse', read), name), keysOf(full), name);
      }
      assert.deepEqual(revisionAuthor(holding('post:browse')), identifying);
      assert(revisionAuthor(holding('post:browse', 'user:read')).includes('bio'));
    });

    it("returns a staff user's private details on a post only with both user:read and user:read_private", function () {
      const author = (reader: Reader) => relation(reader, 'authors');

      assert.deepEqual(author(holding('post:browse', 'user:read_private')), identifying);
      assert(!author(holding('post:browse', 'user:read')).includes('email'));
      assert(author(holding('post:browse', 'user:read', 'user:read_private')).includes('email'));
      assert.deepEqual(revisionAuthor(holding('post:browse', 'user:read_private')), identifying);
      assert(
        revisionAuthor(holding('post:browse', 'user:read', 'user:read_private')).includes('email'),
      );
    });

    it("returns a newsletter's member counts on a post with post:read_stats, without newsletter:read", function () {
      const newsletter = postSchema(holding('post:browse', 'post:read_stats')).shape
        .newsletter as z.ZodNullable;
      const record = newsletter.unwrap() as z.ZodObject;

      assert.deepEqual(keysOf(record), ['count', ...identifying]);
      assert.deepEqual(keysOf(record.shape.count), ['active_members', 'members']);
    });

    it("returns a post's member stats only with post:read_stats", function () {
      const stats = (reader: Reader) =>
        ['count', 'sentiment'].filter((field) => Object.hasOwn(postSchema(reader).shape, field));

      assert.deepEqual(stats(holding('post:browse')), []);
      assert.deepEqual(stats(holding('post:browse', 'post:read_stats')), ['count', 'sentiment']);
    });

    it('returns every relation in full to staff and the Content API', function () {
      for (const [name, full] of [
        ['tags', tags.recordFor(tags.INCLUDES)],
        ['authors', users.recordFor(users.INCLUDES)],
        ['tiers', tiers.postTierRecord],
        ['newsletter', newsletters.recordFor(newsletters.INCLUDES)],
        ['email', emails.record],
      ] as const) {
        assert.deepEqual(relation(staff, name), keysOf(full), name);
      }
      assert.deepEqual(
        relation(contentApi, 'tags'),
        keysOf(contentTags.recordFor(['count.posts'])),
      );
      assert.deepEqual(
        relation(contentApi, 'authors'),
        keysOf(authors.recordFor(authors.INCLUDES)),
      );
      assert.deepEqual(
        revisionAuthor(staff),
        keysOf(users.recordFor(users.INCLUDES).omit({ url: true })),
      );
      assert(Object.hasOwn(postSchema(staff).shape, 'email_segment'));
      assert.deepEqual(keysOf(postSchema(staff).shape.count), keysOf(posts.stats.shape.count));
    });
  });

  it("merges a group already under a relation's read scope with the rest of its record", function () {
    const always = z.strictObject({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      bio: z.string(),
    });
    const tag = asPostRelation(
      { always, scopes: { 'tag:read': { note: z.string() } } },
      'tag:read',
    );

    assert.deepEqual(keysOf(schemaFor(holding('post:read'), tag)), ['id', 'name', 'slug']);
    assert.deepEqual(keysOf(schemaFor(holding('tag:read'), tag)), [
      'bio',
      'id',
      'name',
      'note',
      'slug',
    ]);
  });
});
