# Framework

`framework/` holds framework code that does not depend on Ghost application
code. It is its own architectural area with its own rules.

- [`support/`](support/README.md) is code Ghost imports and uses directly.
  It holds no configured application instances or site-specific state.
- [`foundation/`](foundation/README.md) holds mechanisms that construct
  runtime dependencies for injection, such as the logger.

Framework code must not import from `ghost/`, `clients/` or Ghost's `#` import
aliases. It must not import a [contract](../contracts/README.md) either:
contracts describe Ghost's boundaries, and nothing in the framework needs one.
That part of the rule can be lifted if a real use case is found. Support must
not depend on Foundation; Foundation may use Support. Only Ghost's bootstrap
and the adapter validation CLI import Foundation at runtime; other Ghost code
may import its types. See [Checks](#checks) for how these rules are
enforced.

`framework/` is owned by @ErisDS, as recorded in
[`.github/CODEOWNERS`](../.github/CODEOWNERS).

## Package rules

Framework packages follow the [internal package golden path](../packages/README.md)
except where this section says otherwise. In summary, a framework package:

- is a private workspace package named `@tryghost/<name>`, with
  `"version": "private"` and `"private": true`;
- is TypeScript-only ESM (`"type": "module"`), with authored code in
  `src/**/*.ts` and tests in `test/**/*.ts`;
- compiles to `build/` with `tsc` and ships only `build/` (`"files": ["build"]`);
- uses the shared `@internal/cfg-eslint`, `@internal/cfg-typescript` and
  `@internal/cfg-vitest` configuration, the template's Nx build output and
  `tsconfig` layout, and these scripts:

  ```json
  {
    "build": "tsc",
    "test:unit": "NODE_ENV=testing vitest run --coverage",
    "test:types": "tsc --noEmit -p test/tsconfig.json",
    "test": "pnpm run '/^test:/'",
    "lint:code": "eslint src/ --cache",
    "lint:test": "eslint test/ --cache",
    "lint": "pnpm run '/^lint:/'"
  }
  ```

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
  const { createLogger } = require('#foundation/logging');
  ```

- **No golden-path metadata.** Framework packages do not declare
  `ghostPackage`, and `pnpm lint:packages` does not check them;
  `pnpm lint:framework` does. Their `eslint.config.mjs` is
  `export default frameworkConfig();` from `@internal/cfg-eslint`, which bans
  default exports in source.

A package exists only because the mechanisms need one: Node's `imports` targets
must stay inside Ghost's own package or name a package, and the production
image's `pnpm deploy` installs Ghost's production workspace dependencies as
packages. Do not add
package surface beyond that.

## Checks

`pnpm lint:boundaries` checks framework source and tests, type-only imports
included, along with Ghost code that imports framework packages. Each rule
matches the resolved source or build file as well as the import specifier, so a
relative path, a package name and an alias are all covered. The rules are in
[`.dependency-cruiser.cjs`](../.dependency-cruiser.cjs):

- `framework-not-application`: framework code imports nothing from `ghost/`,
  `clients/` or `contracts/`, by path or package name, and no `#` alias.
- `support-not-foundation`: Support does not import Foundation.
- `support-no-instances`: Support source does not import logging, metrics,
  outbound HTTP, translations, or Node's file, operating system, process or
  network modules. Types from them are allowed. Time and randomness are not
  application state.
- `framework-through-import-aliases`: Ghost imports framework packages only
  through `#support/*` and `#foundation/*`.
- `foundation-composition-only`: only `ghost/bootstrap/` and
  `ghost/bin/validate-adapters.ts` import Foundation at runtime. An import used only for types must be
  marked type-only (`import type { Logger }` or `import { type Logger }`) to
  pass. It still needs Foundation built to type-check, which the Nx check in
  `pnpm lint:framework` covers. Tests in `ghost/test/` can construct Foundation
  mechanisms to test composition. The [default scan](../docs/codebase/application-layers.md#checked-rules-and-review-judgments)
  does not start there; scanning a test file explicitly still applies this rule.
- `foundation-adapter-manager-composition-only`: within bootstrap, only
  `ghost/bootstrap/adapters/` may import `#foundation/adapter-manager`, even for types.

The service known-violations file cannot list framework findings, and a legacy
service with `dependencyChecks: deferred` defers only the service rules, so
none of these can be suppressed.

`pnpm lint:framework` checks each package under `framework/` against the
package rules above: its name, `private` version, ESM type, `files`, one export
per category with `source`, `types` and `default` in that order, no root or
wildcard export, the scripts listed above and the build output, `workspace:*`
for each workspace package and `catalog:` for each external one in every
dependency section, the `frameworkConfig()` ESLint config and the matching
`#<name>/*` entry in `ghost/package.json`, with no other alias reaching the
package. It also checks the Nx targets: a cached target whose own inputs
include a file that imports `#<name>/*` or `@tryghost/<name>` must depend on
that package's `build` and hash every file in its `src/`,
because outside the `source` condition the import resolves to the build. A
target that only resolves source, such as Ghost's ESLint and Vitest targets, is
listed with its reason in `sourceOnlyTargets`; a stale entry fails the check.
CI runs both checks, and the commit hook runs them when framework files change.

Review still covers what a static check cannot see:

- whether Support holds state or reaches site-specific facts in other ways,
  such as module-level caches, globals, `process.env` or values captured when a
  module loads;
- whether Foundation constructs from the options it is given or decides
  Ghost-specific policy, which belongs in bootstrap;
- imports the scan cannot read, such as a `require` called through another
  name or a computed specifier, and JSDoc types in JavaScript;
- imports of files the scan excludes, which `framework-not-application`
  does not report: files in a `coverage/` or `coverage-next/` directory below
  the top level of `ghost/`, outside `ghost/core/server/services/`; files in a
  `test/` directory below the top level of `ghost/`, outside
  `ghost/core/server/services/`, `ghost/shared/` and `ghost/bootstrap/`, such
  as a `test/` directory nested inside `ghost/test/` (files directly in
  `ghost/test/` are not excluded by this pattern); files in a
  `coverage/` or `coverage-next/` directory in `clients/`; files in `coverage/`
  in a contract; `.d.ts`, `.d.mts` and `.d.cts` files outside `clients/`,
  `ghost/shared/` and `ghost/bootstrap/`; and an unresolved `ghost/...` specifier naming the JavaScript
  compiled beside TypeScript in `ghost/core`, `ghost/bootstrap`, `ghost/shared`
  or `ghost/bin` (a relative import of that JavaScript resolves to the
  TypeScript and is reported);
- uncached Nx targets and inputs reached only through a dependency project,
  which the Nx check does not cover, and each `sourceOnlyTargets` reason.

## Verify

From the package directory:

```bash
pnpm build
pnpm test
pnpm lint
```

When exports or runtime files change, also verify Ghost's consumers through
`#support/*` and `#foundation/*` in source mode and as compiled code, and check the production image
build, as the [golden path](../packages/README.md#verification) describes.
