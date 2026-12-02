import assert from 'node:assert/strict';
import { z } from 'zod';
import { stripToSchema } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/strip-to-schema';

const user = z.object({ id: z.string(), name: z.string().optional() });

describe('Unit: endpoints/utils/serializers/output/utils/strip-to-schema', function () {
  it('removes every key missing from an object schema and keeps the order of the rest', function () {
    const value = { name: 'Joe', email: 'joe@example.com', id: 'user-1' };

    stripToSchema(value, user);

    assert.deepEqual(Object.keys(value), ['name', 'id']);
  });

  it('follows the schema through nested objects and arrays', function () {
    const schema = z.object({ posts: z.array(z.object({ author: user })) });
    const value = { posts: [{ author: { id: 'user-1', email: 'x' }, title: 'A post' }] };

    stripToSchema(value, schema);

    assert.deepEqual(value, { posts: [{ author: { id: 'user-1' } }] });
  });

  it('follows the schema through optional and nullable wrappers', function () {
    const schema = z.object({ author: user.nullable().optional() });
    const present = { author: { id: 'user-1', email: 'x' } };
    const empty = { author: null };

    stripToSchema(present, schema);
    stripToSchema(empty, schema);

    assert.deepEqual(present, { author: { id: 'user-1' } });
    assert.deepEqual(empty, { author: null });
  });

  it('keeps the keys a loose object leaves undeclared, with what they hold', function () {
    const schema = z.looseObject({ authors: z.array(user) });
    const value = {
      title: 'A post',
      authors: [{ id: 'user-1', email: 'x' }],
      tags: [{ id: 'tag-1', visibility: 'public' }],
    };

    stripToSchema(value, schema);

    assert.deepEqual(value, {
      title: 'A post',
      authors: [{ id: 'user-1' }],
      tags: [{ id: 'tag-1', visibility: 'public' }],
    });
  });

  it('keeps a value whole under any other schema', function () {
    const schema = z.object({ count: z.unknown(), roles: z.union([z.string(), user]) });
    const value = { count: { posts: 1 }, roles: { id: 'role-1', email: 'x' } };

    stripToSchema(value, schema);

    assert.deepEqual(value, { count: { posts: 1 }, roles: { id: 'role-1', email: 'x' } });
  });

  it('keeps a value of another type than the schema declares as it is', function () {
    const schema = z.object({ authors: z.array(user), primary_author: user });
    const value = { authors: 'user-1', primary_author: ['user-1'] };

    stripToSchema(value, schema);

    assert.deepEqual(value, { authors: 'user-1', primary_author: ['user-1'] });
  });

  it('leaves a response that is not a plain object alone', function () {
    const model = new (class Model {
      email = 'joe@example.com';
    })();
    const users = [model, 'user-1', null];

    stripToSchema('id,name\n', user);
    stripToSchema(undefined, user);
    stripToSchema(model, user);
    stripToSchema(users, z.array(user));

    assert.equal(model.email, 'joe@example.com');
    assert.deepEqual(users.slice(1), ['user-1', null]);
  });
});
