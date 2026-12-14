# Ghost build and packaging scripts

Executable checkout tools for the `ghost/` server workspace: generate browser
assets, prune built trees and export Core policy for external integrations. Run
them through package/Nx targets or the commands documented below. Downstream
image builds can also use the shipped prune helper. See
[tooling ownership](../../tools/README.md) for the boundary with repository
automation, contributor commands and installed tools.

| File                                                                 | Format                             | Purpose and invocation                                                                       | Placement                       |
| -------------------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------- |
| [build-card-assets.mts](build-card-assets.mts)                       | TypeScript ESM                     | Card CSS/JS manifest; `pnpm --filter ghost build:assets:cards`                               | Keep: Ghost asset build         |
| [build-stale-assets.mts](build-stale-assets.mts)                     | TypeScript ESM                     | Rebuild stale browser assets before nodemon starts Ghost                                     | Keep: automatic build lifecycle |
| [minify-assets.mts](minify-assets.mts)                               | TypeScript ESM                     | Browser JS bundling/minification; `pnpm --filter ghost build:assets:js`                      | Keep: Ghost asset build         |
| [prune.mts](prune.mts)                                               | TypeScript ESM                     | Prune built image trees; Dockerfile and downstream image builds                              | Keep: shipped build contract    |
| [export-query-parameter-policy.ts](export-query-parameter-policy.ts) | TypeScript, CommonJS through `tsx` | Validate/export normalized policy JSON; `pnpm query-parameter-policy:export --output <file>` | Keep: Ghost policy export       |

## Build and distribution

Run asset targets from the repository root after
[development setup](../../docs/contributing/development-setup.md). Releases ship
as Docker images built from source by `Dockerfile.production`.

`.mts` files are TypeScript ES modules run directly by Node. This folder is outside
Core's TypeScript compiler `include`; running a script with type stripping is not
proof that it has been typechecked. Every `.ts` and `.mts` file here is checked
without emitting files through `scripts/tsconfig.json`, included in
`pnpm --filter ghost test:types`.

The [Ghost manifest](../package.json) ships `scripts/prune.mts`, rather than all of
`scripts/`. The asset builders and policy exporter are checkout tools. Preserve
that explicit distribution boundary.

## Pruning a built tree

Inspect a disposable installed tree from its application directory:

```sh
node scripts/prune.mts . --profile=image --dry-run
```

The `image` profile handles source files and production dependencies.
`--report=<file>` writes surviving package sizes and source-map measurements.
The production Dockerfile and the Docker Official Image call the same
implementation. Preserve `scripts/prune.mts` and its `--profile=image` flag for
downstream builds.

## Query-parameter policy export

The exporter produces validated JSON for external infrastructure integrations.
It runs through `tsx` from a source checkout and is excluded from installed
releases. See the
[policy contract](../core/server/web/query-parameter-policy/README.md) for the
source, schema and invocation. Tests exercise the exporter itself; middleware
and policy tests use Core's policy directly.

For another export of Core policy:

- Keep the canonical policy, schema and contract documentation in its owning Core
  subsystem. Runtime code and the exporter should share that validation.
- Add a thin exporter here with an explicit output path. Document its command,
  schema version, consumer expectations and checkout requirements. Tools that
  must run in an installed release belong in `ghost/bin`.
- Add it to the appropriate typecheck and test validation, output content and
  byte-for-byte repeatability. Keep deployment and synchronization with external
  systems in the consuming integration.

## Adding a script

Add Ghost asset/archive work and policy exports here. Use
[tools/scripts](../../tools/scripts/README.md) for repository-wide automation and
[gx](../../tools/gx/README.md) for contributor commands. Keep domain logic in Core.
For a move, check package targets, nodemon, Docker/archive callers, tests and the
shipped files list together. Verify source execution and any shipped invocation
in their respective environments.
