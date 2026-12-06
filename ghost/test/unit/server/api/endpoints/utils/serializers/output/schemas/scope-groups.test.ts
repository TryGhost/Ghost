import assert from 'node:assert/strict';
import { z } from 'zod';
import { newsletterSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/newsletters';
import type { Reader } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/reader';
import { withScopes } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/scope-groups';

const staff: Reader = { api: 'admin', scopes: 'unlimited' };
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

describe('Unit: endpoints/utils/serializers/output/schemas/scope-groups', function () {
  describe('withScopes', function () {
    const groups = {
      own: z.strictObject({ id: z.string(), count: z.strictObject({ posts: z.number() }) }),
      scopes: {
        'post:read_stats': { count: z.strictObject({ members: z.number() }) },
        'tag:read': { count: z.strictObject({ tags: z.number() }), tags: z.array(z.string()) },
      },
    };

    it('adds only the groups of the scopes the reader holds', function () {
      assert.deepEqual(keysOf(withScopes(holding(), groups)), ['count', 'id']);
      assert.deepEqual(keysOf(withScopes(holding('tag:read'), groups)), ['count', 'id', 'tags']);
    });

    it('merges an object two groups add, never replacing what either adds', function () {
      const count = (reader: Reader) => keysOf(withScopes(reader, groups).shape.count);

      assert.deepEqual(count(holding()), ['posts']);
      assert.deepEqual(count(holding('post:read_stats')), ['members', 'posts']);
      assert.deepEqual(count(staff), ['members', 'posts', 'tags']);
    });
  });

  it("merges a newsletter's member counts into its post count with post:read_stats", function () {
    const count = (reader: Reader) => keysOf(newsletterSchema(reader).shape.count);

    assert.deepEqual(count(holding()), ['posts']);
    assert.deepEqual(count(holding('post:read_stats')), ['active_members', 'members', 'posts']);
    assert.deepEqual(count(staff), ['active_members', 'members', 'posts']);
  });
});
