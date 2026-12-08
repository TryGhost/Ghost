import { z } from 'zod';

declare const opaqueBrand: unique symbol;

/**
 * Marks a payload field as a non-plain/domain object passed through unparsed.
 * It is any value of `T` except `null` or `undefined`, as `opaque()` checks at
 * runtime; `opaque<any>()` is typed as `opaque<unknown>()`. The unbranded member
 * lets producers pass a plain value, even for `opaque<unknown>()`, and subscribers
 * read it without casts; the branded member is what type-level checks detect via
 * `keyof`.
 */
export type Opaque<T> = OpaqueOf<NonNullable<0 extends 1 & T ? unknown : T>>;

type OpaqueOf<T> = T | (T & { readonly [opaqueBrand]?: true });

// True when any member of the union `T` carries the brand. Checked before
// `HasOpaqueMember` walks an object's fields, so an `Opaque<T>` field is
// detected without walking `T`, which may be recursive, such as a model.
type HasBrandedMember<T> = true extends (
  T extends unknown ? (typeof opaqueBrand extends keyof T ? true : never) : never
)
  ? true
  : false;

type HasOpaqueMember<T> = 0 extends 1 & T
  ? false
  : HasBrandedMember<T> extends true
    ? true
    : T extends unknown
      ? T extends null | undefined | string | number | boolean | bigint | symbol
        ? false
        : T extends Date | RegExp | ((...args: never[]) => unknown)
          ? false
          : T extends readonly (infer U)[]
            ? HasOpaqueMember<U>
            : T extends ReadonlyMap<infer K, infer V>
              ? HasOpaqueMember<K> | HasOpaqueMember<V>
              : T extends ReadonlySet<infer V>
                ? HasOpaqueMember<V>
                : T extends object
                  ? { [K in keyof T]: HasOpaqueMember<T[K]> }[keyof T]
                  : false
      : never;

/**
 * Evaluates to `true` if `T` is or contains any `Opaque<...>` field (including
 * optional, nullable, union, array, map, set, or nested object members).
 */
export type HasOpaque<T> = true extends HasOpaqueMember<T> ? true : false;

/**
 * Schema helper for a non-plain field that passes values through unparsed while
 * branding the inferred type so stored or deferred routes can reject it at compile time.
 */
export function opaque<T>(): z.ZodCustom<Opaque<T>, Opaque<T>> {
  return z.custom<Opaque<T>>((value) => value !== null && value !== undefined);
}
