import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { z } from 'zod';
import { fitted, maxBytes } from '../../src/database/index.ts';

describe('maxBytes', function () {
  it('accepts text up to the byte limit and rejects text over it', function () {
    assert.equal(maxBytes(4)('abcd'), true);
    assert.equal(maxBytes(4)('abcde'), false);
  });

  it('counts UTF-8 bytes, not characters', function () {
    // Three characters, six bytes.
    assert.equal(maxBytes(6)('ééé'), true);
    assert.equal(maxBytes(5)('ééé'), false);
  });

  it('checks text in a schema refine', function () {
    const Name = z.string().refine(maxBytes(3));

    assert.equal(Name.safeParse('abc').success, true);
    assert.equal(Name.safeParse('🙂').success, false);
  });
});

describe('fitted', function () {
  it('cuts text to the length when it is read and when it is written', function () {
    const Fitted = fitted(3);

    assert.equal(Fitted.decode('abcdef'), 'abc');
    assert.equal(Fitted.encode('abcdef'), 'abc');
  });

  it('leaves text that fits unchanged', function () {
    assert.equal(fitted(3).decode('ab'), 'ab');
    assert.equal(fitted(3).decode('abc'), 'abc');
  });

  it('counts code points, so it never cuts an emoji in half', function () {
    assert.equal(fitted(2).decode('🙂🙂🙂'), '🙂🙂');
    assert.equal(fitted(1).encode('🙂a'), '🙂');
  });

  it('rejects a value that is not text', function () {
    assert.equal(fitted(3).safeDecode(3 as unknown as string).success, false);
  });
});
