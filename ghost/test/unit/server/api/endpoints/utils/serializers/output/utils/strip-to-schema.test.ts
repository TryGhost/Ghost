import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  reportOnly,
  stripToSchema as stripReporting,
} from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/strip-to-schema';

const user = z.object({ id: z.string(), name: z.string().optional() });

function stripToSchema<Value>(value: Value, schema: z.ZodType) {
  return stripReporting(value, schema, (path) => assert.fail(`reported ${path}`));
}

describe('Unit: endpoints/utils/serializers/output/utils/strip-to-schema', function () {
  it('removes every key missing from an object schema and keeps the order of the rest', function () {
    const value = { name: 'Joe', email: 'joe@example.com', id: 'user-1' };

    const stripped = stripToSchema(value, user);

    assert.deepEqual(Object.keys(stripped), ['name', 'id']);
  });

  it('never changes the response it is given, and copies only what loses a key', function () {
    const kept = { id: 'user-2' };
    const value = { users: [{ id: 'user-1', email: 'x' }, kept] };
    const schema = z.object({ users: z.array(user) });

    const stripped = stripToSchema(value, schema);

    assert.deepEqual(value, { users: [{ id: 'user-1', email: 'x' }, kept] });
    assert.deepEqual(stripped, { users: [{ id: 'user-1' }, kept] });
    assert.equal(stripped.users[1], kept);
  });

  it('follows the schema through nested objects and arrays', function () {
    const schema = z.object({ posts: z.array(z.object({ author: user })) });
    const value = { posts: [{ author: { id: 'user-1', email: 'x' }, title: 'A post' }] };

    const stripped = stripToSchema(value, schema);

    assert.deepEqual(stripped, { posts: [{ author: { id: 'user-1' } }] });
  });

  it('follows the schema through optional and nullable wrappers', function () {
    const schema = z.object({ author: user.nullable().optional() });
    const present = { author: { id: 'user-1', email: 'x' } };
    const empty = { author: null };

    assert.deepEqual(stripToSchema(present, schema), { author: { id: 'user-1' } });
    assert.deepEqual(stripToSchema(empty, schema), { author: null });
  });

  it('keeps the keys a loose object leaves undeclared, with what they hold', function () {
    const schema = z.looseObject({ authors: z.array(user) });
    const value = {
      title: 'A post',
      authors: [{ id: 'user-1', email: 'x' }],
      tags: [{ id: 'tag-1', visibility: 'public' }],
    };

    const stripped = stripToSchema(value, schema);

    assert.deepEqual(stripped, {
      title: 'A post',
      authors: [{ id: 'user-1' }],
      tags: [{ id: 'tag-1', visibility: 'public' }],
    });
  });

  it('keeps a value whole under any other schema', function () {
    const schema = z.object({ count: z.unknown(), roles: z.union([z.string(), user]) });
    const value = { count: { posts: 1 }, roles: { id: 'role-1', email: 'x' } };

    const stripped = stripToSchema(value, schema);

    assert.deepEqual(stripped, { count: { posts: 1 }, roles: { id: 'role-1', email: 'x' } });
  });

  it('keeps a value of another type than the schema declares as it is', function () {
    const schema = z.object({ authors: z.array(user), primary_author: user });
    const value = { authors: 'user-1', primary_author: ['user-1'] };

    const stripped = stripToSchema(value, schema);

    assert.deepEqual(stripped, { authors: 'user-1', primary_author: ['user-1'] });
  });

  it('leaves a response that is not a plain object alone', function () {
    const model = new (class Model {
      email = 'joe@example.com';
    })();
    const users = [model, 'user-1', null];

    assert.equal(stripToSchema('id,name\n', user), 'id,name\n');
    assert.equal(stripToSchema(undefined, user), undefined);
    assert.equal(stripToSchema(model, user), model);
    assert.equal(stripToSchema(users, z.array(user)), users);
    assert.equal(model.email, 'joe@example.com');
  });

  describe('a report-only record', function () {
    const tag = z.strictObject({
      id: z.string(),
      count: z.strictObject({ posts: z.number() }).optional(),
    });

    it('reports each key missing from it, at every depth, and keeps it', function () {
      const schema = z.object({ tags: z.array(reportOnly(tag)) });
      const value = { tags: [{ id: 'tag-1', parent: null, count: { posts: 1, members: 2 } }] };
      const reported: string[] = [];

      const stripped = stripReporting(value, schema, (path) => reported.push(path));

      assert.deepEqual(reported, ['tags[].parent', 'tags[].count.members']);
      assert.equal(stripped, value);
    });

    it('leaves a record extended onto it enforced', function () {
      const schema = reportOnly(tag).extend({ author: user });
      const value = { id: 'tag-1', author: { id: 'user-1', email: 'x' } };

      assert.deepEqual(stripToSchema(value, schema), { id: 'tag-1', author: { id: 'user-1' } });
    });
  });
});
