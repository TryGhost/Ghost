# Contracts

A contract is a package that defines the shape of data crossing a boundary:
between Ghost Core and Admin, a public app, an installed app or an integration.
Both sides import the same definition, so they cannot disagree about it.

Ghost Core may import a contract anywhere, including inside a service, through
the package's public entry points. A contract therefore holds formats, types and
validation only: no application instances, configuration or I/O.

| Package                              | Defines                                                             |
| ------------------------------------ | ------------------------------------------------------------------- |
| [`api-contracts`](api-contracts)     | Admin and Content API request schemas and shared building blocks    |
| [`app-contracts`](app-contracts)     | Manifests, identity and the bridge between Ghost and installed apps |
| [`metafield-types`](metafield-types) | Member custom field types and how a value of each is validated      |

## Package rules

`contracts/` is its own area with its own package rules. Contract packages
follow the [internal package golden path](../packages/README.md) except where
this section says otherwise. In summary, a contract package:

- is named `@tryghost/<name>`;
- is TypeScript-only ESM (`"type": "module"`), with authored code in
  `src/**/*.ts` and tests in `test/**/*.ts`;
- compiles to `build/` with `tsc` and ships only `build/` (`"files": ["build"]`);
- exposes each entry point with the `source`, `types` and `default`
  conditions, in that order, and has no broad filesystem patterns;
- uses the shared `@internal/cfg-eslint`, `@internal/cfg-typescript` and
  `@internal/cfg-vitest` configuration, and the template's scripts, Nx build
  output and `tsconfig` layout;
- declares every dependency it imports, using `catalog:` for external ones and
  `workspace:*` for workspace ones;
- has no top-level `await` anywhere in its module graph, so CommonJS callers
  can load it with `require(esm)`. It has no CommonJS build or forwarding shim.

Contract packages differ from `packages/` in these ways:

- **Formats, types and validation only.** A contract holds no application
  instances, configuration or I/O, and imports nothing from `ghost/` or
  `clients/`. That is what lets Ghost Core import it anywhere.
- **A contract may be published.** One that other software outside Ghost
  consumes, as an integration consumes `@tryghost/metafield-types`, is a public
  package with a semver version and no `private` field. Publishing is a
  compatibility and support decision, not a convenience: settle it before
  removing `private`. A published contract needs a changeset whenever it
  changes; run `pnpm change`, as the
  [contribution workflow](../docs/contributing/workflow.md#record-package-release-intent)
  describes. A contract only Ghost consumes, such as `@tryghost/app-contracts`,
  stays private, with `"version": "private"` and `"private": true`.
- **Browsers and other packages' tests may consume it.** Admin and the public
  apps load contracts in the browser, so a contract may pick a runtime with
  `browser` and `node` conditions, as `@tryghost/metafield-types` does for
  `#phone-lib`. A contract may also export test fixtures from source for its
  consumers' tests, as `@tryghost/metafield-types/test/fixtures` does; a
  published contract leaves them out of `publishConfig.exports`.
- **No golden-path metadata.** Contract packages do not declare
  `ghostPackage`, and `pnpm lint:packages` does not check them. Each
  package's own build, tests, type checks and lint run in CI, and
  `pnpm lint:versioning` and changeset CI cover published contracts.

## Verify

From the package directory:

```bash
pnpm build
pnpm test
pnpm lint
```

When entry points or runtime files change, also verify representative
consumers in Ghost and Admin through the import path they use in production,
both from `source` and as compiled code, as the
[golden path](../packages/README.md#verification) describes.
