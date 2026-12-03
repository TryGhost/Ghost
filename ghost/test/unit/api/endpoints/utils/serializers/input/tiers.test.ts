import assert from 'node:assert/strict';
// @ts-expect-error This module lacks type definitions.
import serializers from '../../../../../../../core/server/api/endpoints/utils/serializers';

describe('Unit: endpoints/utils/serializers/input/tiers', function () {
  for (const method of ['add', 'edit'] as const) {
    describe(method, function () {
      it('converts the API fields to the tier fields', function () {
        const frame: Record<string, any> = {
          options: {},
          data: { tiers: [{ name: 'Gold', active: false, monthly_price: 500, trial_days: 7 }] },
        };

        serializers.input.tiers[method]({}, frame);

        assert.deepEqual(frame.data, {
          name: 'Gold',
          status: 'archived',
          monthlyPrice: 500,
          trialDays: 7,
        });
      });

      it('keeps a __proto__ key in the body as a plain own property', function () {
        // JSON.parse creates `__proto__` as an own data property, as the
        // request body parser does
        const frame: Record<string, any> = {
          options: {},
          data: JSON.parse(
            '{"tiers":[{"name":"Gold","__proto__":{"id":"other-id","visibility":"none"}}]}',
          ),
        };

        serializers.input.tiers[method]({}, frame);

        assert.equal(Object.getPrototypeOf(frame.data), Object.prototype);
        assert.equal('id' in frame.data, false);
        assert.equal('visibility' in frame.data, false);
        assert.equal(frame.data.name, 'Gold');
      });
    });
  }
});
