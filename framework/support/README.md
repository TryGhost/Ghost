# @tryghost/support

Application-independent code that Ghost imports and uses directly. Support holds
no configured application instances or site-specific state, and it does not
depend on Ghost application code or on [Foundation](../foundation/README.md).

This is an internal workspace package. See the
[internal package golden path](../../packages/README.md) for its standing
architecture and maintenance rules.

## Use

Ghost imports Support by category through its `#support/*` subpath import, using
named exports:

```js
import { promisePool, validateMaxConcurrency } from '#support/async';
const { promisePool } = require('#support/async');
```

`#support/*` is the only supported way for Ghost code to use Support; do not
import `@tryghost/support` by name. `ghost/package.json` maps the alias to this
package, so Node resolves it at runtime and TypeScript resolves it through the
same package exports.

| Category | Exports                                     |
| -------- | ------------------------------------------- |
| `async`  | `promisePool()`, `validateMaxConcurrency()` |

`promisePool(tasks, maxConcurrency)` runs promise-returning tasks with at most
`maxConcurrency` running at once and resolves with nothing once all have
finished. It rejects with the first task error and starts no further tasks; it
does not wait for tasks already running. `validateMaxConcurrency(value, name)`
throws an `IncorrectUsageError` unless `value` is a positive safe integer.

## Package shape

Each category is one explicit package export, such as `./async` for
`src/async/index.ts`. The package has no root export, no `./*` wildcard and no
default exports, so it declares no `main` or `types` field either.

The package is ESM only. CommonJS callers load the build with `require(esm)`, so
the module graph must not use top-level `await`.

## Develop

This is a workspace package in the Ghost monorepo. From the package directory:

```bash
pnpm build   # compile to build/ with tsc (ESM)
pnpm test    # type-check + unit tests
pnpm lint    # lint source and tests
```
