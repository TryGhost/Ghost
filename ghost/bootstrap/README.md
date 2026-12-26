# Bootstrap

`ghost/bootstrap/` is Ghost's application composition root: the code that puts
Ghost together and starts it. Ghost's entry point, `ghost/index.js`, starts
Ghost through `boot()` in [`index.ts`](index.ts).

Today `boot()` delegates to the service boot in
[`core/boot.js`](../core/boot.js), which still owns every boot phase and its
order: config and logging, database checks, maintenance mode, services, the
readiness notification, background jobs and failure handling. `boot()` passes
its options through, adds one `composition` object, and returns or fails
exactly as `core/boot.js` does. Tests and tools start Ghost through `boot()`
too; `core/boot.js` exits at its first phase when called without it.

That step order is today's, not the design. Boot is meant to run in three
phases that match the layers: framework, then shared modules, then the
application. See [boot phases](../../docs/codebase/application-layers.md#boot-phases).

## The composition object

`composition` in [`index.ts`](index.ts) holds one named function per thing
bootstrap builds, such as `provideConfig`, `provideLogger` and `provideAdapterManager`. Core
declares its type, `BootComposition`, in
[`core/boot-composition.ts`](../core/boot-composition.ts), and `composition`
`satisfies` it. They are functions rather than built instances because each
becomes valid at a different point: the logger only once config has loaded.
`core/boot.js` calls each at its phase and builds `site`, a
`SiteDependencies`, from the results. The object goes no further than
`core/boot.js`.

`site` is what boot hands every edge, such as a `defineService` root that takes
an argument. It holds only what bootstrap built, one key per framework instance
or shared module's public interface, and Ghost's config. It holds no services or
domain APIs. See
[what boot hands a root](../core/server/services/README.md#what-boot-hands-a-root).

A new function in `composition` needs a member of `BootComposition`. A new
[shared module](../shared/README.md#add-a-shared-module) normally uses
`startShared()` and adds a key to `SiteDependencies`, leaving `BootComposition` unchanged.

## The legacy registry

See [Working in transitional code](../../docs/codebase/direction.md#working-in-transitional-code) for the naming and deletion convention.

Code in Core that cannot take arguments yet, such as models, API validators
and middleware, reads what boot registered through
[`core/legacy-registry/`](../core/legacy-registry/index.ts). One module holds the
registered instances, and there is one accessor file per instance, such as
`legacy-registry/adapter-manager.ts` exporting `getAdapterManager()`.

- Registration uses a function per instance, such as
  `registerAdapterManager()`, except that `registerShared()` registers the
  modules `startShared()` starts together, and `registerLimits()` registers
  the limit service alone for `gx repl`. Only these call them:
  - `core/boot.js`, at the phase where the instance becomes valid;
  - the unit and DB test setup, `ghost/test/utils/vitest-setup.ts` and
    `vitest-setup-db.ts`, so tests that load Core files directly get it;
  - `ghost/MigratorConfig.mts` and `gx repl` (`tools/gx/repl.ts`), which load
    models without booting Ghost: `knex-migrator init` loads them through its
    fixtures, and some models capture adapters when they load.

  Boot registers every instance, Better Auth's only under
  `auth:engine: better-auth`. The test setup registers the adapter manager
  and, with `registerShared()`, the limit service and the mail module, not
  Better Auth. `gx repl` registers the adapter manager and, with
  `registerLimits()`, the limit service alone: no model reads the sender
  policy.
  `MigratorConfig.mts` registers only the adapter manager: the limit service
  is read only when a model checks a limit, and nothing `knex-migrator` runs
  checks one. See the [limits README](../shared/limits/README.md#construction)
  and the [mail README](../shared/mail/README.md#construction).

  Registering the same instance again does nothing, because tests boot Ghost
  more than once per process and a boot can follow a migration in one process;
  registering a different one throws.

- An accessor throws until boot has registered its instance, and builds or
  starts nothing.
- The instances live on `globalThis` under a `Symbol.for` key, as the logging
  bridge's do, so a source and a compiled copy in one thread agree. Bootstrap's
  providers keep theirs the same way. There is no reset: a test that needs a
  thread with nothing registered runs in its own process or worker.
- Outside the registry itself, `legacy-registry-accessors` in `pnpm lint:boundaries`
  rejects imports of `core/legacy-registry/` from Core other than `core/boot.js`, except the file and
  accessor pairs recorded in `.dependency-cruiser-known-violations.json`. A
  file that reads one instance and starts reading another is a new pair, and
  fails unless an entry is added. The check compares against the file, not the
  base branch, so the list should only shrink by review: CODEOWNERS covers the
  file, as it does the service entries. Remove a pair when its file receives the
  instance as an argument. It is an import rule: code that read the
  `Symbol.for` slot on `globalThis` directly would not be caught, so review
  must reject that.

Boot registers an instance at the phase where it becomes valid. The adapter
manager is registered in step 0, after the logger and metrics, because
`core/app.js` loads every model before the database is ready and some Core code
captures adapters when it loads. The limit service and the mail module are
registered together with `registerShared()` in the shared phase of
`initCore`, before settings, once `startShared()` has started them.

## Config

[`config.ts`](config.ts) hands boot Ghost's config. `provideConfig()` loads it
the first time anything asks for it and returns the instance a direct import
of `core/shared/config` returns, so code that receives config and code that
imports it share one object, and a test that changes config changes what both
read. Config is Ghost's own: its sources, defaults, schema and paths live in
`core/shared/config/`, and Foundation has no factory for it. `core/boot.js`
calls it through `composition` first in step 0, before the logger, because
[`loggingrc.js`](../loggingrc.js) reads config, and adds it to `site` as
`site.config`, where a root can take it; existing roots still import config
until they move to it. Ghost's test setup files call it before
`provideLogger()`.

## Logging

[`logging.ts`](logging.ts) composes Ghost's logger. `provideLogger()` builds
it with Foundation's `createLogger()` from the options in
[`loggingrc.js`](../loggingrc.js), the first time it is called in a thread,
and returns the same logger on every later call. `core/boot.js` calls it
through `composition` after config has loaded and inside its early failure
handling, and hands the logger to the services that take it as `site.logging`,
such as export requests. Ghost's test setup files call it before
any test loads `@tryghost/logging`.

[`legacy-logging-bridge.ts`](legacy-logging-bridge.ts) holds everything that
exists only because code still loads `@tryghost/logging` directly: it registers
the logger as the one that import returns, throws if a direct import built the
thread's logger first, and returns the registered logger on repeat calls.
Delete it when no code in `ghost/` loads `@tryghost/logging` directly.

## Metrics

[`metrics.ts`](metrics.ts) composes Ghost's metrics instance, which ships
metrics and tracing spans. `provideMetrics()` builds it with Foundation's
`createMetrics()` from [`loggingrc.js`](../loggingrc.js), as `provideLogger()`
builds the logger; its `metrics` section holds the transports and the
`siteId`, `domain` and `version` metadata. It builds the
instance the first time it is called in a thread and returns the same one on
every later call. `core/boot.js` calls it
through `composition` straight after the logger, before `shared/flush.ts` and
anything else loads `@tryghost/metrics`, and hands it to the services that
take it as `site.metrics`, such as editor presence. Ghost's test setup files
call it beside `provideLogger()`.

[`legacy-metrics-bridge.ts`](legacy-metrics-bridge.ts) is the logging bridge's
twin for code that still loads `@tryghost/metrics` directly, such as the
tracer in `core/server/lib/tracing/`: it registers the instance as the one
that import returns, throws if a direct import built the thread's instance
first, and returns the registered instance on repeat calls. Delete it when no
code in `ghost/` loads `@tryghost/metrics` directly.

Ghost's job workers do not boot, so a worker that loads `@tryghost/metrics`
builds its own instance, from the `loggingrc` in the process root: the
nearest directory with a `package.json` at or above the working directory's
`current` directory, or a link to one, when the working directory has one,
and otherwise at or above the working directory. When Ghost
starts from `ghost/` or from an install whose `current` link points at it,
that is the same `loggingrc.js`.

## Prometheus client

[`prometheus.ts`](prometheus.ts) builds Ghost's Prometheus client from
`@tryghost/prometheus-metrics` directly; Foundation has no factory for it.
`providePrometheusClient()` reads `prometheus:enabled` on every call and
returns `null` when it is not set. The first call with it set builds the
client from `prometheus:pushgateway` and starts it, and every later call with
it set returns the same client. The client lives on `globalThis` under a
`Symbol.for` key, so a source and a compiled copy of the module return the same
client and register its metrics once. `core/boot.js` calls it through
`composition` in step 1, passes the client to email analytics through
`initServices`, instruments Knex with it after `initCore` and stops it when the
server shuts down. `site` has no key for it.

## Adapters

[`adapters/`](adapters/index.ts) composes Ghost's adapter manager.
`provideAdapterManager()` builds Foundation's `AdapterManager` the first time
it is called and returns the same manager, with its cached adapters, on every
later call. It configures the manager from:

- [`base-classes.ts`](adapters/base-classes.ts): the base class each adapter
  type must extend.
- [`adapter-paths.ts`](adapters/adapter-paths.ts): where adapters are looked
  up, in order: Ghost's `node_modules`, internal, installed, then content
  adapters.
- [`config.ts`](adapters/config.ts): Ghost's configuration in the shape the
  manager resolves lookups from, read on every lookup, including compatibility
  with the top-level `storage` and `scheduling` blocks, import-storage isolation and the
  redirects and route-settings path defaults.

The manager loads adapters with the `require` of `adapters/index.ts`, so a
bare adapter name resolves through the `ghost` package's own dependencies.
The manager lives on `globalThis` under a `Symbol.for` key, so a source and a
compiled copy of this module in one thread return the same one. `core/boot.js`
calls `provideAdapterManager` through `composition` in step 0, registers the
manager in the [legacy registry](#the-legacy-registry), hands it to services as
`site.adapterManager`, validates the configured adapters with `init()` in its
core phase and starts scheduling with it. Core declares its type,
`GhostAdapterManager`, over `GhostAdapterBaseClasses`, which
[`base-classes.ts`](adapters/base-classes.ts) satisfies. [`bin/validate-adapters.ts`](../bin/validate-adapters.ts)
imports the same search paths and base classes to check adapters at build time
without starting Ghost.

`defineService` roots take the manager from `site`. Legacy roots and other Core
code read it through the registry's
[`getAdapterManager()`](../core/legacy-registry/adapter-manager.ts), each file
recorded under `legacy-registry-accessors` until it stops importing the
accessor because boot passes it the manager or its adapters (PLA-666).

## Shared modules

[`shared.ts`](shared.ts) starts limits and mail, two of the `defineModule`
modules under `ghost/shared/` that its [index](../shared/README.md) lists.
Better Auth, the other, starts on its own through `startBetterAuth()`, after
settings and only under its engine; see [Better Auth](#better-auth).
`startShared()` starts each of limits and mail with the config, database, logger and getters
it needs and resolves with their public interfaces, such as
`{ limits, mail }`, a `Pick` of `SiteDependencies`. `core/boot.js` calls
it through `composition` in `initCore`, before settings, copies the returned
interfaces onto `site` and registers them all with one call to
`registerShared(site)` in the [legacy registry](#the-legacy-registry). `startShared()` itself registers nothing,
so a caller that only starts or reloads the modules publishes nothing.

Each call stops and starts limits again, so it reads config again, as each
boot did before, and every call returns the same instances. Mail reads config
and settings through its getters whenever it is used, so it starts once. The modules
live on `globalThis` under a `Symbol.for` key, so a source and a compiled copy
of `shared.ts` in one thread start the same ones.

`pnpm gx repl` also starts the modules through `startShared()`. For import
boundaries and their scan coverage, see the
[layers guide](../../docs/codebase/application-layers.md#checked-rules-and-review-judgments);
for callers, see [use a shared module](../shared/README.md#use-a-shared-module).

### Better Auth

[Better Auth](../shared/better-auth/README.md) is a shared module that
bootstrap starts on its own, outside `startShared()`. [`better-auth.ts`](better-auth.ts) gathers its
dependencies from settings, config and the database and starts it with
`startBetterAuth()`, a separate member of `composition` because it runs at a
different phase: `core/boot.js` calls it in `initCore` after settings, which
hold the session secret, and only under `auth:engine: better-auth`, then
registers the instance in the registry. Its readers call `getBetterAuth()` from
`core/legacy-registry/better-auth.ts`, which throws under legacy, where nothing is
registered.

Every call in a thread returns the instance the first call built, kept on
`globalThis` like the shared modules. A failed setup fails boot, and the next
start in that thread fails the same way, because `defineModule` keeps the
instance it created and Better Auth's setup cannot be retried on it.
`startBetterAuth()` requires the module inside the function, so that under
legacy nothing loads Better Auth.

## What belongs here

- **Ghost's composition.** Code that selects mechanisms, configures them for
  Ghost and hands the results to the code that uses them. A
  [Foundation](../../framework/foundation/README.md) mechanism knows how to build
  a kind of dependency, such as a logger, from the options it is given;
  bootstrap decides which ones Ghost uses and how they are configured.
- **One module per concern**, named after what it composes, such as
  `logging.ts` or `adapters/`. A module exports named functions that build or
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
  `ghost/core/`, type-only imports included, with no exceptions. Core declares
  the types bootstrap satisfies, and reaches what bootstrap built only through
  what `core/boot.js` hands it.
- Bootstrap is not a second service lifecycle. It adds no container, string
  lookup, autowiring or generic application API: `composition` is a fixed set
  of named functions, and boot calls each one explicitly.

## Exceptions to the import rules

`pnpm lint:boundaries` enforces the import rules between the layers:
bootstrap may import Foundation, Foundation imports nothing from Ghost
(`framework-not-application`), nothing else in Ghost imports Foundation at
runtime (`foundation-composition-only`) and Core never imports bootstrap
(`core-not-bootstrap`). `framework-not-application` and `core-not-bootstrap`
have no exceptions. These do, and each says when it goes:

- **The adapter validation CLI imports Foundation.**
  [`bin/validate-adapters.ts`](../bin/validate-adapters.ts) imports
  `loadAdapterClass` from `#foundation/adapter-manager`, with bootstrap's
  adapter search paths and base classes, to check adapters at build time
  without starting Ghost. It is listed in `foundationComposition` in
  `.dependency-cruiser.cjs`. Remove it from that list if bootstrap comes to
  export the check, so the CLI imports only bootstrap.
- **Core reads composed instances through the registry.** Each Core file that
  reads an instance boot registered is recorded, with the accessor it imports,
  in `.dependency-cruiser-known-violations.json`. Remove a pair when its file
  receives the instance as an argument; see
  [the legacy registry](#the-legacy-registry). Among them, the adapter
  manager's readers go once boot passes them the manager or their adapters (PLA-666);
  see [Adapters](#adapters).

The [legacy logging bridge](#logging) and the
[legacy metrics bridge](#metrics) are not import exceptions, but they exist for
the same reason and each goes when no code in `ghost/` loads
`@tryghost/logging` or `@tryghost/metrics` respectively.

The [default boundary scan](../../docs/codebase/application-layers.md#checked-rules-and-review-judgments)
does not start from `ghost/test/`, `ghost/MigratorConfig.mts` or `tools/gx`.
Review how these entry points [register instances](#the-legacy-registry) by hand.

## Verify

Bootstrap is part of the `ghost` package, so the package's checks cover it.
From the repository root, so Nx builds the workspace dependencies first. The
integration suite needs MySQL running, so start the development services
first, as [Run focused tests](../../docs/contributing/testing.md#run-focused-tests)
describes:

```bash
pnpm nx run ghost:test:types
pnpm nx run ghost:lint
pnpm nx run ghost:test:unit test/unit/boot
pnpm nx run ghost:test:integration test/integration/cli/entrypoints.test.ts test/integration/bootstrap
```

A change here also changes how Ghost starts. Boot Ghost from source with
`pnpm dev`. Check the compiled release by running `pnpm archive` from the
repository root, which builds Admin, the server and its dependencies before
packing. It writes two tarballs to `ghost/`; install
`ghost-<version>-npm.tgz`, the one with the `package/` prefix that Ghost-CLI
needs, with Ghost-CLI's `--archive` option, as the
[shipping guide](../../docs/contributing/shipping.md) describes.
