import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import errors from '@tryghost/errors';
import { unreachable } from '../../src/errors/index.ts';

describe('unreachable', function () {
  it('throws a server error that shows the unhandled value', function () {
    assert.throws(
      // @ts-expect-error A value the type rules out, as a JavaScript caller or bad data passes it.
      () => unreachable({ fields: 'some' }, 'grant'),
      (error) =>
        error instanceof errors.InternalServerError &&
        error.message === 'Unhandled grant: {"fields":"some"}',
    );
  });

  it('describes a value JSON cannot represent', function () {
    // @ts-expect-error A value the type rules out.
    assert.throws(() => unreachable(undefined, 'grant'), { message: 'Unhandled grant: undefined' });
    // @ts-expect-error A value the type rules out.
    assert.throws(() => unreachable(10n, 'grant'), { message: 'Unhandled grant: 10' });
  });
});
