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

## Private and public contracts

A contract is either **private**, with `"version": "private"` and
`"private": true`, or **public**: published to npm with a semver version and
no `private` field. Which one it should be follows from its boundary:

- **A contract with third-party software on the other side is published.**
  That other side is an integration, an installed app or a host, which
  cannot use a workspace package. `@tryghost/metafield-types` is public.
- **Until it is promoted, such a contract is pre-public.** It is private, as
  `@tryghost/app-contracts` is, while its shape is settled. Promoting it is a
  compatibility and support decision, not a convenience: third parties then
  depend on every shape it ships.
- **A contract with only Ghost's own code on both sides stays private**, such
  as a shape shared by Core and Admin.

The table above records which of these each contract is meant to be. The
package rules derive a contract's state from its `private` field alone, and
pre-public and first-party-only contracts follow the same private rules.

A public contract needs a changeset whenever it changes; run `pnpm change`, as
the
[contribution workflow](../docs/contributing/workflow.md#record-package-release-intent)
describes. It is versioned and published by the changeset lane, from the
weekly release tag, by
[`publish-packages.yml`](../.github/workflows/publish-packages.yml); see
[shipping](../docs/contributing/shipping.md#changeset-lane).

## Package rules

`contracts/` has its own package rules, separate from the
[internal package golden path](../packages/README.md) for `packages/`.
`pnpm lint:contracts` checks every contract, and the template, against the
rules for its state, except where a rule below names another check. It runs
in CI and in the commit hook.

Every contract:

- is named `@tryghost/<kebab-case-name>`;
- is ESM (`"type": "module"`) and ships only `build/` (`"files": ["build"]`);
- exposes each entry point, including `"."`, with the `source`, `types` and
  `default` conditions, in that order: `source` points to `./src/<path>.ts`,
  and `types` and `default` to `./build/<path>.d.ts` and `./build/<path>.js`.
  `main` and `types` match the `"."` entry point. Entry points are named one by
  one, with no `*` patterns;
- is TypeScript only in `src/` and `test/`;
- uses the shared `@internal/cfg-eslint` (`nodeLibConfig`),
  `@internal/cfg-typescript` (`esm.json`, compiling `src/` to `build/`) and
  `@internal/cfg-vitest` (`createVitestConfig`) configuration, the template's
  `tsconfig` layout, scripts and Nx build output;
- uses `workspace:*` for workspace dependencies and a catalog (`catalog:` or a
  named one such as `catalog:react17`) for external ones, in every dependency
  section;
- declares every dependency it imports. `pnpm lint:dependencies` checks this;
- has no top-level `await` anywhere in its module graph, so CommonJS callers
  can load it with `require(esm)`. It has no CommonJS build or forwarding shim.
  The contract's own `pnpm lint` checks this, through `nodeLibConfig`.

Two exceptions to the export rules are allowed, and the check names them.
Anything else that departs from the export rules fails.

- **A test-fixture export.** A contract may export test fixtures from source
  for its consumers' tests, with only the `source` and `types` conditions, both
  pointing at the same file under `test/fixtures/`, as
  `@tryghost/metafield-types/test/fixtures` does. `files` keeps it out of the
  published package.
- **A runtime picked by `browser` and `node` conditions.** Admin and the
  public apps load contracts in the browser, so an `imports` entry may pick a
  runtime with `source`, `browser`, `node` and `default` conditions, as
  `#phone-lib` in `@tryghost/metafield-types` does. Its `source` condition holds
  the same three conditions pointing at `src/`, and each build target matches
  its source.

A private contract has `"version": "private"` and `"private": true`.

A public contract has a semver version and `publishConfig.exports`, which
mirrors `exports` without the test-fixture exports, in the same order. Its
`repository` names this repository and the contract's directory, which npm
provenance checks. It is not listed in `versioning.ignore`, so the changeset
lane publishes it.

Both states pass `pnpm lint:versioning`, whose findings for contracts
`pnpm lint:contracts` also reports. Contracts do not declare `ghostPackage`,
and `pnpm lint:packages` does not check them. Each contract's own build,
tests, type checks and lint run in CI like any workspace package's.

## Create a contract

```bash
pnpm gx generate contract <name> --description "One line on what it defines."
pnpm install
```

This creates a private contract at `contracts/<name>` from
[`_template`](_template), which passes the private rules. Add it to the
package table above with its status and other side, replace the example in
`src/index.ts`, and run `pnpm lint:contracts`. A contract that faces third
parties starts pre-public.

## Promote a pre-public contract

A person decides to promote a contract: a maintainer agrees that its shape is
settled and that Ghost will support it for third parties on many Ghost
versions. Record what that means for consumers in a **Compatibility** section
of the contract's README, as `@tryghost/metafield-types` does, since npm shows
the README. Then run:

```bash
pnpm gx contract promote <name> [--version 0.1.0]
```

The command makes the first four changes below, refusing a contract that the
package table does not list as pre-public, and prints the remaining steps. The
pull request that promotes the contract contains these changes:

1. In `package.json`, remove `"private": true` and set the first version, such
   as `"version": "0.1.0"`.
2. Add `publishConfig.exports`: a copy of `exports`, in the same order,
   without any test-fixture export.
3. Change the contract's status in the package table above to public.
4. Add the first changeset with `pnpm change --bump none`, with a summary
   such as "Made the package public at 0.1.0, which is published by hand the
   first time." The version is already set, so this release intent only
   records it.
5. Run `pnpm lint:contracts`, `pnpm lint:versioning` and `pnpm change check`.

The command does not decide to promote a contract or write its Compatibility
section. The steps below need a person with access to the `@tryghost` npm
organisation. They follow npm's
[trusted publishing documentation](https://docs.npmjs.com/trusted-publishers/).

1. **Create the npm package.** A trusted publisher is configured on an
   existing package, so after the pull request merges, and before the next
   weekly release tag, publish the first version by hand from the merged
   commit:

   ```bash
   pnpm --filter @tryghost/<name> build
   pnpm --filter @tryghost/<name> publish --access public
   ```

   `pnpm publish` applies `publishConfig.exports` and rewrites `workspace:`
   ranges. The release tag then finds that version on npm and skips it.

2. **Set up trusted publishing, close to the first release that uses it.**
   The release tag publishes the contract only when a changeset has given it
   a version that npm does not have yet. A new trusted publisher configuration
   expires unless its first publish succeeds within two days, so create it, or
   delete the expired one and create it again, no more than two days before
   the release that first publishes such a version. In the package's settings
   on npm, add a trusted publisher for GitHub Actions: organization
   `TryGhost`, repository `Ghost`, workflow `publish-packages.yml`,
   environment `npm-release`. Allow `npm publish` as well as the default
   `npm stage publish`: new configurations allow only staged publishing, and
   `publish-packages.yml` publishes directly.

3. **Check that publish.** After that release, confirm that the
   `publish-packages.yml` run published the new version and that npm lists it.
   That publish is what validates the configuration; a dry run does not reach
   npm's trust check. If it failed, or the configuration expired first, the
   run fails and alerts on-call: create the configuration again, then publish
   the version with the workflow's manual dispatch within two days.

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
