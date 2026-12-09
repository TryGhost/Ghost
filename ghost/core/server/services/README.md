# Ghost Core services

Services under this directory own domain and integration logic used by Ghost
Core through application-owned instances. The directory is a catalogue of
runtime services, not a general home for all server-side business logic or I/O.
Use the definition below when adding or relocating a top-level entry; existing
placement alone is not evidence that something belongs here.

## What belongs here

A service root is the application entry point for a capability whose instance,
dependencies, and availability are owned by Ghost's boot lifecycle. It wires
an implementation for callers to use, rather than merely exporting a class
for callers to construct themselves.

This includes both:

- **Resource-owning services**, which need lifecycle coordination for work such
  as event subscriptions, scheduled jobs, or resources requiring cleanup.
- **Composition-only services**, which assemble dependencies and expose an
  application-owned instance without needing background work or a stop hook.

Having a timer or a shutdown method is not a prerequisite. Equally, performing
I/O, reading configuration, containing business rules, or having a large
implementation does not by itself make a module a service root. Do not add an
empty lifecycle wrapper just to justify a directory's location.

These rules apply to top-level entries, not every file inside a service. A
service can own ordinary classes, repositories, functions, types, templates,
and provider adapters as private implementation details.

### Supporting code and other homes

- Keep implementation used only by one service inside that service.
- Put shared server libraries, reusable constructors, and provider clients in
  `server/lib/`, grouped by a specific capability.
- Put data export implementations with the [data exporters](../data/exporter/README.md).
  Caller-constructed archive builders belong there with their component definitions.
- Put HTTP routing and middleware in the appropriate part of `server/web/`.
- Keep API-specific support with its API owner rather than making it a service.
- Keep the existing authentication subsystem together in
  [`server/auth/`](../auth/README.md) while its longer-term ownership is settled.
  Relocation preserves its current composition and does not complete lifecycle work.

For example:

- `email-service` exposes an application-owned wrapper initialized during boot.
- Ghost's email sender policy is not a service. It is the
  [mail shared module](../../../shared/mail/README.md): bootstrap starts it, and
  boot hands it to the services that use it.
- Staff invitation acceptance is a domain action owned by `invites`. Its
  `accept.ts` function keeps transaction state local to each invocation; it
  does not need its own service root or lifecycle.
- Magic-link token and URL helpers are reusable support for several workflows,
  not a separately boot-managed capability. They belong in their own library,
  not a mail service merely because some callers send the links by email.

Relocation does not resolve resource ownership by itself. If a supporting
client acquires resources, its owner must still arrange any necessary cleanup.

## Creating a service

