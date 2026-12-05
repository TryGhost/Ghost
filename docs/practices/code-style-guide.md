# Code style guide

# General

### `undefined` vs. `null`

Use `null` when a value is explicitly empty. Use `undefined` when a value is explicitly not defined; should probably not be typed very often. But defer to any APIs you're using.

```tsx
// Good
const maybeGetUser = (id: string): User | null => {/* ... */};

// Bad
const maybeGetUser = (id: string): User | undefined => {/* ... */};

// Good
let message;
if (isFinished) {
  message = "Done";
} else {
  message = "Loading...";
}

// Bad
let message: null | string = null;
if (isFinished) {
  message = "Done";
} else {
  message = "Loading...";
}

// Good
const person = { name: "Buddy" };

// Bad
const person = { name: "Buddy", age: undefined };
```

### Be strict with what you accept

If data is in an unexpected format, don't try to handle it—error. There's an exception for things you expect, such as the user typing something invalid. Perhaps surprisingly, big crashes lead to _more_ reliable software because they're easier to catch and avoid unnecessary code paths.

AI agents frequently violate this.

```tsx
// Good
if (!member.name) {
  throw new errors.IncorrectUsageError({
    message: "A member name must be supplied",
  });
}
doSomething(member.name);

// Bad
doSomething(member.name || "");
```

### Avoid needless optional parameters

Conditional branching makes code more complicated by introducing a branching path. It shows up in obvious places like `if` statements, but default arguments are a place where branching "sneaks in".

Prefer making new options _required_ even if it means updating callers. The initial change is slightly larger, but it keeps the codebase simpler by maintaining a single code path. This isn't a hard rule.

```tsx
// Good
const fetchPosts = (options: { limit: number; includeDrafts: boolean }) => {
  // ...
};

// Bad
const fetchPosts = (options: { limit: number; includeDrafts?: boolean }) => {
  const includeDrafts = options.includeDrafts ?? false;
  // ...
};
```

### Careful with string operations and Unicode

There are four ways you typically use strings in JavaScript:

- UTF-8 code units
- UTF-16 code units
- Unicode scalar values
- Extended grapheme clusters

Be aware of which you're using. Most JavaScript operations use UTF-16, but some use UTF-8, scalar values, and grapheme clusters. For more, see ["The Absolute Minimum Every Software Developer Must Know About Unicode in 2023"](https://tonsky.me/blog/unicode/) and ["Why does '👩🏾‍🌾' have a length of 7 in JavaScript?](https://evanhahn.com/javascript-string-lengths/).

```tsx
// Good
const isTooBigForUtf8Database = (value: string) =>
  new TextEncoder().encode(value).byteLength > 128;

// Bad
const isTooBigForUtf8Database = (value: string) => value.length > 128;

// Good
const isTooBigForUtf16Database = (value: string) => value.length > 64;

// Good
const firstChar = (str: string) =>
  [...new Intl.Segmenter().segment(str)][0]?.segment;
firstChar("🐛"); // => "🐛"

// Bad
"🐛"[0]; // => "�"
```

### Prefer immutability

Immutability has a number of advantages:

