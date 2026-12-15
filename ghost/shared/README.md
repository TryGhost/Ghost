# Shared modules

`ghost/shared/` holds Ghost's shared modules: Ghost capabilities that several
product areas need and none of them owns. Bootstrap starts each one and hands
its public interface to the code that uses it.

| Module                                 | Provides                                          |
| -------------------------------------- | ------------------------------------------------- |
| [`better-auth`](better-auth/README.md) | Staff authentication under the Better Auth engine |
| [`limits`](limits/README.md)           | Ghost's limits policy                             |
| [`mail`](mail/README.md)               | Ghost's email sender policy                       |

The [application layers guide](../../docs/codebase/application-layers.md#shared-modules)
says what belongs here, how a shared module is shaped and which rules apply to
it. This README does not repeat those rules: it says how to add a module and
how code uses one, pointing at limits and mail for each step.

## Add a shared module

First decide that the capability is a shared module, with the questions under
[deciding where code goes](../../docs/codebase/application-layers.md#deciding-where-code-goes).
Then generate it from the repository root, with a lowercase kebab-case name:

```bash
pnpm gx generate shared-module sign-in-policy
```

The generator refuses a name if Git ignores any generated file, if the module
or test folder already exists, or if the name
clashes with a name bootstrap's `shared.ts`, the site dependencies or the
legacy registry already uses. If a file it edits no longer has the shape it
expects, it names the file and changes nothing; make the changes in both tables
by hand. While one run changes the checkout, another stops and asks you to run
it again. It creates:

| File                                           | Holds                                                                                                                                    |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `ghost/shared/<name>/index.ts`                 | One `defineModule` export, named in camelCase, such as `signInPolicy`, and the module's types, as [`mail/index.ts`](mail/index.ts) has   |
| `ghost/shared/<name>/<name>.ts`                | The public interface, a class, and its dependencies type, which holds a `logging` logger                                                 |
| `ghost/shared/<name>/README.md`                | Public interface, construction, consumption and test sections, as the [limits](limits/README.md) and [mail](mail/README.md) READMEs have |
| `ghost/test/unit/shared/<name>/<name>.test.ts` | A unit test of the class with a logging fake                                                                                             |

It wires the module into:

| File                                                                      | Change                                                                                                                     |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| [`ghost/bootstrap/shared.ts`](../bootstrap/shared.ts)                     | `startShared()` keeps the module in its `globalThis` slot, starts it last with `provideLogger()` and returns its interface |
| [`ghost/core/site-dependencies.ts`](../core/site-dependencies.ts)         | A key in `SiteDependencies` and `SharedDependencies`                                                                       |
| [`ghost/core/legacy-registry/index.ts`](../core/legacy-registry/index.ts) | The key in `Registered`, and a `register()` call in `registerShared()`                                                     |
| [`ghost/scripts/pack.mts`](../scripts/pack.mts)                           | `shared/<name>/index.js` in `requiredFiles`, so a release without the compiled module fails to pack                        |
| This README                                                               | A row in the index above, with an empty Provides cell                                                                      |

Boot copies what `startShared()` returns onto `site` and calls
`registerShared(site)`, and both test setups,
[`vitest-setup.ts`](../test/utils/vitest-setup.ts) and
[`vitest-setup-db.ts`](../test/utils/vitest-setup-db.ts), call
`registerShared()` with what `startShared()` returns. So `core/boot.js` and the
test setups need no change, and a `defineService` root can take the module from
the site dependencies at once. The `gx` service generator's test copies all of
`ghost/shared/`, so it needs no change either.

Then, by hand:

1. **Build the capability.** Add its operations to the class, and each runtime
   dependency, such as config, the database or a getter, to its dependencies
   type and to the module's `start()` call in `startShared()`. Limits gets
   config, the database and `provideLogger()`; mail gets the getters
   `mailDependencies()` builds. `shared.ts` loads Core's config and database
   with `require()` inside the function that needs them. Pass a getter, as mail
   does, when the module must see a value change after boot, or when it is
   used before settings load, since the shared phase runs before them. The generator starts the module last; move the
   call if it depends on another module. The generated `create` builds the
   interface from the dependencies, as mail's does; every module keeps
   `create`, which runs once. A module that loads state when it starts, as
   limits does, also adds a `start` hook that loads it. Repeated `start()`
   calls share one result until `stop()`, so when each boot must load the
   state again, `startShared()` awaits the module's `stop()` before its
   `start()`, as it does for limits; see the
   [`defineModule` contract](../../framework/support/README.md#module).
2. **Test it.** Extend the generated test with the module's behavior, using
   fakes, and pass it each dependency you added, or it stops compiling, as [`limits.test.ts`](../test/unit/shared/limits/limits.test.ts) and
   [`sender-policy.test.ts`](../test/unit/shared/mail/sender-policy.test.ts)
   do. Test the dependencies bootstrap builds for it in
   `ghost/test/unit/bootstrap/<name>.test.ts`, as
   [`mail.test.ts`](../test/unit/bootstrap/mail.test.ts) does.
3. **Document it.** Say what it provides in its row in the index, and replace
   the placeholder at the top of its README. Its Construction section names
   only the logger, and its Consumption section only a `defineService` root:
   update them for each dependency you add and for any accessor reader.
4. **Record its owner.** When its owner is not the owner of `/ghost/shared/`,
   add a `/ghost/shared/<name>/` entry below that one in
   [`.github/CODEOWNERS`](../../.github/CODEOWNERS). The generator leaves this
   file alone, because whether the owner differs is a decision, not a fact it
   can read.
5. **Build its workspace packages for `gx`.** When the module imports a
   workspace package that must be built first, add it to the projects that
   the `test:unit` target in [`tools/gx/package.json`](../../tools/gx/package.json)
   builds: mail added `@tryghost/parse-email-address`, as limits had
   `@tryghost/limit-service`.

Code that cannot take arguments, such as a model, needs more before it can read
the module; see
[through a legacy registry accessor](#legacy-through-a-legacy-registry-accessor).

Check the module with the commands below, then start Ghost with `pnpm dev:up`,
use what the module provides, and stop Ghost with `pnpm dev:down`. `pnpm lint:docs` reads only files git
tracks, so `git add` the new README first; `git add -N` is enough if you are
not ready to stage it.

```bash
pnpm lint:boundaries
pnpm lint:oxlint
pnpm format:check
pnpm lint:docs
pnpm nx run ghost:test:types
pnpm nx run ghost:test:unit test/unit/shared test/unit/bootstrap test/unit/boot
pnpm nx run @internal/gx:test:unit
```

## Use a shared module

Code gets a module's public interface in one of two ways. New code uses the
first.

### Standard: from the site dependencies

A [`defineService`](../core/server/services/README.md#what-boot-hands-a-root)
root names the module in the `Pick` of `SiteDependencies` its `create` takes,
and hands its components the values they use. Boot must pass the root `site`:
`await <root>.init(site)` in `core/boot.js`. A root's unit tests, in
`ghost/test/unit/server/services/<root>/`, that call `init()` with their own
dependencies must pass the new key too, usually as a fake of the module's
interface. Run them with
`pnpm nx run ghost:test:unit test/unit/server/services/<root>`, since the
commands above do not. The
[newsletters root](../core/server/services/newsletters/index.ts) takes
`limits` and `mail`:

```ts
export default defineService(
  'Newsletters',
  ({ limits, mail }: Pick<SiteDependencies, 'limits' | 'mail'>) => {
    // ...
    return new NewslettersService({ /* ... */ limitService: limits, senderPolicy: mail.senderPolicy });
  },
);
```

### Legacy: through a legacy registry accessor

Mark each accessor as described in [Working in transitional code](../../docs/codebase/direction.md#working-in-transitional-code).

Code that cannot take arguments yet, such as models, API endpoints, serializers,
middleware and legacy service wrappers, reads the module through the
[legacy registry](../bootstrap/README.md#the-legacy-registry). The first
time a module has such a reader:

1. **Add an accessor.** Write `core/legacy-registry/<name>.ts`, which reads the
   registered instance with `read()`, as
   [`limits.ts`](../core/legacy-registry/limits.ts) exports `getLimitService()` and
   [`mail.ts`](../core/legacy-registry/mail.ts) exports `getSenderPolicy()`. The
   generator has already registered the module in `registerShared()`, which
   boot and both test setups call, so a unit test can call the accessor and
   check it returns what `startShared()` returned, as
   [`bootstrap/shared.test.ts`](../test/unit/bootstrap/shared.test.ts) does
   for `getLimitService()`.
2. **Register it outside boot only if needed.** `tools/gx/repl.ts` and
   `ghost/MigratorConfig.mts` load models without booting Ghost and do not call
   `registerShared()`. Register the module there only when the models they load
   read it: add a function to
   [`core/legacy-registry/index.ts`](../core/legacy-registry/index.ts) that registers it
   alone, as `registerLimits()` does for `gx repl`, call it there, and name it in
   that file's opening comment. For `repl.ts`, update both fixtures in the
   [interactive test](../../tools/gx/test/interactive.test.ts): return the module
   from bootstrap's `startShared()` and export the registration function from
   the legacy registry.

Each reader calls the accessor when it uses the module, never when its file
loads, and is recorded in
[`.dependency-cruiser-known-violations.json`](../../.dependency-cruiser-known-violations.json)
with an entry such as:

```json
{
  "rule": "legacy-registry-accessors",
  "from": "ghost/core/server/lib/mail/ghost-mailer.js",
  "to": "ghost/core/legacy-registry/mail.ts"
}
```

`pnpm lint:boundaries` prints `error legacy-registry-accessors: <from> → <to>`
for a reader with no entry. A reader in a service's implementation under
`core/server/services/`, any file there except the service's root `index.js` or
`index.ts`, is also reported under `service-dependencies`, and needs an entry
for that rule too, as `email-service-wrapper.js` and `settings-service.js`
have. A root, such as `webhooks/index.js`, is not checked by that rule, so it
has only its `legacy-registry-accessors` entry. So does a file in a service marked
`dependencyChecks: deferred` in
[`legacy-service-inventory.yaml`](../core/server/services/legacy-service-inventory.yaml),
such as `members/api.js`: boundary lint rejects a `service-dependencies` entry
for a deferred service. The file's code owners review each new entry.

### Moving existing callers onto a module

When a capability moves into a shared module, each existing caller takes the
first way it can. Mail's callers show both:

| Caller                                                          | How it gets the sender policy                |
| --------------------------------------------------------------- | -------------------------------------------- |
| `services/newsletters/index.ts`                                 | Site dependencies                            |
| `services/member-welcome-emails/index.ts`                       | Site dependencies; boot calls `init(site)`   |
| `api/endpoints/automated-emails.js`                             | Accessor                                     |
| `api/endpoints/automated-email-design.js`                       | Accessor                                     |
| `api/endpoints/utils/serializers/output/mappers/newsletters.js` | Accessor                                     |
| `lib/mail/ghost-mailer.js`                                      | Accessor, when it sends                      |
| `services/email-service/email-service-wrapper.js`               | Accessor, when the email service is built    |
| `services/members/api.js`                                       | Accessor, when the members API is built      |
| `services/settings/settings-service.js`                         | Accessor, when a sender address is validated |

Components below a root or wrapper take the policy as an argument, such as
`senderPolicy`, whichever way their root got it. Remove a caller's entry from
the known violations when it receives the module as an argument; the list
should only shrink.

## Standard and legacy paths

| Path                                                                       | Status                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A `defineService` root takes the module from `site`                        | Standard. New code uses it                                                                                                                                                                                                                                                                 |
| A legacy registry accessor in `core/legacy-registry/`                      | Legacy. Only for code that cannot take arguments yet                                                                                                                                                                                                                                       |
| Importing the module at runtime outside bootstrap and other shared modules | [Boundary lint](../../docs/codebase/application-layers.md#checked-rules-and-review-judgments) checks contract source, not contract tests. Review contract tests, `ghost/test/`, `tools/gx` and `ghost/MigratorConfig.mts` by hand; a module's own unit tests may import its implementation |
| Building the capability from its library in place                          | Not allowed; review rejects it                                                                                                                                                                                                                                                             |

New code takes the module from the site dependencies, and a `defineService`
root never imports an accessor. The accessors and the registry stay until the
legacy code that reads them is moved. Existing services keep working as they
are: nothing here asks anyone to migrate one.
