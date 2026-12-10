# Application layers

Ghost's server code is being organised into four layers: framework, bootstrap,
shared modules and domains. This guide says what each layer is for, which
layer may depend on which, how to decide where code belongs, and how code gets
the things it depends on.

> [!NOTE]
> This guide is a work in progress. It will change as we explore how Ghost's
> server code is structured.

## The layers

| Layer          | Holds                                                                     | Lives in                                              |
| -------------- | ------------------------------------------------------------------------- | ----------------------------------------------------- |
| Framework      | Primitives and runtime mechanisms with no knowledge of Ghost's product    | [`framework/`](../../framework/README.md)             |
| Bootstrap      | The code that puts Ghost together and starts it                           | [`ghost/bootstrap/`](../../ghost/bootstrap/README.md) |
| Shared modules | Ghost capabilities that several product areas need and none of them owns  | [`ghost/shared/`](../../ghost/shared/README.md)       |
| Domains        | Product areas, such as members, newsletters or payments: services for now | `ghost/core/server/services/` for now                 |

Framework code is separate from the application. Bootstrap, shared modules and
domains are the application, and live in `ghost/`. `ghost/core/` is the
existing implementation, which shrinks as code moves to its layer.

`ghost/shared/` is not `ghost/core/shared/`, which holds legacy helpers such
as config, the settings cache and events.

### Framework

Framework code provides general-purpose mechanisms and does not know what Ghost
does. It has two parts, which differ in how code uses them:

- [Support](../../framework/support/README.md) is imported and used directly.
  It holds functions, types and utilities that depend on no configured instance
  and no site-specific state, so it is always safe to import.
- [Foundation](../../framework/foundation/README.md) builds runtime
  dependencies, such as the logger. They are built for the application and
  injected into the code that uses them, not imported.

Code that several parts of Ghost share is not framework code for that reason
alone. If it knows about Ghost's product or policies, it belongs in the
application. Keep the framework small: prefer ordinary TypeScript and explicit
wiring to new abstractions.

### Bootstrap

Bootstrap is Ghost's composition root. It connects Ghost to the framework,
builds the application's runtime dependencies, composes its shared modules and
domains, and starts Ghost. It selects, configures and connects; it holds no
product behavior. The [bootstrap guide](../../ghost/bootstrap/README.md)
describes what it composes today.

### Shared modules

A shared module provides a Ghost-specific capability that several product areas
need, where no single area is the natural owner. Reuse, the number of callers
and size do not make something a shared module.

A shared module has an owner, explicit dependencies and a public interface.
Other code uses only that interface. It may own database tables, models, jobs
and events. It follows the same principles as a domain, but its internal
structure reflects how complex it is; it does not need a domain's full layout.

A generic library and Ghost's configured use of it are different things.
`@tryghost/limit-service` is a library that checks limits. Which limits apply
to a site, when its subscription period starts and which billing link to show
are Ghost's policy, and that policy is the shared module. Limits, in
[`ghost/shared/limits/`](../../ghost/shared/limits/README.md), is the first
shared module.

