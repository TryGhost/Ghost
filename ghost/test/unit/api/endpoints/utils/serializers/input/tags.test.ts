import assert from 'node:assert/strict';
// @ts-expect-error This module lacks type definitions.
import serializers from '../../../../../../../core/server/api/endpoints/utils/serializers';

describe('Unit: endpoints/utils/serializers/input/tags', function () {
  for (const method of ['add', 'edit'] as const) {
    describe(method, function () {
      it('keeps a __proto__ key in the body as a plain own property', function () {
        // JSON.parse creates `__proto__` as an own data property, as the
        // request body parser does
        const frame: Record<string, any> = {
          options: {},
          data: JSON.parse(
            '{"tags":[{"name":"Tag","__proto__":{"id":"other-id","visibility":"internal"}}]}',
          ),
        };

        serializers.input.tags[method]({}, frame);

        const tag = frame.data.tags[0];
        assert.equal(Object.getPrototypeOf(tag), Object.prototype);
        assert.equal('id' in tag, false);
        assert.equal('visibility' in tag, false);
        assert.equal(tag.name, 'Tag');
      });
    });
  }
});
