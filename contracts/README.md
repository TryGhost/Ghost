# Contracts

A contract is a package that defines the shape of data crossing a boundary:
between Ghost Core and Admin, a public app, an installed app or an integration.
Both sides import the same definition, so they cannot disagree about it.

Ghost Core may import a contract anywhere, including inside a service, through
the package's public entry points. A contract therefore holds formats, types and
validation only: no application instances, configuration or I/O.

Three rules follow from that:

1. **Any type that crosses a boundary belongs in a contract.** Ghost code, and
   any future domain code, imports it from the contract; the contract never
   imports it from Ghost.
2. **Generated types may live in a contract.** Types generated from a schema or
   an API may be generated into and stored in a contract. The generator writes
   its output into the contract package; the contract does not import them
   from where they are generated.
3. **A contract never imports from `ghost/`**, including type-only imports.
   `pnpm lint:boundaries` enforces this.

Contract source may import only other contracts, the third-party libraries
the contracts use today (`zod`, `jose` and `libphonenumber-js`), and one Node
built-in, `node:module`, always with the `node:` prefix. It must not import
from `ghost/`, `clients/`, `framework/` or `packages/`, whether by path or by
`@tryghost/*` package name and including type-only imports, nor Ghost's `#`
import aliases, nor any other Node built-in. `pnpm lint:boundaries` enforces
these rules, and `pnpm lint:oxlint` requires the `node:` prefix. A new
third-party library or built-in needs a reviewed entry in its rule in
[`.dependency-cruiser.cjs`](../.dependency-cruiser.cjs), because every importer
of the contract loads it and contracts also run in browsers.

| Package                              | Status     | Other side     | Defines                                                             |
| ------------------------------------ | ---------- | -------------- | ------------------------------------------------------------------- |
| [`app-contracts`](app-contracts)     | Pre-public | Installed apps | Manifests, identity and the bridge between Ghost and installed apps |
| [`metafield-types`](metafield-types) | Public     | Integrations   | Member custom field types and how a value of each is validated      |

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
  instances, configuration or I/O, and imports only what the rules above
  allow. That is what lets Ghost Core import it anywhere.
- **A contract that faces third parties is published.** A contract whose
  boundary has third-party software on the other side, such as an
  integration, an installed app or a host, is published as a public package
  with a semver version and no `private` field, as `@tryghost/metafield-types`
  is. Until it is promoted it is **pre-public**: it stays private, with
  `"version": "private"` and `"private": true`, as `@tryghost/app-contracts`
  does. Promoting it is a compatibility and support decision, not a
  convenience: settle its shape before removing `private`. A contract with
  only Ghost's own code on both sides, such as a shape shared by Core and
  Admin, stays private. Both current contracts face third parties. A public
  contract needs a changeset whenever it
  changes; run `pnpm change`, as the
  [contribution workflow](../docs/contributing/workflow.md#record-package-release-intent)
  describes.
- **Browsers and other packages' tests may consume it.** Admin and the public
  apps load contracts in the browser, so a contract may pick a runtime with
  `browser` and `node` conditions, as `@tryghost/metafield-types` does for
  `#phone-lib`. A contract may also export test fixtures from source for its
  consumers' tests, as `@tryghost/metafield-types/test/fixtures` does; a
  public contract leaves them out of `publishConfig.exports`.
- **No golden-path metadata.** Contract packages do not declare
  `ghostPackage`, and `pnpm lint:packages` does not check them. Each
  package's own build, tests, type checks and lint run in CI, and
  `pnpm lint:versioning` and changeset CI cover public contracts.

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
