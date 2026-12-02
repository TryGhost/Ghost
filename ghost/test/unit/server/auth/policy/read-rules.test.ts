import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  READ_RULES,
  canRead,
  readSchema,
  readsGroup,
} from '../../../../../core/server/auth/policy/read-rules';
import schema from '../../../../../core/server/data/schema/schema';

const staff = { surface: 'admin', scopes: 'unlimited' } as const;
const content = { surface: 'content' } as const;

const fieldsOf = (group: { fields: z.ZodObject }) => Object.keys(group.fields.shape);

describe('Read rules', function () {
  describe('canRead', function () {
    it('lets staff read the user fields of every group', function () {
      for (const group of Object.values(READ_RULES.user)) {
        for (const field of fieldsOf(group)) {
          assert.equal(canRead(staff, 'user', field), true, field);
        }
      }
    });

    it('lets the Content API read only the user profile', function () {
      for (const field of fieldsOf(READ_RULES.user.profile)) {
        assert.equal(canRead(content, 'user', field), true, field);
      }
      for (const field of fieldsOf(READ_RULES.user.account)) {
        assert.equal(canRead(content, 'user', field), false, field);
      }
    });

    it('lets no one read a user field outside every group', function () {
      for (const field of ['password', 'visibility', 'locale', 'a_new_column', 'toString']) {
        assert.equal(canRead(staff, 'user', field), false, field);
        assert.equal(canRead(content, 'user', field), false, field);
      }
    });

    it('lets every reader read every field of a type without a rule', function () {
      assert.equal(canRead(content, 'post', 'visibility'), true);
      // @ts-expect-error 'toString' is not a resource type
      assert.equal(canRead(content, 'toString', 'visibility'), true);
    });
  });

  describe('readsGroup', function () {
    const fields = z.object({});

    it('gives a group to the Content API only when the group is marked content', function () {
      assert.equal(readsGroup(content, { fields, content: true }), true);
      assert.equal(readsGroup(content, { fields, admin: 'anyone' }), false);
    });

    it('gives a group to an Admin API reader by its admin gate', function () {
      const scoped = { surface: 'admin', scopes: new Set(['user:browse'] as const) } as const;

      assert.equal(readsGroup(scoped, { fields, admin: 'anyone' }), true);
      assert.equal(readsGroup(scoped, { fields, admin: 'user:browse' }), true);
      assert.equal(readsGroup(scoped, { fields, admin: 'user:read' }), false);
      assert.equal(readsGroup(staff, { fields, admin: 'user:read' }), true);
      assert.equal(readsGroup(staff, { fields, content: true }), false);
    });
  });

  describe('readSchema', function () {
    it('holds the fields of the groups the reader reads', function () {
      assert.deepEqual(
        Object.keys(readSchema(content, 'user').shape),
        fieldsOf(READ_RULES.user.profile),
      );
      assert.deepEqual(Object.keys(readSchema(staff, 'user').shape), [
        ...fieldsOf(READ_RULES.user.profile),
        ...fieldsOf(READ_RULES.user.account),
      ]);
    });

    it('refuses any other key', function () {
      const { error } = readSchema(content, 'user').safeParse({ email: 'joe@example.com' });

      assert.ok(
        error?.issues.some(
          (issue) => issue.code === 'unrecognized_keys' && issue.keys.includes('email'),
        ),
      );
    });
  });

  describe('user rule', function () {
    it('puts each field in one group', function () {
      const fields = Object.values(READ_RULES.user).flatMap(fieldsOf);

      assert.deepEqual(fields, [...new Set(fields)]);
    });

    it('holds only columns of the users table and keys the serialisers add', function () {
      const columns = new Set(Object.keys(schema.users));
      const serialisedKeys = new Set(['url', 'count', 'roles', 'permissions']);

      assert.deepEqual(
        Object.values(READ_RULES.user)
          .flatMap(fieldsOf)
          .filter((field) => !columns.has(field) && !serialisedKeys.has(field)),
        [],
      );
    });
  });
});
