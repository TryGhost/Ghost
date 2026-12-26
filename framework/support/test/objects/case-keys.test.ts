import assert from 'node:assert/strict';
import { describe, expectTypeOf, it } from 'vitest';
import { camelKeys, snakeKeys, type CamelKeys, type SnakeKeys } from '../../src/objects/index.ts';

describe('case keys', function () {
  it('maps snake_case keys to camelCase and keeps values by reference', function () {
    const value = { nested_key: 1 };
    const result = camelKeys({ member_id: 'm1', created_at_utc: value, plain: true });

    assert.deepEqual(Object.keys(result), ['memberId', 'createdAtUtc', 'plain']);
    assert.equal(result.memberId, 'm1');
    assert.equal(result.createdAtUtc, value);
    assert.deepEqual(result.createdAtUtc, { nested_key: 1 });
  });

  it('maps camelCase keys to snake_case and keeps values by reference', function () {
    const value = { nestedKey: 1 };
    const result = snakeKeys({ memberId: 'm1', createdAtUtc: value, plain: true });

    assert.deepEqual(Object.keys(result), ['member_id', 'created_at_utc', 'plain']);
    assert.equal(result.created_at_utc, value);
  });

  it('leaves digits and keys already in the target case alone', function () {
    assert.deepEqual(camelKeys({ line_2: 1, alreadyCamel: 2 }), { line_2: 1, alreadyCamel: 2 });
    assert.deepEqual(snakeKeys({ line2: 1, already_snake: 2 }), { line2: 1, already_snake: 2 });
  });

  it('round-trips a row', function () {
    const row = { id: 'a', member_id: 'b', email_disabled: false };
    assert.deepEqual(snakeKeys(camelKeys(row)), row);
  });

  it('maps the key types and keeps the value types', function () {
    expectTypeOf<CamelKeys<{ member_id: 'x'; created_at: Date }>>().toEqualTypeOf<{
      memberId: 'x';
      createdAt: Date;
    }>();
    expectTypeOf<SnakeKeys<{ memberId: 'x'; line2: number }>>().toEqualTypeOf<{
      member_id: 'x';
      line2: number;
    }>();
  });
});
