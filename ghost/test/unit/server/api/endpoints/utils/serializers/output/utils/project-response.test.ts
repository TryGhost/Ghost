import assert from 'node:assert/strict';
import { projectResponse } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/project-response';

const staff = { surface: 'admin', scopes: 'unlimited' } as const;
const content = { surface: 'content' } as const;

const user = () => ({
  id: 'user-1',
  name: 'Joe',
  email: 'joe@example.com',
  a_new_column: 'value',
  visibility: 'public',
  locale: null,
  password: 'hash',
  roles: [{ id: 'role-1', name: 'Editor', visibility: 'kept' }],
});

describe('Unit: endpoints/utils/serializers/output/utils/project-response', function () {
  it('gives staff the fields of each user at the root that their groups hold', function () {
    const response = { users: [user(), user()], meta: { pagination: { page: 1 } } };

    projectResponse(response, staff);

    for (const projected of response.users) {
      assert.deepEqual(Object.keys(projected), ['id', 'name', 'email', 'roles']);
    }
    assert.deepEqual(response.meta, { pagination: { page: 1 } });
  });

  it('uses the Content API list on the Content API', function () {
    const response = { authors: [user()] };

    projectResponse(response, content);

    assert.deepEqual(response.authors, [{ id: 'user-1', name: 'Joe' }]);
  });

  it('filters a user the same under every relation that holds one', function () {
    const response = {
      posts: [{ title: 'A post', authors: [user()], primary_author: user() }],
      pages: [{ title: 'A page', authors: [user()], primary_author: null }],
    };

    projectResponse(response, content);

    assert.deepEqual(response, {
      posts: [
        {
          title: 'A post',
          authors: [{ id: 'user-1', name: 'Joe' }],
          primary_author: { id: 'user-1', name: 'Joe' },
        },
      ],
      pages: [{ title: 'A page', authors: [{ id: 'user-1', name: 'Joe' }], primary_author: null }],
    });
  });

  it('leaves a type without a rule as it is, including what it holds under unlisted keys', function () {
    const post = {
      title: 'A post',
      visibility: 'public',
      locale: null,
      tags: [{ visibility: 'x' }],
    };
    const response = { posts: [structuredClone(post)] };

    projectResponse(response, content);

    assert.deepEqual(response.posts, [post]);
  });

  it('filters a user nested under another typed relation', function () {
    const response = { posts: [{ post_revisions: [{ id: 'revision-1', author: user() }] }] };

    projectResponse(response, content);

    assert.deepEqual(response, {
      posts: [{ post_revisions: [{ id: 'revision-1', author: { id: 'user-1', name: 'Joe' } }] }],
    });
  });

  it('leaves a user under a key that is not listed as it is', function () {
    const response = {
      posts: [{ published_by: user() }],
      events: [{ data: { userAttribution: user() } }],
    };

    projectResponse(response, staff);

    assert.deepEqual(response, {
      posts: [{ published_by: user() }],
      events: [{ data: { userAttribution: user() } }],
    });
  });

  it('leaves a response that is not a plain object alone', function () {
    const stream = () => {};
    const model = new (class Model {
      visibility = 'public';
    })();
    const response = { users: [model, 'user-1', null] };

    projectResponse(stream, staff);
    projectResponse(undefined, staff);
    projectResponse(response, staff);

    assert.equal(model.visibility, 'public');
    assert.deepEqual(response.users.slice(1), ['user-1', null]);
  });
});
