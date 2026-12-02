import assert from 'node:assert/strict';
import { READ_RULES, canRead } from '../../../../../core/server/auth/policy/read-rules';
import schema from '../../../../../core/server/data/schema/schema';

const staff = { contentApi: false };
const content = { contentApi: true };

describe('Read rules', function () {
  describe('canRead', function () {
    it('lets staff read every user field except the hidden ones', function () {
      assert.equal(canRead(staff, 'user', 'email'), true);
      assert.equal(canRead(staff, 'user', 'a_new_column'), true);

      for (const field of READ_RULES.user.hidden) {
        assert.equal(canRead(staff, 'user', field), false, field);
      }
    });

    it('lets the Content API read only the user fields on its list', function () {
      for (const field of READ_RULES.user.content) {
        assert.equal(canRead(content, 'user', field), true, field);
      }

      assert.equal(canRead(content, 'user', 'email'), false);
      assert.equal(canRead(content, 'user', 'a_new_column'), false);
    });

    it('lets every caller read every field of a type without a rule', function () {
      assert.equal(canRead(content, 'post', 'visibility'), true);
      // @ts-expect-error 'toString' is not a resource type
      assert.equal(canRead(content, 'toString', 'visibility'), true);
    });
  });

  describe('user rule', function () {
    const columns = new Set(Object.keys(schema.users));

    it('hides only columns of the users table', function () {
      assert.deepEqual(
        READ_RULES.user.hidden.filter((field) => !columns.has(field)),
        [],
      );
    });

    it('lists only columns of the users table and keys the serialisers add', function () {
      const serialisedKeys = new Set(['url', 'count']);

      assert.deepEqual(
        READ_RULES.user.content.filter(
          (field) => !columns.has(field) && !serialisedKeys.has(field),
        ),
        [],
      );
    });
  });
});
