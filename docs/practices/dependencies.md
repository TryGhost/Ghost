# Dependencies

These rules decide what code in Ghost Core may import directly and what it must
be given by the code that composes it. They apply to new code everywhere in
Ghost Core. Services check them in CI; the
[services guide](../../ghost/core/server/services/README.md#dependency-boundaries)
explains how service roots wire dependencies and how existing violations are
tracked.

## Import only what is stateless

Import a library or shared file directly only when it, and everything it
imports, works only on what the caller gives it:

- It holds no state of the running application, such as config, settings,
  connections, subscriptions or registries.
- It does no I/O of its own: no files, network or database.

A class is fine when the caller builds the instance and passes in anything
stateful. Time, randomness and `DEBUG` tracing are not application state.

Everything else is an instance, and the code that composes the feature passes
it in. For a service, that is its root `index.ts`. Instances include logging,
config, settings, models, the database, event buses and other services. Shared
files built from them are instances too: URL utils, labs, Sentry and i18n are
built from config or settings. So is a file that imports any of these, and
anything that makes its own requests, such as `request-external`, `got` or the
mailer. An object the service shares with another part of Ghost is an instance
too, even when its class needs nothing stateful: the redirect manager holds the
site's redirects and is mounted by the web layer, so only the root builds it.

## What boot hands Core

Bootstrap builds Ghost's runtime instances, such as the logger and the adapter
manager. Core reaches them one of two ways:

- **Code that can take arguments receives them.** Boot builds one object,
  `site`, typed `SiteDependencies` in
  [`ghost/core/site-dependencies.ts`](../../ghost/core/site-dependencies.ts),
  and passes it to every edge: a `defineService` root whose `create` takes an
  argument, and later other entry points boot calls. The edge names what it
  uses as a `Pick` of that type and passes its components single values. See
  [what boot hands a root](../../ghost/core/server/services/README.md#what-boot-hands-a-root).
- **Code that cannot take arguments yet reads through the legacy registry.** Models, API
  validators and middleware import an accessor from `ghost/core/legacy-registry/`,
  such as `getAdapterManager()`, and call it when they use the instance. The
  files allowed to do so are recorded in the known-violations file. A new
  reader fails unless an entry is added, which CODEOWNERS reviews, and the list
  should only shrink. See
  [the legacy registry](../../ghost/bootstrap/README.md#the-legacy-registry).

Core never imports `ghost/bootstrap/`. Bootstrap imports the types Core declares.

## Site facts and process facts

Ghost is moving towards one process serving many sites, so a fact about the
site may differ from one request to the next. Code must not assume it serves
one site.

- A **site fact** belongs to one site: its settings, such as the timezone,
  locale and labs flags, and its URL, ID and any config that could differ
  between sites. Code reaches a site fact through a function it calls each time
  it needs the value, such as `getTimezone()` or `getSiteUrl()`. Never keep the
  value: not when a module loads, not when a service is created and not in an
  instance field. Today those functions read the settings cache or config;
  later they will read the site serving the request, without changing the code
  that calls them.
- A **process fact** is the same for every site the process serves: the
  database connection, where logs are written, the environment and the Ghost
  version. It can be read once.

A service's `create` callback may keep process facts only. A cache of site data
is keyed by site.

Logging is a process fact: the composing code passes the logger in. The Ghost
version is fixed when Ghost is built, so `@tryghost/version` may be imported
directly. Date code gets the site's timezone from `getTimezone()` each time it
needs it; the process default is UTC.

## Specialist dependencies

A general dependency is a building block that any part of Ghost could use, such
as `@tryghost/errors`, `zod` or Node's `crypto`. It may be imported anywhere it
passes the stateless rule.

A specialist dependency serves one capability: a file format, a protocol or an
outside system. Most packages used in only one or two places are specialist,
such as CSV parsing, oEmbed metadata or one-time codes. Only the files or
folders that own its capability may import it. To use one somewhere else, use
the owning code, or add the new consumer to the owners so it gets reviewed.

When a specialist dependency does its own I/O, such as the Stripe SDK or a
payment protocol, only its provider client imports it. A provider client is the
one file or folder that wraps the SDK in the API Ghost needs. Everything else,
including service roots, uses the provider client. A provider client used by
one service lives in that service; one shared by several belongs in
`server/lib`.

The web layer owns HTTP. Express and its middleware packages, such as
`body-parser` and `cookies`, are specialist dependencies of `server/web/`,
`frontend/` and Ghost's Express factory. A service may export a handler that
takes `req`, `res` and `next`; the web layer builds the router, parses the body
and handles cookies before calling it.

## Contracts

A contract defines the shape of data that crosses a boundary, such as the
custom field types shared by Admin, the API and member services. Contracts live
in the top-level `contracts/` folder. Like types, they may be imported
anywhere outside `framework/`, so nothing needs to be added to an allowlist to
use one. Framework code does not import contracts, a rule that can be lifted if
a real use case is found; see [`framework/README.md`](../../framework/README.md).
The contracts so far are `@tryghost/app-contracts` and `@tryghost/metafield-types`.
In return, a contract may import only other contracts and a reviewed list of
third-party libraries; see [`contracts/README.md`](../../contracts/README.md).
A type that crosses a boundary belongs in a contract, which Ghost code imports
it from, never the other way round; see rule 1 in
[`contracts/README.md`](../../contracts/README.md).

## Import forms

Some libraries are allowed only in one form:

- **Lodash:** import individual functions, such as `lodash/pick`. The whole
  `lodash` package is not allowed. Plain JavaScript is often simpler.
- **Dates and times:** use [`#support/time`](../../framework/support/README.md#time).
  Do not import Moment, Moment Timezone, Luxon or any other date library
  elsewhere. The only exception is `serviceMomentImporters` in the
  [dependency-cruiser config](../../.dependency-cruiser.cjs): the service
  files it lists, whose existing date logic still imports Moment Timezone
  directly. The
  list shrinks as that logic moves to `#support/time`. A service migration
  that still needs Moment adds its files to that list, so the addition is
  reviewed.
- **Files, the operating system and networking:** do not import `fs`,
  `fs-extra`, `os` or `net`. Code that needs files is given a loader limited to
  those files, like `readTemplate` in the
  [comments service root](../../ghost/core/server/services/comments/index.ts).
  A library that reads or writes files itself, such as `glob` or `gscan`, is
  passed in the same way. So is anything taken from the machine or the network,
  such as a temporary folder.
- **Better Auth:** import values from a subpath, such as `better-auth/api` or
  `@better-auth/core/context`. The root `better-auth` entry point also loads
  Better Auth's Kysely adapter, about 260 modules that Ghost never uses, each
  time Ghost boots. Types may come from the root.

## Where the rules are checked

`pnpm lint:boundaries` checks every service under `ghost/core/server/services`.
The [dependency-cruiser config](../../.dependency-cruiser.cjs) holds:

- the allowlist of general dependencies and shared files;
- `specialistDependencies`, which names each specialist dependency and its
  owners. The `specialist-dependencies` rule rejects an import from anywhere
  else in Ghost Core, including service roots;
- `serviceDependencyDecisions`, which records whether each rejected dependency
  must be injected, imported in another form, or left until a named refactor
  moves the file that imports it.

The scan reads imports from the TypeScript source, so it sees type-only
imports: `import type`, `export type`, an import whose names are all marked
`type`, and `import()` inside a type. A rule applies to them unless it leaves
them out on purpose. These rules do, because they are about what runs and a
type is not a runtime dependency:

- `service-dependencies`, `service-own-root` and `service-unresolved`;
- `specialist-dependencies`;
- `service-roots-in-services`;
- `adapter-manager-re-export`;
- `core-sharp-via-image-transform`;
- `core-better-auth-via-subpaths`;
- `public-apps-not-field-rules`;
- `support-no-instances` and `foundation-composition-only`, the framework
  rules described in
  [`framework/README.md`](../../framework/README.md#checks);
- `shared-modules-started-by-bootstrap` and `define-module-in-shared-roots`.

Every other rule covers types as well. That includes the rules about which
layer may depend on which, such as `framework-not-application`,
`support-not-foundation` and `core-not-bootstrap`:
a type import there is still a dependency in the wrong direction. A type-only
import of `#foundation/*` still needs Foundation built to type-check, so
`pnpm lint:framework` counts it when it checks Nx build dependencies.

Mark an import that is used only for types as type-only. The compiler drops an
ordinary import whose names are used only as types, but the scan reads the
import as written and treats it as a runtime dependency.

A package that publishes type declarations and no JavaScript, such as
`type-fest`, cannot be resolved by the scan, and an unresolved import loses its
type-only label. `typesOnlyPackages` in the config names these packages so the
service rules skip them.

The `legacy-registry-accessors` rule covers all of Ghost Core: no file other than
`core/boot.js` imports `ghost/core/legacy-registry/`, except the file and accessor
pairs recorded in `.dependency-cruiser-known-violations.json`. Outside Core,
the test setup, `ghost/MigratorConfig.mts` and `gx repl` also register,
because they load models without booting Ghost. `MigratorConfig.mts` registers
only the adapter manager, because nothing `knex-migrator` runs checks a limit.
The rule checks imports only, so it does not see code that reads the registry's
`globalThis` slot directly.

Each known-violations entry is transitional; the JSON file stays.
Transitional: exists until its import is fixed. Delete when the scan no longer reports that pair.

Shared modules under `ghost/shared/` have their own rules. The
[application layers guide](../codebase/application-layers.md#checked-rules-and-review-judgments)
states them and says which rule checks each.

`pnpm gx services report` groups the remaining violations by those decisions.
Apart from specialist dependencies, legacy registry accessors, shared modules and
imports of `core/server/services/adapter-manager`, which
`adapter-manager-re-export` checks, code outside services is not checked by
these rules yet. Apply the same rules when you change it.

Framework code in `framework/` has its own rules: it depends on no Ghost code
and no contract, Support does not depend on Foundation, and only Ghost's
bootstrap and the adapter validation CLI import Foundation at runtime. The
same scan checks them, including Support's stateless rule for the instances and
I/O modules named here; see
[`framework/README.md`](../../framework/README.md#checks) for the rules and for
what is left to review.
