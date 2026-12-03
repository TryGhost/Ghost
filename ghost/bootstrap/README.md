# Bootstrap

`ghost/bootstrap/` is Ghost's application composition root: the code that puts
Ghost together and starts it. Ghost's entry point, `ghost/index.js`, starts
Ghost through `boot()` in [`index.ts`](index.ts).

Today `boot()` delegates to the service boot in
[`core/boot.js`](../core/boot.js), which still owns every boot phase and its
order: config and logging, database checks, maintenance mode, services, the
readiness notification, background jobs and failure handling. `boot()` passes
its options through, adds the compositions `core/boot.js` calls, and returns or
fails exactly as `core/boot.js` does. Tests and tools start Ghost through
`boot()` too; `core/boot.js` exits at its first phase when called without
them.

## Logging

[`logging.ts`](logging.ts) composes Ghost's logger. `provideLogger()` builds
it with Foundation's `createLogger()` from the options in
[`loggingrc.js`](../loggingrc.js), the first time it is called in a thread,
and returns the same logger on every later call. `boot()` hands it to
`core/boot.js`, whose first phase calls it after config has loaded and inside
its early failure handling, then injects the logger into the services that
receive it, such as export requests. Ghost's test setup files call it before
any test loads `@tryghost/logging`.

[`legacy-logging-bridge.ts`](legacy-logging-bridge.ts) holds everything that
exists only because code still loads `@tryghost/logging` directly: it registers
the logger as the one that import returns, throws if a direct import built the
thread's logger first, and returns the registered logger on repeat calls.
Delete it when no code in `ghost/` loads `@tryghost/logging` directly.

## What belongs here

- **Ghost's composition.** Code that selects mechanisms, configures them for
  Ghost and hands the results to the code that uses them. A
  [Foundation](../../framework/foundation/README.md) mechanism knows how to build
  a kind of dependency, such as a logger, from the options it is given;
  bootstrap decides which ones Ghost uses and how they are configured.
- **One module per concern**, named after what it composes, such as
  `logging.ts` or `adapters.ts`. A module exports named functions that build or
  start its concern when called. Importing a bootstrap module constructs,
  connects and starts nothing.
- **TypeScript.** Bootstrap compiles with the rest of the `ghost` package:
  `build:tsc` emits a `.js` beside each `.ts`, and the release runs that
  JavaScript with plain Node.

Composition moves here from `core/boot.js` and service roots one concern at a
time, when a change has a concrete reason to move it. Until then the existing
boot and service roots remain the supported path.

## What does not

- Generic mechanisms that do not know about Ghost belong in
  [`framework/`](../../framework/README.md).
- Product behavior belongs in services under `core/server/services/`, which
  receive what bootstrap composes rather than importing it. Bootstrap composes
  Core and never the reverse: the `core-not-bootstrap` rule in
  `pnpm lint:boundaries` rejects any import of `ghost/bootstrap/` from
  `ghost/core/`, type-only imports included.
- Bootstrap is not a second service lifecycle. It adds no container, provider
  registry, generic application API or site context.

## Verify

Bootstrap is part of the `ghost` package, so the package's checks cover it.
From the repository root, so Nx builds the workspace dependencies first:

```bash
pnpm nx run ghost:test:types
pnpm nx run ghost:lint
pnpm nx run ghost:test:unit test/unit/cli/entrypoints.test.ts test/unit/boot test/unit/bootstrap
```

A change here also changes how Ghost starts. Boot Ghost from source with
`pnpm dev`. Check the compiled release by running `pnpm archive` from the
repository root, which builds Admin, the server and its dependencies before
packing. It writes two tarballs to `ghost/`; install
`ghost-<version>-npm.tgz`, the one with the `package/` prefix that Ghost-CLI
needs, with Ghost-CLI's `--archive` option, as the
[shipping guide](../../docs/contributing/shipping.md) describes.
