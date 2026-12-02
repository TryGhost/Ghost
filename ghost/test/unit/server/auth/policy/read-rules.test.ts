import assert from 'node:assert/strict';
import { READ_RULES, readableFields } from '../../../../../core/server/auth/policy/read-rules';
import schema from '../../../../../core/server/data/schema/schema';

describe('Read rules', function () {
  describe('readableFields', function () {
    it('gives the Content API its own list', function () {
      const fields = readableFields({ contentApi: true }, 'user');

      assert.deepEqual([...(fields ?? [])], READ_RULES.user.content);
      assert.equal(fields?.has('email'), false);
    });

    it('gives the Admin API the staff list', function () {
      const fields = readableFields({ contentApi: false }, 'user');

      assert.deepEqual([...(fields ?? [])], READ_RULES.user.staff);
      assert.equal(fields?.has('email'), true);
    });

    it('has no answer for a type without a rule', function () {
      assert.equal(readableFields({ contentApi: false }, 'post'), undefined);
      // @ts-expect-error 'toString' is not a resource type
      assert.equal(readableFields({ contentApi: true }, 'toString'), undefined);
    });
  });

  describe('user rule', function () {
    const { withheld, content, staff } = READ_RULES.user;
    const classified = new Set<string>([...withheld, ...content, ...staff]);

    it('classifies every column of the users table', function () {
      const unclassified = Object.keys(schema.users).filter((column) => !classified.has(column));

      assert.deepEqual(
        unclassified,
        [],
        'Add each new users column to a list in READ_RULES.user, or to `withheld`',
      );
    });

    it('lets no caller read a withheld column', function () {
      const readable = new Set<string>([...content, ...staff]);

      assert.deepEqual(
        withheld.filter((column) => readable.has(column)),
        [],
      );
    });
  });
});
