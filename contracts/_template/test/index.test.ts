import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { isExample } from '../src/index.ts';

describe('@tryghost/{{NAME}}', function () {
  it('accepts a value with the example shape', function () {
    assert.equal(isExample({ id: 'one' }), true);
  });

  it('rejects a value without it', function () {
    assert.equal(isExample({ id: 1 }), false);
    assert.equal(isExample(null), false);
  });
});