Each shared module lives in `ghost/shared/<name>/`, and its `index.ts` exports
one [`defineModule`](../../framework/support/README.md#module) module, its
public interface. Its other files are its implementation. It receives config,
the database, the logger and the like from bootstrap's `start()` call rather
than importing them, so it can be tested with fakes and without booting Ghost.

A shared module's owner is recorded in
[`.github/CODEOWNERS`](../../.github/CODEOWNERS). Today one entry,
`/ghost/shared/`, covers every module. A module gets its own
`/ghost/shared/<name>/` entry when its owner is not the folder's owner. Add
it below the folder's entry, in the pull request that creates the module or
changes its owner.

Once a capability lives in a shared module, new code uses the module: it
receives the module's public interface from boot, and does not build or
configure the capability itself. Legacy code that cannot be given it yet,
such as a model, reads it through the
[legacy registry](../../ghost/bootstrap/README.md#the-legacy-registry),
as the user model reads the limit service today.

Better Auth is a shared module that still lives in Core, in
`ghost/core/server/auth/better-auth/`, until PLA-704 moves it to
`ghost/shared/`. The shared-module checks name its `index.ts` as an exception
and check it only in part; the [bootstrap guide](../../ghost/bootstrap/README.md#better-auth)
says which.

The [shared modules index](../../ghost/shared/README.md) gives the steps to add
a shared module and to move code onto one.

### Domains

A domain owns a distinct area of Ghost's product. It has a defined
responsibility, a public interface and an owner, and keeps the code for its
features together. Domains do not exist yet, and their layout and rules are
not decided; see the [codebase direction](direction.md#architectural-direction).
Until they are, product behavior lives in the services described in the
[services guide](../../ghost/core/server/services/README.md).

### Contracts

Contracts sit beside the layers, not in them. A
[contract](../../contracts/README.md), in `contracts/`, defines data that
crosses a boundary, such as between Ghost Core and Admin or an integration:
formats, types and validation, with no instances, config or I/O. Any layer
except the framework may import a contract, and a contract imports none of
them. The framework does not need a contract today, and
`framework-not-application` rejects one; that rule can be lifted if a real use
case is found.

- A shared module is a configured Ghost capability that bootstrap starts and
  hands to the code that uses it. A contract builds and starts nothing, so it
  is imported directly.
- Support is generic code that knows nothing about Ghost. A contract describes
  one of Ghost's boundaries, and both sides of it import the same definition.

## Dependency direction

- Framework code cannot depend on application code or contracts.
- Foundation may use Support. Support cannot depend on Foundation.
- Shared modules may depend on other shared modules' public interfaces. They
  cannot depend on domains.
- Domains may depend on shared modules, and on other domains' public
  interfaces.
- Direct runtime dependencies must not form cycles.
- Bootstrap composes every other layer, and nothing depends on bootstrap. The
  `core-not-bootstrap` rule in `pnpm lint:boundaries` rejects every import of
  bootstrap from `ghost/core/`; the
  [bootstrap guide](../../ghost/bootstrap/README.md) says how Core receives
  what bootstrap builds instead.

When a shared module needs information that belongs to a domain, the domain
supplies it, through a declaration or an interface it is given. The shared
module does not import the domain.

## Checked rules and review judgments

Two commands check some of the rules above. `pnpm lint:boundaries` checks
imports. It scans `ghost/core`, `ghost/bootstrap`, `ghost/shared`, `ghost/bin`,
`clients`, `framework` and `contracts`, including clients' tests and `test/`
folders under `ghost/shared/`, `ghost/bootstrap/` and `ghost/core/server/services/`.
The default scan does not start
from `ghost/test/`, `tools/gx` or `ghost/MigratorConfig.mts`; review imports there.
A module's own unit tests may import its implementation. The check also inspects
the folders of `ghost/shared/` and the runtime imports between their files. `pnpm lint:oxlint`
runs the `ghost/shared-module-shape` rule on each `ghost/shared/<name>/index.ts`. The
[dependency rules](../practices/dependencies.md#where-the-rules-are-checked)
say how the scan treats type-only imports.

The shared-module rules below describe `ghost/shared/`. Until Better Auth moves
there, its Core entry point has a [documented exception](../../ghost/bootstrap/README.md#better-auth).

| Rule                                                                      | Checked by                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Only `ghost/shared/<name>/index.ts` calls `defineModule`                  | `define-module-in-shared-roots` rejects a runtime import of `#support/module` elsewhere in `ghost/`                                                                                                                                                                                                                                                                                                                                                                                        |
| Each shared module folder has an `index.ts`                               | `pnpm lint:boundaries` (`shared-module-entry`) fails when a folder in `ghost/shared/` has no `index.ts` file, whatever else it holds, so `ghost/shared-module-shape` checks every module. `shared-module-symlink` fails for any symlink in `ghost/shared/`, such as a linked module folder or `index.ts`, because the scan would check the linked files at their real path, outside `ghost/shared/`                                                                                        |
| A shared module's `index.ts` exports one `defineModule` module            | `ghost/shared-module-shape` requires one inline `export const` bound to a `defineModule(...)` call, with `defineModule` from `#support/module`, and rejects any other runtime export. It does not check the exported name; limits and mail name it after their folder. Type exports are allowed                                                                                                                                                                                            |
| Other code reaches a shared module only through its `index.ts`            | `shared-modules-through-index`, for runtime and type imports                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Only bootstrap and other shared modules import a shared module at runtime | `shared-modules-started-by-bootstrap`, for importers in `ghost/`. `clients-not-shared-modules-or-bootstrap` rejects runtime imports from `clients/` too. `shared-modules-started-by-bootstrap` allows type-only imports from `index.ts`, but layer rules still reject them from `clients/` (`clients-not-shared-modules-or-bootstrap`, except a JSDoc `@import`, below), `framework/` (`framework-not-application`) and contract source (`contracts-only-contracts-and-allowed-libraries`) |
| A shared module receives config, the database and the logger              | `shared-modules-receive-dependencies` rejects Core and bootstrap; `foundation-composition-only` a runtime Foundation import. Support (`#support/*`), libraries and Foundation types are allowed                                                                                                                                                                                                                                                                                            |
| Shared modules use other shared modules only through their `index.ts`     | `shared-modules-receive-dependencies`                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Shared modules cannot depend on domains                                   | `shared-modules-receive-dependencies`, since domains are services in `ghost/core/` today                                                                                                                                                                                                                                                                                                                                                                                                   |
| Domains use shared modules by receiving them                              | Partly. `shared-modules-started-by-bootstrap` rejects a runtime import of the module; whether a domain uses the instance it receives, rather than building its own from the library, is for review                                                                                                                                                                                                                                                                                         |
| Domains use only other domains' public interfaces                         | Not checked. Domains do not exist yet                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Framework code cannot depend on application code or contracts             | `framework-not-application`                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Support cannot depend on Foundation                                       | `support-not-foundation`                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Nothing depends on bootstrap                                              | `core-not-bootstrap` in Core, `shared-modules-receive-dependencies` in shared modules, `clients-not-shared-modules-or-bootstrap` in clients and `framework-not-application` in framework. Entry points that start Ghost or reuse its composition, such as `ghost/index.js` and `ghost/bin/validate-adapters.ts`, import it                                                                                                                                                                 |
| Direct runtime dependencies do not form cycles                            | `pnpm lint:boundaries` (`shared-modules-no-runtime-cycles`) fails when runtime imports between files in `ghost/shared/` form a cycle. Cycles in Core are not checked                                                                                                                                                                                                                                                                                                                       |

Review decides the rest:

- whether a capability is a shared module at all, and which layer code belongs
  in, by the questions under [Deciding where code goes](#deciding-where-code-goes);
- that what `defineModule` builds is the module's whole public interface, and
  that bootstrap starts it;
- what a shared module owns, such as tables, models, jobs and events, and who
  owns it;
- that a shared module imports no library that holds an instance or does I/O
  in place of what bootstrap gives it;
- that code uses the instance a shared module provides, rather than building
  its own from the generic library;
- that a change adds no runtime dependency cycle outside `ghost/shared/`;
- that client JavaScript imports no type from `ghost/shared/` or
  `ghost/bootstrap/` through a JSDoc `@import` or other JSDoc type, which the
  scan does not read.

## Deciding where code goes

Ask these questions in order and stop at the first yes:

1. Is it a general-purpose mechanism that knows nothing about Ghost's product
   or policies? It is **framework** code: Support if it is safe to import
   directly, Foundation if it builds a runtime dependency.
2. Does it only select, configure and connect things defined elsewhere? It
   belongs in **bootstrap**.
3. Is it a Ghost-specific capability that several product areas need and none
   of them naturally owns? It is a **shared module**.
4. Otherwise it belongs to the product area that owns it: a **domain**, which
   today means a service.

One capability often spans layers. Split it along these lines rather than
choosing one home for all of it:

| Capability | Framework                                         | Bootstrap                                             | Shared module       | Domain or service   |
| ---------- | ------------------------------------------------- | ----------------------------------------------------- | ------------------- | ------------------- |
| Logging    | `createLogger()` in Foundation                    | `provideLogger()`, options from `loggingrc.js`        | None                | Is given a logger   |
| Metrics    | `createMetrics()` in Foundation                   | `provideMetrics()`, options from `loggingrc.js`       | None                | Is given metrics    |
| Adapters   | The adapter manager in Foundation                 | Ghost's adapter registry, paths and config            | None                | Uses its adapters   |
| Prometheus | None: `@tryghost/prometheus-metrics` is a library | `providePrometheusClient()`, from `prometheus` config | None                | Is given the client |
| Limits     | None: `@tryghost/limit-service` is a library      | Builds Ghost's limits                                 | Ghost's plan policy | Checks limits       |

## Dependency injection

Stateful dependencies are injected, and they are resolved and wired at the edge
of each unit, so its owner can see everything it depends on:

- **Bootstrap** is the edge of the application. It builds the framework's
  runtime dependencies and the shared modules.
- **A service root** is the edge of a service today. Later, **a domain's
  provider** is the edge of a domain. The edge names what the service or
  domain depends on and injects it into the components that use it.
- **Components inside the edge** receive what they need. They do not resolve
  their own external dependencies, and can be tested without booting Ghost.
  Classes, functions and factories are all valid.

Ghost has no dependency injection container. Wiring is ordinary, explicit
code: a line of explicit registration is better than framework magic. The
[dependency rules](../practices/dependencies.md) say what may be imported
directly and what must be passed in.

## Boot phases

Boot is moving to three phases that match the layers. Each phase depends only
on the phases before it:

1. **Framework.** Build the runtime dependencies Foundation provides, such as
   the logger, metrics and the adapter manager.
2. **Shared.** Build and start the shared modules, each after the shared
   modules it depends on. Bootstrap's `startShared()` does this; `initCore`
   calls it before settings.
3. **Application.** Start the services, and later the domains. They are given
   what the first two phases built. Boot describes which of them depend on
   which.

Order can matter inside a phase too: `provideLogger()` runs after config has
loaded and throws if anything loaded `@tryghost/logging` first, and
`provideMetrics()` runs straight after it and throws if anything loaded
`@tryghost/metrics` first. The
[bootstrap guide](../../ghost/bootstrap/README.md) gives each provider's
requirements. `core/boot.js` owns the boot order today and does not separate
these phases fully yet.

## Open questions

- **What an edge names.** A service root names the shared modules it uses as
  a `Pick` of `SiteDependencies`, as the invites and newsletters roots do with
  `limits`. How a domain provider will declare them, and the framework
  dependencies it uses, is not decided.
- **How boot reaches the three phases** from the order `core/boot.js` owns
  today, without redesigning boot.
- **When legacy code stops reaching composed instances.** Code that cannot be
  given its dependencies yet, such as models, API validators and middleware,
  reads them through the
  [legacy registry](../../ghost/bootstrap/README.md#the-legacy-registry),
  and each reader is recorded in `.dependency-cruiser-known-violations.json`,
  which should only shrink by code-owner review. Which refactors remove those
  readers is open.
- **Where authentication and mail belong.** Each needs splitting by the
  questions above, between framework mechanisms, bootstrap wiring and a shared
  module. Mail's sender policy is the [mail](../../ghost/shared/mail/README.md)
  shared module; where the rest of mail, such as delivery, belongs is open.
- **Whether framework and shared modules stay separate.** The framework serves
  only Ghost, so the line between them is fuzzy. Keep them separate for now.
