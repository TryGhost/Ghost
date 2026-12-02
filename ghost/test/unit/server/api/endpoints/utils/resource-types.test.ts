import assert from 'node:assert/strict';
import type {
  RelationResourceTypes,
  ResourceTypes,
} from '../../../../../../core/server/api/endpoints/utils/resource-types';

describe('Unit: endpoints/utils/resource-types', function () {
  it('accepts only known resource types', function () {
    // @ts-expect-error 'users' is not a resource type
    const root: ResourceTypes = { authors: 'users' };
    // @ts-expect-error 'users' is not a resource type
    const relation: RelationResourceTypes = { post: { authors: 'users' } };
    // @ts-expect-error 'posts' is not a resource type
    const holder: RelationResourceTypes = { posts: { authors: 'user' } };

    assert.ok(root && relation && holder);
  });
});