- Easier to reason about (eliminates hidden side-effects)
- Easier to debug (state can't change over time)
- Easier to test (no complex state setup or teardown required)
- Easier to cache (if inputs don't change, outputs won't either)
- Threadsafe by default (less important in JS, but still relevant for concurrency)

For more, see ["The Value of Values"](https://www.infoq.com/presentations/Value-Values/).

```tsx
import type { ReadonlyDeep } from "type-fest";

// Good
const makeRequest = async (options) => {
  return await fetch("/url", {
    ...options,
    headers: { "Content-Type": "application/javascript" },
  });
};

// Bad
const makeRequest = async (options) => {
  options.headers = { "Content-Type": "application/javascript" };
  return await fetch("/url", options);
};

// Good (extra credit)
const doSomething = (options: ReadonlyDeep<Options>) => {/* ... */};

// Good
const getFirstNumbers = (
  shouldIncludeThree: boolean,
) => [1, 2, ...(shouldIncludeThree ? [3] : [])];

// Acceptable, because mutability is local
const getFirstNumbers = (shouldIncludeThree: boolean) => {
  const result = [1, 2];
  if (shouldIncludeThree) result.push(3);
  return result;
};

// Good
myArray.toSorted();

// Acceptable
myArray.concat().sort();

// Bad (mutates the array)
myArray.sort();
```

### Classes should have mutable state

Classes should only be used if they have mutable state. (It's best to avoid mutability, but if it can't be avoided, classes are okay.) If your class is immutable, use a plain object.

```tsx
// Good
type Fraction = {
  readonly numerator: bigint;
  readonly denominator: bigint;
};

// Bad
class Fraction {
  constructor(
    public readonly numerator: bigint,
    public readonly denominator: bigint,
  ) {}
}

// OK
class Person {
  age = 0;
  advanceByOneYear() {
    this.age++;
  }
}
```

### Class methods should always use `this`

If a class method doesn't use `this`, it doesn't need to be attached to the class, and can be a simpler function.

```tsx
// Good
const capitalize = (str: string) => str.toUpperCase();
class Person {
  #name: string;
  constructor(name: string) {
    this.#name = name;
  }
  yellName() {
    return capitalize(this.#name);
  }
}

// Bad
class Person {
  #name: string;
  constructor(name: string) {
    this.#name = name;
  }
  yellName() {
    return this.#capitalize(this.#name);
  }
  #capitalize(str: string) {
    return str.toUpperCase();
  }
}
```

### Prefer object shorthand

Prefer object shorthand when the key and variable name match. It's shorter and avoids repetition.

```tsx
// Good
const foo = { bar };

// Bad
const foo = { bar: bar };
```

### Prefer specialized interfaces over string manipulation for things like URLs, HTML

String manipulation can be brittle and can even introduce security vulnerabilities. It's also usually clearer to use specialized interfaces. Examples: `URL`, `URLSearchParams`, `JSON`, DOM APIs.

```tsx
// Good
const url = new URL(someValue);
url.searchParams.set("foo", "bar");
return url;

// Bad
return someValue + "?foo=bar";

// Good
const el = document.createElement("div");
el.textContent = "foo";
document.body.append(el);

// Bad
document.body.innerHTML += "<div>foo</div>";

// Good
const parsed = JSON.parse(jsonString);
parsed.newKey = 123;
return JSON.stringify(parsed);

// Bad
return jsonString.slice(0, -1) + ',"newKey":123}';
```

### Prefer `Map`s when applicable

Prefer `Map` to `Record` for maps. `Map` avoids bugs that aren't present on plain objects. See ["Don't use JavaScript objects as maps"](https://craft.ghost.io/dont-use-javascript-objects-as-maps/).

```tsx
// Good
const favoriteFoods = new Map([
  ["erik", "hot dog"],
  // ...
]);
favoriteFoods.get("erik"); // => "hot dog"
favoriteFoods.get("constructor"); // => undefined

// Bad
const favoriteFoods: Record<string, string> = {
  erik: "hot dog",
  // ...
};
favoriteFoods["erik"]; // => "hot dog"
favoriteFoods["constructor"]; // => function Object() { [native code] }
```

### Prefer `Set`s when applicable

The `Set` typecan be faster than arrays for some operations, and is clearer.

```tsx
// Good
const affectedUserIds = new Set([1, 2, 3]);
return affectedUserIds.has(userId);

// Bad
const affectedUserIds = [1, 2, 3];
return affectedUserIds.includes(userId);
```

### `return await` versus `return`

For multi-line functions, prefer `return await` over `return` if returning a promise. They're similar, but the latter can cause problems in `try`/`catch`. Even without exception handling, it's good to be consistent.

```tsx
// Good
const loadUser = async (id: string): Promise<User> => {
  return await getUser(id);
};

// Bad
const loadUser = async (id: string): Promise<User> => {
  return getUser(id);
};

// Good (demonstrates the problem)
const getUserOrNull = async (id: string): Promise<User | null> => {
  try {
    return await getUser(id);
  } catch {
    return null;
  }
};

// Bad (demonstrates the problem; doesn't work as intended!)
const getUserOrNull = async (id: string): Promise<User | null> => {
  try {
    return getUser(id);
  } catch {
    return null;
  }
};
```

Expression-only arrow functions are an exception, because they don't have this problem. Prefer avoiding `await` because it's shorter.

```tsx
// Good
const foo = () => somethingAsync();

// Bad
const foo = async () => await somethingAsync();
```

### Spreads versus `Object.assign`

Prefer spreading objects instead of `Object.assign`. `Object.assign` (1) is longer (2) [loses type safety after 4 arguments](https://github.com/microsoft/TypeScript/blob/f350b52331494b68c90ab02e2b6d0828d2a22a74/src/lib/es2015.core.d.ts#L262-L295) (3) mutates the first argument.

```tsx
// Good
const foo = { ...bar, ...baz };

// Bad
const foo = Object.assign({}, bar, baz);
```

### `??` over `||`

`a ?? b` returns `a` unless it's `null` or `undefined`. `a || b` returns `a` unless it's falsy. [Falsiness](https://developer.mozilla.org/en-US/docs/Glossary/Falsy) is more complicated. Prefer `??` unless you really mean `||`.

```tsx
// Good: `retryCount` of 0 should be respected
const retryCount = config.retryCount ?? 3;

// Good: Empty `name` string should use fallback
const displayName = user.name || user.email;

// Bad: `0` retry is not respected
const retryCount = config.retryCount || 3;
```

### Prefer named exports to default exports

Named exports have a number of advantages over default exports:

- If you want to go from 1 export to 2+, named exports make this easy. Default exports do not.
- Naming consistency. With default exports, you can easily pick a different name. With named exports, consistent names are easier. Consistent naming is easier to understand, to `git grep` for, and to rename across the codebase.
- Re-exporting is easier with named exports; `export { foo }` instead of `export { default as foo }`.
- Editor auto-complete. If you start typing `foo`, IDEs will find `foo` as named exports; not so with default ones.
- Named exports can be tree-shaken.

```tsx
// Good
export const foo = () => { /* ... */ };

// Bad
const foo = () => { /* ... */ };
export default foo;
```

## TypeScript

### Assume types are correct

In most cases, you don't need to handle cases outside of valid types. This is especially true in tests.

```tsx
// Good
const capitalize = (str: string) => str.toUpperCase();

// Bad
const capitalize = (str: string) => {
  if (typeof str !== "string") throw new Error("Expected a string");
  return str.toUpperCase();
};
```

### `type`, not `interface`

Prefer `type` to `interface`. They're similar, but (1) `type` is more powerful (2) `interface` can be extended, which is usually undesirable.

```tsx
// Good
type Foo = {
  bar: number;
};

// Bad
interface Foo {
  bar: number;
}
```

### Don't use `any` when `unknown` will do

Using `any` when you meant `unknown` is a common mistake. Use `any` only when you intentionally want to opt out of type checking.

```tsx
// Good
const getLength = (value: unknown): number | null => {
  if (typeof value !== "string") return null;
  return value.length;
};

// Bad
const getLength = (value: any): number | null => {
  if (typeof value !== "string") return null;
  return value.length;
};
```

### Don't use `@ts-ignore`

`@ts-ignore`, used for suppressing TypeScript errors, should never be used. Prefer, in this order:

1. Fixing the type error. This is the cleanest solution that you should almost always use!
2. Using a type cast. This is more targeted, but is not as clean as fixing the type error.
3. Using `@ts-expect-error`. This will give errors if it's useless (which is good!).

For more, see ["`@ts-ignore` is almost always the worst option"](https://evanhahn.com/ts-ignore-is-almost-always-the-worst-option/).

```tsx
// Bad
// @ts-ignore
Math.round("5");

// Best: fix the error
Math.round(5);

// Second-best: use cast
Math.round("5" as unknown as number);

// Third-best: use `@ts-expect-error`
// @ts-expect-error
Math.round("5");
```

### Type-level exhaustiveness checking

Use type-level exhaustiveness checking. This prevents forgotten cases: no runtime errors or forgotten checks. See ["Don't miss a spot: exhaustiveness checks in TypeScript"](https://craft.ghost.io/dont-forget-a-spot-exhaustiveness-checks-in-typescript/) for more.

```tsx
type Status = "loading" | "loaded" | "failed";

// Good
const getMessage = (status: Status) => {
  const messageByStatus = {
    loading: "Loading...",
    loaded: "Loaded.",
    failed: "Error!",
  };
  return messageByStatus[status];
};

// Also good
const getMessage = (status: Status) => {
  switch (status) {
    case "loading":
      return "Loading...";
    case "loaded":
      return "Loaded.";
    case "failed":
      return "Error!";
    default: {
      const _exhaustive: never = status;
      throw new Error(`Unexpected status${_exhaustive}`);
    }
  }
};

// Bad
const getMessage = (status: Status) => {
  switch (status) {
    case "loading":
      return "Loading...";
    case "loaded":
      return "Loaded.";
    case "failed":
      return "Error!";
    default:
      throw new Error(`Unexpected status${status}`);
  }
};
```

### Prefer type safety

TypeScript does not have a ["sound"](https://langdev.stackexchange.com/q/3372) type system. In other words, there are many escape hatches:

- `any`
- `@ts-expect-error`
- `@ts-ignore` (see above for why this should _never_ be used)
- `@ts-nocheck`
- `as`
- `Function`
- `Object` and `{}` types (`Record<string, unknown>` is better)

Type safety is worsened every time you use one of these escape hatches. Often, they can be avoided.

```tsx
// Good
const getLength = (value: unknown): number | null => {
  if (typeof value !== "string") return null;
  return value.length;
};

// Bad
const getLength = (value: any): number | null => value.length;

// Good
Math.round(Number("5"));

// Bad
// @ts-expect-error
Math.round("5");

// Good
const input = document.querySelector("input");
if (input instanceof HTMLInputElement) {
  input.value = "Hello";
}

// Bad
const input = document.querySelector("input") as HTMLInputElement;
input.value = "Hello";

// Good
type Mapper = (value: string) => number;
const mapValue = (mapper: Mapper, value: string) => mapper(value);

// Bad
const mapValue = (mapper: Function, value: string) => mapper(value);

// Good
const getName = (user: Record<string, unknown>) => {
  if (typeof user.name !== "string") return null;
  return user.name;
};

// Bad
const getName = (user: Object) => user.name;

// Good
const options: Record<string, unknown> = {};

// Bad
const options: {} = {};
```

### Consider enums over booleans

Enums (such as `'active' | 'inactive'`) can be easier to work with than booleans.

- Type safety: every `boolean` has the same type, so nothing catches arguments passed in the wrong order.
- Readability: `fetch(accountId, false, true, true)` is meaningless without checking the signature.
- Hard to extend: it's easier to add a third enum value than it is to extend booleans.

Consider string literal unions instead.

```tsx
// Good (maybe)
type Status = "active" | "inactive";
const status: Status = "active";

// Bad (maybe)
const isActive = true;
```

## React

### Only use `useCallback` for referential equality

`useCallback` is slower than simply defining the callback function. It's only useful when you want the function to be identical, which can be useful for memoization or effects. See ["When to useMemo and useCallback"](https://kentcdodds.com/blog/usememo-and-usecallback).

```tsx
// Good
const MyComponent = () => {
  const myCallback = () => {
    // ...
  };
  // ...
};

// Bad
const MyComponent = () => {
  const myCallback = useCallback(() => {
    // ...
  }, []);
  // ...
};
```
