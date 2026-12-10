import assert from 'node:assert/strict';
// @ts-expect-error This module lacks type definitions.
import all from '../../../../../../../../core/server/api/endpoints/utils/serializers/output/all';

describe('Unit: endpoints/utils/serializers/output/all', function () {
  const config = { docName: 'authors', method: 'browse' };
  const user = () => ({ id: 'user-1', name: 'Joe', slug: 'joe', email: 'joe@example.com' });

  it('strips a Content API response before the pipeline caches it', function () {
    const frame = { apiType: 'content', options: {}, response: { authors: [user()] } };

    all.after(config, frame);

    assert.deepEqual(frame.response, { authors: [{ id: 'user-1', name: 'Joe', slug: 'joe' }] });
  });

  it('leaves an Admin API response whole until it reaches its reader', function () {
    const frame = { apiType: 'admin', options: {}, response: { users: [user()] } };

    all.after(config, frame);

    assert.deepEqual(frame.response, { users: [user()] });
  });
});
