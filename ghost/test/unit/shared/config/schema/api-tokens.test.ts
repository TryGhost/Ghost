import assert from 'node:assert/strict';
import { klipy } from '../../../../../core/shared/config/schema/klipy';
import { opensea } from '../../../../../core/shared/config/schema/opensea';
import { twitter } from '../../../../../core/shared/config/schema/twitter';

const sections = [
  { schema: twitter, key: 'privateReadOnlyToken', rest: {} },
  { schema: opensea, key: 'privateReadOnlyApiKey', rest: {} },
  { schema: klipy, key: 'apiKey', rest: { contentFilter: 'off' } },
];

describe('API token config', function () {
  for (const { schema, key, rest } of sections) {
    describe(key, function () {
      it('keeps a token exactly as written', function () {
        const value = { [key]: '00123 ', ...rest };

        assert.deepEqual(schema.parse(value), value);
      });

      it('does not coerce a non-string token', function () {
        assert.equal(schema.safeParse({ [key]: 123, ...rest }).success, false);
      });

      it('reports an unknown key under test', function () {
        assert.equal(schema.safeParse({ [key]: null, ...rest, typo: 'x' }).success, false);
      });
    });
  }
});
