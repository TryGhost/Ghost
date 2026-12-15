import { expectTypeOf } from 'vitest';
import type { SiteDependencies } from '../../core/site-dependencies';

describe('SiteDependencies', function () {
  it('is a type alias, so no file can add a key through declare module', function () {
    // A type alias of an object type is assignable to an index signature; an
    // interface, which `declare module` could augment, is not.
    expectTypeOf<SiteDependencies>().toExtend<Record<string, unknown>>();
  });
});
