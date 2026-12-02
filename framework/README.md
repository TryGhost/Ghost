# Framework

`framework/` holds framework code that does not depend on Ghost application
code. It is its own architectural area with its own rules.

- [`support/`](support/README.md) is code Ghost imports and uses directly.
  It holds no configured application instances or site-specific state.
- [`foundation/`](foundation/README.md) holds mechanisms that construct
  runtime dependencies for injection, such as the logger.

Framework code must not import from `ghost/`, `clients/` or Ghost's `#` import
aliases. Support must not depend on Foundation; Foundation may use Support.
`pnpm lint:boundaries` enforces these rules.

## Package rules

Framework packages follow the [internal package golden path](../packages/README.md)
except where this section says otherwise. In summary, a framework package:

- is a private workspace package named `@tryghost/<name>`, with
  `"version": "private"` and `"private": true`;
- is TypeScript-only ESM (`"type": "module"`), with authored code in
  `src/**/*.ts` and tests in `test/**/*.ts`;
- compiles to `build/` with `tsc` and ships only `build/` (`"files": ["build"]`);
- uses the shared `@internal/cfg-eslint`, `@internal/cfg-typescript` and
  `@internal/cfg-vitest` configuration, and the template's scripts, Nx build
  output and `tsconfig` layout;
- declares every dependency it imports, using `catalog:` for external ones and
  `workspace:*` for workspace ones;
- has no top-level `await` anywhere in its module graph, so CommonJS callers
  can load it with `require(esm)`. It has no CommonJS build or forwarding shim.

Framework packages differ from `packages/` in these ways:

- **One export per category, and no root export.** Each category is one
  explicit export, such as `./async` for `src/async/index.ts`, with the
  `source`, `types` and `default` conditions in that order. A package has no
  `"."` export, so it has no `main` or `types` field either. It has no `./*`
  wildcard and no default exports; categories use named exports.
- **Ghost consumes framework packages only through `#support/*` and
  `#foundation/*`.** `ghost/package.json` maps `#support/*` to
  `@tryghost/support/*` and `#foundation/*` to `@tryghost/foundation/*`. Ghost
  code imports a category through those aliases, and never imports
  `@tryghost/support` or `@tryghost/foundation` by name:

  ```js
  import { promisePool, validateMaxConcurrency } from '#support/async';
  const { promisePool } = require('#support/async');
  const { provideLogger } = require('#foundation/logging');
  ```

- **No golden-path metadata.** Framework packages do not declare
  `ghostPackage`, and `pnpm lint:packages` does not check them. The rules here
  are not yet checked mechanically; that check belongs with PLA-551.

A package exists only because the mechanisms need one: Node's `imports` targets
must stay inside Ghost's own package or name a package, and the release ships
Ghost's production workspace dependencies as component tarballs. Do not add
package surface beyond that.

## Verify

From the package directory:

```bash
pnpm build
pnpm test
pnpm lint
```

When exports or runtime files change, also verify Ghost's consumers through
`#support/*` and `#foundation/*` in source mode and as compiled code, and check the `pnpm archive`
release, as the [golden path](../packages/README.md#verification) describes.
