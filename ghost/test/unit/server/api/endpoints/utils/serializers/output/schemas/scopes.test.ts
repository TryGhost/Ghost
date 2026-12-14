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
import { postSchemas } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/posts';
import type { Reader } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/reader';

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

const postSchema = (reader: Reader): z.ZodObject => postSchemas(reader).posts;
const relation = (reader: Reader, name: string) => keysOf(postSchema(reader).shape[name]);
const revisionAuthor = (reader: Reader) =>
  keysOf(
    ((postSchema(reader).shape.post_revisions as z.ZodArray).element as z.ZodObject).shape.author,
  );

describe('Unit: endpoints/utils/serializers/output/schemas/scopes', function () {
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

    it('keeps browse separate from reading a relation', function () {
      const reader = holding(
        'post:browse',
        'tag:browse',
        'user:browse',
        'product:browse',
        'newsletter:browse',
      );
      for (const name of ['tags', 'authors', 'tiers', 'newsletter']) {
        assert.deepEqual(relation(reader, name), identifying, name);
      }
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
});