After checking [what belongs here](#what-belongs-here), run:

```sh
pnpm gx generate service delivery-receipts
```

The generator creates `index.ts`, a separate `delivery-receipts-service.ts`
implementation, and `ghost/test/unit/server/services/delivery-receipts/index.test.ts`.
The root default-exports `defineService` and takes the logger from the
[site dependencies](#what-boot-hands-a-root) boot passes it. Commented examples
show where models, settings, config, DomainEvents and other service instances
belong. Import allowlisted libraries directly in the implementation; use
`GhostLogger` for its injected logging type.

The generator does not register the service anywhere. Every service check
applies to a service that is not listed in the
[legacy service inventory](#standard-and-legacy-services), so a new service is
checked from its first commit.

Complete the steps printed by the command:

1. Implement the capability and wire only its required dependencies in the root.
   Preserve live settings reads and explain any deferred dependency lookups.
2. In `ghost/core/boot.js`, bind the root and await its `init()`, as the roots
   around it do:

   ```js
   const deliveryReceipts = require('./server/services/delivery-receipts').default;
   await deliveryReceipts.init(site);
   ```

   Pass `site` to a root whose `create` takes it, as the generated root's does.
   A root whose `create` takes nothing is initialized with `init()`.

   Most roots belong in `initServices`. `initCore` and `initServicesForFrontend`
   run earlier, for roots that later phases or the frontend read. Place the call
   after its dependencies are ready and before its consumers run, on its own or
   inside the phase's awaited `Promise.all`. Document those requirements above
   `defineService`. Consumers read `.service` after initialization. Keep this
   form: `pnpm lint:oxlint` and `gx services verify` find the call through the
   binding, not through an inline `require(...).default.init()`.

3. The [standard services boot test](../../../test/unit/boot/standard-services.test.ts)
   already checks that boot waits for the root's `init()` and that its failure
   fails boot. Add a test in `ghost/test/unit/boot/` only where order matters,
   as for Mentions before Recommendations. The `initCore` and
   `initServicesForFrontend` tests reject a root they do not list, so a root in
   those phases needs a stub there.
4. Keep `create` synchronous: it builds and returns the instance. Put startup
   work that must finish before callers use the service in a `start` hook, which
   `init()` awaits. If the service owns listeners, timers or work to drain,
   acquire and release them in
   [`start` and `stop` hooks](#starting-and-stopping).
5. Extend the starter test with behavior, dependency timing, and failure/retry
   coverage. If the root declares extras, [catalogue them](#standard-root-contract).
6. Run the generated root test, the boot tests and the repository checks:

   ```sh
   pnpm nx run ghost:test:unit test/unit/server/services/delivery-receipts/index.test.ts
   pnpm nx run ghost:test:unit test/unit/boot/
   pnpm check
   ```

7. Commit, then run `pnpm gx services verify delivery-receipts`. It needs a
   clean tree on a branch that contains the fetched `origin/main`. It
   confirms a boot test fails when boot stops waiting for the
   root's `init()`. See the
   [gx guide](../../../../tools/gx/README.md#service-migration-reports).

The generator rejects invalid names and existing service or test paths. See the
[gx guide](../../../../tools/gx/README.md#service-generator) for command details and
[initialization](#initialization) below for readiness and resource ownership.

## Implementation and migration

The definition above guides new roots and directory cleanup. Legacy roots
still use different construction and export patterns. Do not assume a legacy
root exports `init`, `service`, and `shutdown`. Migrating one must include the
implementation, boot wiring, and tests, not just a documentation change.

### Standard and legacy services

For legacy roots and their inventory, see [Working in transitional code](../../../../docs/codebase/direction.md#working-in-transitional-code).

Every service check applies to every service, unless the service is listed
under `services` in the
[legacy service inventory](legacy-service-inventory.yaml).

A service that is not listed is standard. It must be:

- A directory with an `index.ts` root. The inventory test checks this.
- A root that default-exports the
  [Support `defineService` initializer](../../../../framework/support/README.md#service).
  See the [standard root contract](#standard-root-contract).
- Free of hidden dependencies. See [dependency boundaries](#dependency-boundaries).

[IndexNow](indexnow-ping/index.ts) (`indexnow-ping`) is the example to follow.

The inventory is temporary and boot never reads it. It has three sections:

- `services` lists the legacy services with their audit record and migration
  assessment. It includes standalone files and supporting modules still awaiting
  relocation. This list only shrinks: CI rejects a pull request that adds a name.
- `followUps` records what is still open for services that already meet the
  standard. An entry can have only `extras` (the catalogue described in the
  [standard root contract](#standard-root-contract)), `futureHome` and
  `lifecycle`, a list of notes on what `defineService` does not do for the
  service yet. A standard service with nothing open has no entry.
- `knownBugs` records bugs found while auditing or migrating a service, legacy
  or standard, so they outlive its `services` entry. Each has a `summary`, the
  `sources` that show it and any `tests` that pin or reproduce it, as paths
  relative to `ghost`. Remove a bug in the change that fixes it.

Migrating a service means deleting its `services` entry and its known
violations. Git history keeps the audit record. Move any extra it declares into
`followUps`, and any bug its `blockers` describe into `knownBugs`.

### Roots outside this directory

There are none. The service checks apply to this directory only, so every
`defineService` root lives here. Boundary lint (`service-roots-in-services`)
rejects a runtime import of `defineService` from anywhere but a service root.

[Better Auth](../auth/better-auth/index.ts) is not a service root. It is a
`defineModule` shared module, built only under `auth:engine: better-auth`, that
bootstrap starts and boot registers with the legacy registry (see
[Better Auth in bootstrap](../../../bootstrap/README.md#better-auth)).

### Dependency boundaries

The root `index.ts` wires runtime dependencies and passes them to the
implementation. The [dependency rules](../../../../docs/practices/dependencies.md)
decide what an implementation may import directly; this section covers how
services apply them. They apply to every service, legacy or standard.
Implementation files may import:

- Files within the same service, except its root `index.ts` or `index.js`.
- Types, using explicit type-only imports.
- [Contracts](../../../../docs/practices/dependencies.md#contracts) in the
  top-level `contracts/` folder.
- The libraries and individual shared files in the
  [dependency-cruiser config](../../../../.dependency-cruiser.cjs).

Migrating a service does not require rewriting date logic that uses Moment
Timezone. Add each file that still imports it to `serviceMomentImporters` in
the dependency-cruiser config, for review; the
[dependency rules](../../../../docs/practices/dependencies.md#import-forms)
explain the exception.

Import allowlisted libraries directly where they are used; do not pass the
library or its exports through the service's dependencies. Local use in the
root is fine, including validating configuration with Zod and passing computed
values such as `getUnixTime()`.

`pnpm lint:oxlint` enforces direct constructor wiring with
`ghost/no-injected-service-libraries`. In root `index.ts` files, it
rejects allowlisted imports and `const require()` bindings passed to constructors
imported from within that service, including values in literal options objects
and arrays. It reads the same allowlist and service scope as the boundary rule.
Factories, forwarding callbacks, indirect aliases and separately assembled
options objects still need review; this is not general data-flow analysis.

Instances belong in the root wiring. Nested `index.ts` files are implementation files, not
extra wiring roots. The rule covers static imports, `require()`, literal dynamic
imports and re-exports. It reads the source, so it leaves out only imports marked
type-only; see
[where the rules are checked](../../../../docs/practices/dependencies.md#where-the-rules-are-checked).
All implementation source inside a service is checked, including
nested folders named `test` or `fixtures`. The scan cannot follow a computed
`require()` or `import()` argument, so `import/no-dynamic-require` rejects those
in every service file.

`@tryghost/domain-events` is a process-wide event bus. Roots inject it, and the
event classes they publish, as [comments](comments/index.ts) and
[users](users/index.ts) do.

A [provider client](../../../../docs/practices/dependencies.md#specialist-dependencies)
used by one service lives in that service, like the Machine Payments adapters,
and the root passes it in. `specialistDependencies` in the dependency-cruiser
config names each specialist dependency and its owners, and
`specialist-dependencies` rejects an import from anywhere else in Ghost Core.
Violations of that rule in legacy services are recorded in the known-violations
file like any other.

The config's `serviceDependencyDecisions` records these for
[`gx services report`](../../../../tools/gx/README.md#interpreting-the-reports),
which groups every rejected dependency as an instance to inject, a wrong
import form, one deferred to a named refactor or one with no decision yet.

#### What boot hands a root

Boot builds one object, `site`, from what bootstrap built, and passes it to every
root whose `create` takes an argument. Its type is
[`SiteDependencies`](../../site-dependencies.ts): today `logging`,
`adapterManager`, and one key for each
[shared module](../../../shared/README.md)'s public interface, such as
`limits` and `mail`. It
holds no services and no domain APIs. A root names what it uses as a
destructured `Pick` of that type and hands its components single values, never
the object:

```ts
export default defineService('Export Requests', ({ logging }: Pick<SiteDependencies, 'logging'>) => {
  const config = require('../../../shared/config');
  return new ExportRequestsService({ config, logging, request: require('@tryghost/request') });
});
```

Using something else boot already builds changes only the root's `Pick`, not
boot. `pnpm nx run ghost:test:types` rejects a `Pick` of a name `SiteDependencies`
does not hold, and `ghost/service-root-shape` rejects a `create` argument of any
other shape. `defineService` takes its argument type from `create` and `boot.js`
is not type-checked, so the rule accepts only a `create` it can prove is the one
that runs, and reports any other:

- `create` is a function written in the `defineService` call, a function
  declaration in the root, or a `const` in the root bound to a function
  expression. An alias of one, a `let`, a call's result, an import or an
  overloaded function declaration is reported.
- A lifecycle object is written in the call, not bound to a name first, and
  holds one `create` under a plain key. A spread, a computed key, a getter or
  setter, or a second `create` is reported, since each could replace the
  `create` the rule checked.
- `create` does not read `arguments`, which would pass boot's object on
  unchecked. Ghost's ESLint rejects `eval`, which could read them unseen.
- Its parameter is a destructured `Pick` with no rest element, where `Pick` is
  TypeScript's own and `SiteDependencies` is the type imported from
  `site-dependencies`. A `Pick` or `SiteDependencies` the root declares or
  imports from elsewhere, including a type parameter of that name, is
  reported, since it could add keys.

`SiteDependencies` is a type alias, not an interface, so no file can add a key
to it with `declare module`; the type check rejects such an augmentation.

To delegate to an imported factory, wrap it in a local `create` with a checked
`Pick`, such as `({ logging }: Pick<SiteDependencies, 'logging'>) =>
createExample({ logging })`. A root never imports an accessor in `ghost/core/legacy-registry/`;
those are for [code that cannot take arguments yet](../../../bootstrap/README.md#the-legacy-registry).

Require models, the database and other services inside the `create` callback
rather than at module scope, so importing a root doesn't depend on how far boot
has got. Keep each dependency's existing timing:

- When a dependency is set up later in boot, pass a function that looks it up
  on use and say why in a comment.
  [Stripe Checkout config](stripe-checkout-config/index.ts) reaches Stripe,
  tiers and members this way.
- Pass a [site fact](../../../../docs/practices/dependencies.md#site-facts-and-process-facts),
  such as a setting or the site URL, as a function rather than the value, as
  [member attribution](member-attribution/index.ts) does for
  `outbound_link_tagging`. Capturing it in `create` changes when edits take
  effect and ties the instance to one site.
- A dependency loaded with `require()` in a TypeScript root has no type. Keep
  its type with `typeof import()`, as the users root does for post revisions.

Type injected logging as `GhostLogger`, or a `Pick<GhostLogger, ...>` of the
methods used, with `import type { GhostLogger } from '@tryghost/logging'`. In
JSDoc, use `import('@tryghost/logging').GhostLogger`. Do not hand-write a logger
shape; `ghost/prefer-canonical-types` rejects one in Ghost Core and its tests
whatever it is named, and rejects `object` or `any` on an injected logger. Class
tests pass `createLoggingFake()` from `ghost/test/utils/logging-utils` and assert
on its stubs instead of stubbing the global logger;
`ghost/no-real-logger-injection` rejects passing the real one. Exported service
types may not contain `any`.

Where JavaScript has a matching TypeScript sibling, the audit and boundary
checks inspect the TypeScript source and resolve imports back to it. This keeps
adjacent `build:tsc` output out of the report; ordinary JavaScript implementations
remain checked. Node loads the JavaScript file of such a pair, so boundary lint
rejects one that is committed. Package exports resolve through their `source` condition when
available, so workspace contracts are checked without relying on build output.

`pnpm lint:boundaries`, also run by `pnpm check` and CI, checks all service
implementations in the same dependency-cruiser scan as Core and app boundaries.
`service-dependencies` skips top-level `index.ts` and legacy `index.js` wiring
roots, but checks nested indexes and standalone service files. Other rules
still check roots: for example, `legacy-registry-accessors` reports the import
of `legacy-registry/limits.ts` from `webhooks/index.js`.

Existing violations are recorded in
[the known-violations file](../../../../.dependency-cruiser-known-violations.json).
Each entry names one rule, importing file and dependency. External packages use
the exact import specifier, including subpaths, so pnpm store locations do not
change the baseline. Local and workspace dependencies use resolved source paths.
Moving either file or adding a new import cannot inherit another entry's exception.

CI rejects new violations, stale entries, duplicate entries and entries for
services that are not legacy. When fixing a violation, remove its entry in the
same change; when migrating a service, remove all its entries with its legacy
entry. Do not regenerate the file to accept new violations. The file should only shrink. Any exceptional
addition or move needs explicit review; CODEOWNERS covers it and the rule config.

A few legacy services change too often for a file-level list to hold: it
would go stale between a pull request opening and merging. Their inventory entry
says `dependencyChecks: deferred`. Their violations stay in reports and in the
lint summary count, but do not fail lint and have no entries in the file. In
those services, still pass new dependencies in through whatever file already
composes the service. The deferral ends when the entry is deleted. CI rejects a
new deferral, and a service that is not listed is checked from its first commit.

The shared [boundary checker](../../../../tools/scripts/lib/dependency-boundaries.ts)
compares the current graph with this file. Native dependency-cruiser baselines
match resolved paths and silently retain stale entries, so they cannot enforce
this contract on their own. `gx services report` and `gx services audit` use the
same scan and file, retaining all current findings so migration reports still
show the remaining work.

The allowlist names individual packages or files, with a reason for each.
Review additions individually; do not allow whole shared directories or all
`@tryghost/*` packages. The `contracts/` folder is the one exception.

When several services make the same call to a library, move that call into one
shared file and allow the file rather than the library.
[`inline-css.ts`](../lib/email-rendering/inline-css.ts) wraps `juice` with the
options all three email renderers used.

### Migration reports

Tools for inspecting progress of the active service migration are available
under `pnpm gx services`. Start with `pnpm gx services report`; see the
[gx guide](../../../../tools/gx/README.md#service-migration-reports) for lists,
per-service details and dependency audits.

### Migration assessment

Each legacy entry has a source-based `migration` assessment:

- `complexity: straightforward` means bounded factory, export and boot-order changes.
  `complex` means substantial ownership, dependency, failure or lifetime work;
  unresolved service ownership belongs here too. `not-applicable` is reserved for
  confirmed supporting code being relocated.
- `modelImpact: fits` means one retained ready instance fits the capability, even
  when migration is complex. `may-change` identifies a concrete model question,
  such as restart, replacement or dependency cycles; it requires `complex`.
  Non-services use `not-applicable` for both dimensions.
- `reason` explains the decision; `sources` points to existing source or test files
  relative to `ghost`. `reviewedAt` records the full source commit inspected for
  this assessment, independently of the contract audit's `auditedAt`. Like every
  audit revision, it is a commit on main (see [Audit revisions](#audit-revisions)).

These are migration estimates, not proof that Support must change or permission
to redesign a service. Recheck the evidence before implementation. An assessment
neither completes the contract audit nor establishes test coverage or passing tests.

#### Dependency assessment

Legacy entries also record `migration.dependencies`, separately from the
earlier overall migration assessment above:

- `complexity: straightforward` means dependencies are already explicit or can
  move to root wiring through bounded constructor or factory changes. This can
  still require several imports and caller updates.
- `complexity: complex` means wiring depends on resolving a cycle, shared or
  duplicated composition, ownership, or the timing of dependency access. The
  `reason` names the concrete coupling; a large import count alone is insufficient.
- `not-applicable` is only for confirmed non-services being relocated. An
  unresolved ownership question does not qualify.
- `preparation` lists proposed steps to make the dependency boundary explicit;
  an empty list means no separate preparation was identified. These are not
  implemented changes or permission to redesign the capability.
- `sources` lists evidence relative to `ghost`, which may cite framework code
  under `../framework/`. `reviewedAt` identifies the
  commit on main inspected for this assessment, independently of the overall
  assessment and `auditedAt`.

Use the full dependency audit and inspect source, root wiring and consumers.
The audit uses the same [dependency boundaries](#dependency-boundaries) as lint.
It cannot establish whether a captured dependency is ready or a deferred lookup must stay deferred. Keep
live settings reads and operation-local state intact when introducing injection.

A newer complex dependency assessment supersedes an older straightforward
overall estimate for planning: that service needs preparation before a small
initializer migration. A straightforward dependency assessment does not establish
an easy lifecycle migration, sufficient test coverage or passing tests. Existing
`blockers` and contract evidence still apply. Recheck the assessment against current
source before use. It is deleted with the entry when the service is migrated.
Do not store report totals in the inventory or infer Support requirements from
violation counts. Shared primitives need a demonstrated application-independent
contract; feature-specific helpers stay with their owners.

`disposition` records what this migration does with the entry:

- `migrate` adopts the boot-owned initializer in place.
- `relocate` moves code that clearly is not a service and cannot be migrated
  out of this directory. The entry is removed once it moves.
- `split` separates parts with different owners. Its notes name each part's
  owner, which part remains a service, and whether the split must come before
  the initializer migration.
- `review` leaves the decision open.

It does not record completed work. Every root is expected to move into a domain
eventually; that is separate from this migration. A migrated service keeps its
dependency, readiness and lifetime contracts wherever it later moves.

Base disposition on the capability's runtime responsibilities. Per-call
construction, no initializer, a single consumer, or use of another service does
not by itself make a root supporting code. An uncertain long-term home is not a
reason to relocate: code that needs lifecycle management and has no other owner
yet is a `migrate`. If the decision is still open, use `review` and keep
initialization and dependency work applicable.

`futureHome` optionally suggests where an entry might live after this
migration, relative to `ghost`, when its current or planned home is
questionable. Any disposition can have one. It is a suggestion, not a planned
move, and does not block the migration, relocation or split.

Each legacy entry records its intended ownership and audit status. `pending` means
the contract audit has not started; `auditing` means evidence is incomplete;
`audited` means all facets have been investigated and recorded from source or
test evidence. It describes audit completeness, not test coverage or migration
readiness. An audited entry can still have test gaps or known bugs in `blockers`.
The `notes` describe audit priorities and intended changes, not verified contracts.

`auditedAt` is the full SHA of the commit on main the record was last checked
against. Add it when completing or refreshing an audit; older records may
omit it. Advance it only after reviewing relevant changes, not merely
rebasing. Preserve recorded contracts and recheck relevant changes when work
on that service begins. If cited evidence has since been deleted, keep a link
to the file at the audited revision in the summary; `sources` and `tests` list
files that still exist, without implying freshness.

#### Audit revisions

Every `reviewedAt` and `auditedAt` is a commit on main. A branch commit
disappears when its pull request is squash merged, so use the main commit the
branch is based on. Recorded contracts describe that revision plus the changes
in the pull request that last edited the record, which `git log` on the
inventory identifies.

Before relying on a record, compare its service directory and cited
source/test paths with that revision, and check for new callers. Changed
files flag a recheck, apart from changes the recording pull request made. The
reference does not prove tests ran at that revision. Inventory validation
checks its format without requiring Git history; `pnpm gx services verify`
checks that changed revisions are on main.

The `unverified` facets are open questions:

| Facet         | Question to resolve                                              |
| ------------- | ---------------------------------------------------------------- |
| exports       | What runtime exports and import conventions do callers use?      |
| construction  | Where are instances constructed, including deep imports?         |
| consumers     | Which application, request, job or CLI callers use them?         |
| startup       | What must be ready before each supported use?                    |
| lifetime      | What identity and state survive initialization or restart?       |
| configuration | Which values stay live and which are captured?                   |
| resources     | Who owns, drains and releases resources, including nested ones?  |
| failures      | Which failures abort, continue, retry or disable the capability? |

Recorded summaries link to source and test evidence using paths relative to
`ghost`, including framework code under `../framework/`. Entry points are relative to this services directory and include
separate composition paths reached through deep imports. They are not a list
of every importable helper, type or job definition. An empty test list means
the summary has source evidence only, unless it links historical tests. A nonempty
list does not imply that every claim is tested: when coverage is partial, the
summary must say what the cited tests assert and which claims are source-only. Keep established source facts
under `contracts`; reserve `unverified` for questions the audit has not answered.

Record missing coverage in `blockers` and a newly found bug under `knownBugs`.
Older entries still describe some bugs in `blockers`. Before changing a service,
address the gaps relevant to that change; neither `audited` nor a passing
inventory check proves that its behavior is protected against regressions.

The unit test checks the inventory's shape and paths, and the extras catalogue.
It checks that every legacy entry exists, and that everything else in this
directory is a directory with an `index.ts` root. It checks that each known bug
names a service and files that exist. It reads declared extras
without importing services or driving initialization. Oxlint separately enforces
the public root shape. `README.md` and the inventory itself are the only metadata
exclusions. Retire the inventory after migration; keep the behavioral tests.

Follow an existing service in the same area when extending established code,
without treating its legacy placement or lifecycle shortcuts as requirements.
New standalone service logic should be TypeScript unless it must extend an
existing JavaScript module.

Donations uses a TypeScript default export for its service initializer, while
its implementation keeps named exports. Existing CommonJS callers read
`require('./donations').default`; a CommonJS wrapper is not needed merely
because boot still uses `require()`.

## Standard root contract

Every root that is not a legacy service default-exports a `defineService`
initializer with `init`, `stop`, a guarded `service` getter, and optional typed `extras`. Type-only named
exports are allowed; other runtime exports belong in `extras` during migration.
Implementation files may still export their classes and supporting contracts.

Use the Support helper directly, or default-export a local `const` created by it:

```ts
const extras = { isAvailable };
export default defineService('Example', createService, extras);
```

Declare extras as an explicit object literal, directly or through a local `const`.
Use named helper references or function definitions; do not invoke helpers or
construct extra instances on import. Do not mutate declared extras or spread, reconstruct or extend an
initializer: spreading it evaluates the guarded getter before initialization.

Extras are a temporary home for concerns whose shared interfaces are not yet
established. They do not imply readiness or automatic invocation by boot.
Availability, request identity conversion and later background activation have
different callers and timing requirements; putting them in one object does not
change their behaviour or ownership.

Catalogue every member under the service's `extras` in the inventory's
`followUps` section, recording:

- `purpose` and production `callers` (paths relative to `ghost`).
- `timing`, including whether a ready instance is needed and whether configuration
  is read live or at startup.
- `dependencies` and `failurePolicy`, including retry and background-failure behaviour.
- `destination`: the intended future owner or the interface still to be decided.

The Oxlint rule `ghost/service-root-shape` enforces default initializers,
explicit extras, a `create` that takes nothing or one destructured
`Pick<SiteDependencies, ...>` written or declared in the root itself, and the
absence of other runtime exports or container mutations.
It applies to every `services/*/index.ts` and reads the legacy service inventory
for the roots to skip, so a new root needs no registration. Deleting a legacy
entry applies the rule to that root. The separate inventory test requires
declared extras names to match the catalogue exactly. Behavioural tests still establish readiness,
boot ordering, resource cleanup and each extra's semantics.

An inline `oxlint-disable` or `eslint-disable` comment switches these rules off
for a line, as it does any rule. Nothing disables `ghost/service-root-shape`,
`ghost/no-injected-service-libraries` or `ghost/boot-awaits-service-init` today.
Nothing but review stops one, so treat it as an exception: give the reason in
the comment and expect it to be questioned.

## Initialization

Ghost's boot sequence owns service construction. A new service root must
default-export the
[Support `defineService` helper](../../../../framework/support/README.md#service)
and have its `init()` awaited from `ghost/core/boot.js` in the appropriate boot
phase. Existing legacy roots keep their shape until migrated. Do not make the
first request responsible for constructing the service.

The Oxlint rule `ghost/boot-awaits-service-init` checks this in `boot.js`. Every
service that is not legacy must be bound there and have its `init()` awaited as
a statement of a boot phase that `bootGhost` awaits, on its own or inside an
awaited `Promise.all`. A new service directory fails lint until boot awaits it.
The rule reads source only. The
[standard services boot test](../../../test/unit/boot/standard-services.test.ts)
runs each phase: for every standard service it holds `init()` pending and checks
the phase waits, then checks a failed `init()` fails the phase. Neither can tell
whether the order between services is right; that needs its own boot test.

With `defineService`, the service author supplies a synchronous `create` that
builds and returns the instance. In the callback form that instance is ready
once `create` returns. With `{ create, start }`, `init()` resolves once `start`
has finished. Boot awaits the root's `init()` in either form, even when the root
has no `start` hook; consumers then read `.service`. The Support guide describes
the full contract, including concurrent calls and explicit retries after
failure.

### What `create` returns

Return one instance, synchronously; the types reject a `create` that returns a
promise, and `init()` rejects one at runtime, which catches a `create` typed as
returning `any`. When a service is a set of objects built together, such as an API and
its controller, return them as one object with a declared type, as
[Stripe Checkout config](stripe-checkout-config/index.ts) does with
`StripeCheckoutServices`.

`.service` returns that same object for the life of the process, and consumers
may hold on to it. Don't replace it or its members after `init()`.

Keep the service's state on the instance. An extra that needs the ready
instance reads it through the root's `service` getter, as
[signing keys](signing-keys/index.ts) does, rather than keeping a second
module variable with its own guard.

### Startup work and boot order

Work callers rely on before `init()` resolves goes in a `start` hook, which
`init()` awaits; `create` cannot await anything:
[signing keys](signing-keys/index.ts) applies a due key rotation there
(`check()`), so its `create` only constructs the service. `start` runs again on
an `init()` that follows a `stop()`, so the step must be safe to repeat. Data a
service reads can load on first use instead, as [tiers](tiers/index.ts) loads
its tiers, so building it reads nothing.

More than one Ghost process can serve a site. They share its database and can
start at the same moment, in no fixed order. Startup work that writes to the
database, calls an external service, sends or schedules must be correct when
two processes run it at once, whether it sits in `create`, a `start` hook, an
`init()` function, a recurring job, or code those call. A module variable or
other in-memory flag does not guard it, because each process has its own.
[Stripe's webhook manager](stripe/README.md#webhook-manager) and scheduling's
[queue rebuilds](../adapters/scheduling/README.md#queue-rebuilds) describe how
two existing steps handle it. Each has a limit: row locks exist only on MySQL,
not SQLite, and a scheduler dedupes on a key only when its adapter declares it.

Initialize a root after everything its `create` callback and `start` hook
read. Say what it needs in a comment above `defineService` and keep that order
in `boot.js`. For example, recommendations reads the Mentions root during
`create`, so boot initializes Mentions first, and signing keys' `start` reads
settings, so boot initializes it after settings. Roots that don't depend on
each other can start together.

### Starting and stopping

A service that owns listeners, timers or work to drain passes
[lifecycle hooks](../../../../framework/support/README.md#starting-and-stopping) instead of a
callback. `create` builds the instance once per process; `start` and `stop`
acquire and release what it needs on each boot. [IndexNow](indexnow-ping/index.ts)
subscribes in `start` and unsubscribes in `stop`:

```ts
export default defineService('IndexNow', {
  create: () => new IndexNowPingService(dependencies),
  start: (service) => service.subscribeEvents(),
  stop: (service) => service.unsubscribeEvents(),
});
```

Boot registers `stop()` with the server beside the root's `init()`:

```js
ghostServer.registerCleanupTask(() => indexnow.stop(), 'IndexNow');
```

Cleanup tasks run together after the HTTP server has drained. Tests stop and boot
Ghost again in one process, so the next `init()` runs `start` on the same
instance. Anything `stop` releases must therefore be acquired in `start`, not in
`create`.

### Failed startup

If `start` fails, `defineService` calls `stop` before rejecting, so `stop` must
be safe after a partial `start`. IndexNow's
[root test](../../../test/unit/server/services/indexnow-ping/index.test.ts)
checks that a failed subscription removes only that attempt's listeners, that a
later `init()` succeeds without duplicates, and that `stop()` followed by
`init()` delivers each event once. Cover the equivalent behavior when a root
has hooks.

The helper cannot clean up after `create`. If `create` acquires resources and
then fails, it must release them before passing the error back, because a retry
runs it again. Prefer acquiring them in `start`. Otherwise acquire them last, so
nothing after them can fail, as [Mentions](mentions/index.ts) does when it
starts listening for events as its final step.

Keep wrapper initialization idempotent when callers may safely reach it more
than once.

## Related guidance

- [Monorepo structure](../../../../docs/codebase/monorepo-structure.md)
- [Configuration](../../../../docs/codebase/configuration.md)
- [Database migrations](../../../../docs/practices/database-migrations.md)
- [API design](../../../../docs/practices/api-design.md)
- [Error handling](../../../../docs/practices/error-handling.md)
